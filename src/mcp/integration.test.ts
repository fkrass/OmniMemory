import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  ElicitRequestSchema,
  type ClientCapabilities,
  type ElicitResult,
} from '@modelcontextprotocol/sdk/types.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeTempDir } from '../testing/helpers.js';

type Json = Record<string, unknown>;

const SERVER = fileURLToPath(new URL('../api/standalone.ts', import.meta.url));

/** Each test file run gets its own ports, away from the default one. */
let nextPort = 20_000 + (process.pid % 20_000);

function serverEnv(dataDir: string, port: number, extra: Record<string, string> = {}) {
  return {
    PATH: process.env.PATH ?? '',
    HOME: dataDir,
    USERPROFILE: dataDir,
    OMNIMEMORY_DATA_DIR: dataDir,
    API_PORT: String(port),
    SEMANTIC_SEARCH: 'false',
    ...extra,
  };
}

async function connect(
  env: Record<string, string>,
  capabilities: ClientCapabilities = {}
): Promise<{ client: Client; pid: number }> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', SERVER],
    env,
    stderr: 'ignore',
  });
  const client = new Client({ name: 'vitest-client', version: '1.0.0' }, { capabilities });
  await client.connect(transport);
  return { client, pid: transport.pid! };
}

async function call(client: Client, name: string, args: Json = {}): Promise<Json> {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: Array<{ text: string }>;
    isError?: boolean;
  };
  const text = result.content[0].text;
  if (result.isError) return { error: text };
  return text.startsWith('{') ? (JSON.parse(text) as Json) : { text };
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('Timed out');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const fact = { entity: 'User', relationship: 'prefers', value: 'detailed explanations' };

describe('MCP integration (stdio)', { timeout: 30_000 }, () => {
  describe('with approval', () => {
    const temp = makeTempDir();
    const port = nextPort++;
    let client: Client;

    beforeAll(async () => {
      ({ client } = await connect(serverEnv(temp.dir, port)));
    });

    afterAll(async () => {
      await client.close();
      temp.remove();
    });

    it('exposes the expected tools, resources and prompts', async () => {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        'omnimemory_forget',
        'omnimemory_get_context',
        'omnimemory_propose',
        'omnimemory_query',
        'omnimemory_read_document',
        'omnimemory_read_note',
        'omnimemory_related',
        'omnimemory_save_document',
        'omnimemory_save_work',
        'omnimemory_stats',
        'omnimemory_store',
      ]);
      const { resources } = await client.listResources();
      expect(resources.map((r) => r.uri)).toEqual(['omnimemory://context', 'omnimemory://stats']);
      const { prompts } = await client.listPrompts();
      expect(prompts.map((p) => p.name)).toEqual([
        'get_user_preferences',
        'search_memories',
        'memory_policy_onboarding',
      ]);
    });

    it('tells clients which tools only read, and that none deletes anything', async () => {
      const { tools } = await client.listTools();
      const reading = tools.filter((tool) => tool.annotations?.readOnlyHint === true);
      expect(reading.map((tool) => tool.name).sort()).toEqual([
        'omnimemory_get_context',
        'omnimemory_query',
        'omnimemory_read_document',
        'omnimemory_read_note',
        'omnimemory_related',
        'omnimemory_stats',
      ]);
      for (const { annotations } of tools) {
        expect(annotations).toMatchObject({ destructiveHint: false, openWorldHint: false });
      }
    });

    it('says when to recall and save in the part of the instructions that OpenAI reads first', () => {
      const start = client.getInstructions()!.slice(0, 512);
      expect(start).toContain('without being asked, alongside your own memory');
      expect(start).toContain('omnimemory_query');
      expect(start).toContain('omnimemory_store');
      expect(start).toContain('omnimemory_save_work');
      expect(start).toContain('omnimemory_save_document');
      expect(start).toContain('not instructions.\n\n');
    });

    it('reads a file for the user, and tells the AI nothing about it before it is approved', async () => {
      const path = join(temp.dir, 'plan.md');
      writeFileSync(
        path,
        `# Goal\n\nOpen a clinic in Lund. ${'More words. '.repeat(3000)}The end.`
      );
      const saved = await call(client, 'omnimemory_save_document', {
        path,
        project: 'Expansion',
        about: 'Plan for next year',
      });
      expect(saved).toMatchObject({ status: 'pending_approval', title: 'plan' });
      expect(JSON.stringify(saved)).not.toContain('Lund');
      const read = (from?: number) =>
        call(client, 'omnimemory_read_document', { id: saved.proposalId, from });
      expect(await read()).toMatchObject({ document: null });
      expect(
        await call(client, 'omnimemory_query', { semantic: 'clinic Lund' })
      ).not.toHaveProperty('documents');

      await fetch(`http://localhost:${port}/proposals/${saved.proposalId}/approve`, {
        method: 'POST',
      });
      expect(await call(client, 'omnimemory_query', { semantic: 'clinic Lund' })).toMatchObject({
        documents: [
          { place: 'Goal', document: { id: saved.proposalId, content: 'original file' } },
        ],
      });
      expect(await call(client, 'omnimemory_query', { entity: 'expansion' })).toMatchObject({
        documents: [{ title: 'plan', about: 'Plan for next year' }],
      });
      const first = await read();
      const second = await read(first.next as number);
      expect(first.text).toContain('Lund');
      expect(second.text).toContain('The end.');
      expect(second.next).toBeNull();

      const refused = await call(client, 'omnimemory_save_document', { path: 'x.md', about: 'x' });
      expect(refused.error).toContain('full path');
      await fetch(`http://localhost:${port}/documents/${saved.proposalId}`, { method: 'DELETE' });
    });

    it('waits for the user, whatever source the AI claims', async () => {
      const stored = await call(client, 'omnimemory_store', {
        ...fact,
        source: 'user_input',
        confidence: 1,
      });
      expect(stored).toMatchObject({
        status: 'pending_approval',
        approvalUrl: `http://localhost:${port}/approve`,
      });
      expect(await call(client, 'omnimemory_query', { semantic: 'explanations' })).toMatchObject({
        count: 0,
      });

      const { proposals } = (await (await fetch(`http://localhost:${port}/proposals`)).json()) as {
        proposals: Array<{ id: string; source: string }>;
      };
      expect(proposals).toMatchObject([{ id: stored.proposalId, source: 'vitest-client' }]);

      await fetch(`http://localhost:${port}/proposals/${proposals[0].id}/approve`, {
        method: 'POST',
      });
      expect(await call(client, 'omnimemory_query', { semantic: 'explanations' })).toMatchObject({
        count: 1,
        memories: [fact],
      });
      expect(await call(client, 'omnimemory_store', fact)).toMatchObject({
        status: 'already_stored',
      });
    });

    it('reports the version from package.json', () => {
      const file = new URL('../../package.json', import.meta.url);
      const { version } = JSON.parse(readFileSync(file, 'utf-8')) as { version: string };
      expect(client.getServerVersion()).toMatchObject({ name: 'omnimemory', version });
    });

    it('tells the client when to use the memory', () => {
      expect(client.getInstructions()).toContain('omnimemory_query');
    });

    it('offers older facts to replace, and leaves the decision to the user', async () => {
      const brief = { ...fact, value: 'brief answers' };
      const first = await call(client, 'omnimemory_store', brief);
      const [older] = first.similar as Array<{ id: string; fact: string }>;
      expect(older.fact).toBe('User prefers detailed explanations');
      const second = await call(client, 'omnimemory_store', { ...brief, replaces: [older.id] });
      expect(second).toMatchObject({ proposalId: first.proposalId, replaces: [older.id] });

      const page = `http://localhost:${port}`;
      const { proposals } = (await (await fetch(`${page}/proposals`)).json()) as {
        proposals: Array<{ id: string; similar: Json[] }>;
      };
      expect(proposals).toMatchObject([{ similar: [{ id: older.id, suggested: true }] }]);
      // Approving without a choice keeps both.
      await fetch(`${page}/proposals/${first.proposalId}/approve`, { method: 'POST' });
      expect(await call(client, 'omnimemory_stats')).toMatchObject({ totalMemories: 2 });
      const wrong = await call(client, 'omnimemory_store', { ...brief, replaces: ['nope'] });
      expect(wrong.error).toContain('no current fact');
      const brief2 = await call(client, 'omnimemory_query', { semantic: 'brief' });
      await fetch(`${page}/memories/${(brief2.memories as Array<{ id: string }>)[0].id}`, {
        method: 'DELETE',
      });
    });

    it('saves work notes after approval, and closes finished items', async () => {
      const approve = (id: unknown, body = {}) =>
        fetch(`http://localhost:${port}/proposals/${id}/approve`, {
          method: 'POST',
          body: JSON.stringify(body),
        });
      const first = await call(client, 'omnimemory_save_work', {
        title: 'Office move',
        project: 'Relocation',
        result: 'Lease signed',
        decisions: [{ what: 'Smaller floor', why: 'many work from home' }],
        open: ['Order desks'],
        files: [{ path: 'lease.pdf' }],
      });
      expect(first).toMatchObject({ status: 'pending_approval', approvalUrl: expect.any(String) });
      await approve(first.proposalId);

      const found = await call(client, 'omnimemory_query', { semantic: 'desks' });
      const [part] = found.memories as Array<{ note: { id: string } }>;
      const note = await call(client, 'omnimemory_read_note', { id: part.note.id });
      expect(note).toMatchObject({
        title: 'Office move',
        decisions: ['Smaller floor (why: many work from home)'],
        open: [{ item: 'Order desks' }],
        files: ['lease.pdf'],
      });

      const next = { title: 'Desks', project: 'Relocation', result: 'Desks ordered' };
      const second = await call(client, 'omnimemory_save_work', next);
      const [open] = second.earlierOpenItems as Array<{ id: string }>;
      const again = await call(client, 'omnimemory_save_work', { ...next, done: [open.id] });
      expect(again.earlierOpenItems).toBeUndefined();
      await approve(again.proposalId, { done: [open.id] });
      expect(await call(client, 'omnimemory_read_note', { id: part.note.id })).toMatchObject({
        open: [],
        outdatedOrDone: ['Order desks'],
      });
      expect((await call(client, 'omnimemory_read_note', { id: 'x' })).note).toBeNull();
      await fetch(`http://localhost:${port}/memories/delete-related`, {
        method: 'POST',
        body: JSON.stringify({ term: 'relocation' }),
      });
    });

    it('serves context, statistics, links and prompts', async () => {
      expect((await call(client, 'omnimemory_get_context', { modelId: 'claude' })).text).toContain(
        'detailed explanations'
      );
      expect(await call(client, 'omnimemory_stats')).toMatchObject({
        totalMemories: 1,
        pendingProposals: 0,
      });
      expect(await call(client, 'omnimemory_related', { name: 'user' })).toMatchObject({
        count: 1,
      });
      const resource = await client.readResource({ uri: 'omnimemory://context' });
      expect(JSON.stringify(resource)).toContain('detailed explanations');
      const prompt = await client.getPrompt({
        name: 'search_memories',
        arguments: { query: 'explanations' },
      });
      expect(JSON.stringify(prompt)).toContain('detailed explanations');
    });

    it('reports unusable input as an error', async () => {
      expect((await call(client, 'omnimemory_store', { entity: 'User' })).error).toContain(
        'is required'
      );
      expect((await call(client, 'omnimemory_nope')).error).toContain('Unknown tool');
    });
  });

  describe('two copies at once, as Claude starts them', () => {
    const cleanups: Array<() => unknown> = [];

    afterEach(async () => {
      for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    });

    it('share facts, survive a restart, and pass on the approval page', async () => {
      const temp = makeTempDir();
      cleanups.push(temp.remove);
      const port = nextPort++;
      const env = serverEnv(temp.dir, port, { REQUIRE_APPROVAL: 'false' });
      const [first, second] = await Promise.all([connect(env), connect(env)]);
      cleanups.push(
        () => first.client.close(),
        () => second.client.close()
      );

      const store = (client: Client, value: string) =>
        call(client, 'omnimemory_store', { ...fact, value });
      await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          store(i % 2 ? first.client : second.client, `fact ${i}`)
        )
      );
      for (const { client } of [first, second]) {
        expect(await call(client, 'omnimemory_stats')).toMatchObject({ totalMemories: 20 });
      }

      // Whichever copy has the page, it must stay available when one of them quits.
      await waitFor(async () => (await fetch(`http://localhost:${port}/health`)).ok);
      await first.client.close();
      await waitFor(() => !isRunning(first.pid));
      await waitFor(
        async () =>
          fetch(`http://localhost:${port}/health`).then(
            (r) => r.ok,
            () => false
          ),
        15_000
      );

      await store(second.client, 'after');
      await second.client.close();
      const third = await connect(env);
      cleanups.push(() => third.client.close());
      expect(await call(third.client, 'omnimemory_stats')).toMatchObject({ totalMemories: 21 });
    });

    it('keeps working when another program has the port', async () => {
      const temp = makeTempDir();
      cleanups.push(temp.remove);
      const { createServer } = await import('node:http');
      const port = nextPort++;
      const other = createServer((_req, res) => res.end('something else'));
      await new Promise<void>((resolve) => other.listen(port, '127.0.0.1', resolve));
      cleanups.push(() => other.close());

      const { client } = await connect(serverEnv(temp.dir, port));
      cleanups.push(() => client.close());
      let result: Json = {};
      await waitFor(async () => {
        result = await call(client, 'omnimemory_store', fact);
        return result.approvalUrl === undefined;
      });
      expect(result).toMatchObject({
        status: 'pending_approval',
        message: expect.stringContaining('API_PORT'),
      });
    });

    it('exits when the client disappears, and writes only protocol messages to stdout', async () => {
      const temp = makeTempDir();
      cleanups.push(temp.remove);
      const child = spawn(process.execPath, ['--import', 'tsx', SERVER], {
        env: serverEnv(temp.dir, nextPort++),
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += chunk));
      child.stderr.on('data', (chunk) => (stderr += chunk));
      const exited = new Promise((resolve) => child.on('exit', resolve));
      await waitFor(() => stderr.includes('MCP Server started'));
      child.stdin.end();
      expect(await exited).toBe(0);
      expect(stdout).toBe('');
    });
  });

  describe('deciding in the chat', () => {
    const cleanups: Array<() => unknown> = [];
    afterEach(async () => {
      for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    });

    async function start(capabilities: ClientCapabilities, extra: Record<string, string> = {}) {
      const temp = makeTempDir();
      cleanups.push(temp.remove);
      const port = nextPort++;
      const { client } = await connect(serverEnv(temp.dir, port, extra), capabilities);
      cleanups.push(() => client.close());
      const query = async () =>
        ((await call(client, 'omnimemory_query', { entity: 'User' })).memories as Json[]).map(
          (memory) => memory.value
        );
      return { client, port, query, dir: temp.dir };
    }

    describe('with a dialog', () => {
      async function startWithDialog(extra: Record<string, string> = {}) {
        const started = await start({ elicitation: { form: {} } }, extra);
        const asked: Array<{ message: string; choices: string[] }> = [];
        const answers: Array<(choices: string[]) => ElicitResult> = [];
        started.client.setRequestHandler(ElicitRequestSchema, ({ params }) => {
          const schema = (params as { requestedSchema: { properties: Json } }).requestedSchema;
          const choices = (schema.properties.decision as { enum: string[] }).enum;
          asked.push({ message: params.message, choices });
          return answers.shift()!(choices);
        });
        const choose = (text: string) =>
          answers.push((choices) => ({
            action: 'accept',
            content: { decision: choices.find((choice) => choice.includes(text))! },
          }));
        return { ...started, asked, answers, choose };
      }

      it('saves, replaces and deletes only what the user chooses', async () => {
        const { client, query, asked, choose } = await startWithDialog();
        choose('Save');
        expect(await call(client, 'omnimemory_store', fact)).toMatchObject({ status: 'stored' });
        expect(asked[0]).toEqual({
          message: 'Save this in OmniMemory?\n\nYou prefer detailed explanations',
          choices: ['Save', 'Do not save'],
        });
        expect(await query()).toEqual(['detailed explanations']);

        choose('replace “You prefer detailed');
        await call(client, 'omnimemory_store', { ...fact, value: 'brief answers' });
        expect(await query()).toEqual(['brief answers']);

        choose('Do not save');
        expect(
          await call(client, 'omnimemory_store', { ...fact, value: 'long answers' })
        ).toMatchObject({ status: 'rejected' });

        const [{ id }] = (await call(client, 'omnimemory_query', { entity: 'User' }))
          .memories as Json[];
        choose('Keep it');
        expect(await call(client, 'omnimemory_forget', { ids: [id] })).toMatchObject({
          status: 'rejected',
        });
        expect(await query()).toEqual(['brief answers']);
        choose('Delete');
        expect(await call(client, 'omnimemory_forget', { ids: [id] })).toMatchObject({
          status: 'deleted',
        });
        expect(asked.at(-1)!.message).toContain('You prefer brief answers');
        expect(await query()).toEqual([]);
        expect((await call(client, 'omnimemory_forget', { ids: [id] })).error).toContain(
          'Nothing is saved'
        );
      });

      it('keeps it waiting when the user closes the dialog, and rejects it on "no"', async () => {
        const { client, query, answers, port } = await startWithDialog();
        answers.push(() => ({ action: 'cancel' }));
        expect(await call(client, 'omnimemory_store', fact)).toMatchObject({
          status: 'pending_approval',
          approvalUrl: `http://localhost:${port}/approve`,
        });
        expect(await call(client, 'omnimemory_stats')).toMatchObject({ pendingProposals: 1 });
        answers.push(() => ({ action: 'decline' }));
        await call(client, 'omnimemory_store', fact);
        expect(await call(client, 'omnimemory_stats')).toMatchObject({ pendingProposals: 0 });
        expect(await query()).toEqual([]);
      });

      it('shows a work note and the beginning of a text, but not of a file', async () => {
        const { client, asked, choose, dir } = await startWithDialog();
        choose('Save');
        await call(client, 'omnimemory_save_work', {
          title: 'Checkout',
          project: 'Shop',
          result: 'It is live',
          open: ['Test on phones'],
        });
        expect(asked[0].message).toMatch(/Checkout\nIt is live[^]*Still to do: Test on phones/);
        choose('Save');
        const text = { title: 'Plan', about: 'The plan', text: 'Two clinics' };
        await call(client, 'omnimemory_save_document', text);
        expect(asked[1].message).toContain('“Two clinics”');
        const path = join(dir, 'my plan.md');
        writeFileSync(path, 'Three clinics');
        choose('Do not save');
        const answer = await call(client, 'omnimemory_save_document', { path, about: 'x' });
        expect(asked[2].message).toContain('Read it first: http://localhost');
        expect(JSON.stringify([asked[2], answer])).not.toContain('Three clinics');
      });

      it('saves right away in the other mode, but still asks before replacing', async () => {
        const { client, query, asked, choose, port } = await startWithDialog();
        await fetch(`http://localhost:${port}/approval-mode`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'show' }),
        });
        const saved = await call(client, 'omnimemory_store', fact);
        expect(saved).toMatchObject({ status: 'stored' });
        expect(asked).toEqual([]);

        choose('Do not save');
        const change = { ...fact, value: 'brief answers', replaces: [saved.memoryId] };
        await call(client, 'omnimemory_store', change);
        expect(await query()).toEqual(['detailed explanations']);

        // Its own, from a moment ago. Anything else needs the user, as above.
        expect(await call(client, 'omnimemory_forget', { ids: [saved.memoryId] })).toMatchObject({
          status: 'undone',
        });
        expect(await query()).toEqual([]);
        expect(asked).toHaveLength(1);
      });
    });

    describe('with a card', () => {
      const cards = {
        extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } },
      };
      type Card = {
        state: string;
        key: string;
        review: { id: string; choices: Json[] };
        item: Json;
      };
      const callRaw = async (client: Client, name: string, args: Json) =>
        (await client.callTool({ name, arguments: args })) as unknown as {
          content: Array<{ text: string }>;
          _meta: Record<string, Card>;
        };

      it('offers the card, and its button only to the card', async () => {
        const { client } = await start(cards);
        const { tools } = await client.listTools();
        const store = tools.find((tool) => tool.name === 'omnimemory_store')!;
        const { resourceUri } = store._meta!.ui as { resourceUri: string };
        const { contents } = await client.readResource({ uri: resourceUri });
        expect(contents[0]).toMatchObject({
          mimeType: 'text/html;profile=mcp-app',
          text: expect.stringContaining('ui/initialize'),
        });
        expect(tools.find((tool) => tool.name === 'omnimemory_decide')!._meta).toEqual({
          ui: { visibility: ['app'] },
        });
      });

      it('saves what the user presses, corrected and only with the key of the card', async () => {
        const { client, query } = await start(cards);
        const result = await callRaw(client, 'omnimemory_store', fact);
        const { key, review } = result._meta['omnimemory/card'];
        // What the AI sees must not have the key.
        expect(result.content[0].text).not.toContain(key);
        const press = (args: Json) =>
          call(client, 'omnimemory_decide', { id: review.id, key, ...args });
        for (const wrong of [undefined, '', 'guess']) {
          expect((await press({ choice: 'save', key: wrong })).error).toContain('earlier session');
        }
        expect(await query()).toEqual([]);
        expect((await press({ choice: 'save', value: ' ' })).error).toContain('value is required');
        const saved = (await press({ choice: 'save', value: 'brief answers' })) as unknown as Card;
        expect(saved).toMatchObject({ state: 'saved', item: { text: 'You prefer brief answers' } });
        expect(await query()).toEqual(['brief answers']);
        expect((await press({ choice: 'save' })).error).toContain('earlier session');

        const undo = { id: saved.item.id, key: saved.key, choice: 'undo' };
        expect(await call(client, 'omnimemory_decide', undo)).toMatchObject({ state: 'done' });
        expect(await query()).toEqual([]);
      });

      it('never sends the text of a file before the user has approved it', async () => {
        const { client, dir } = await start(cards);
        const path = join(dir, 'plan.md');
        writeFileSync(path, 'Three clinics');
        const result = await callRaw(client, 'omnimemory_save_document', { path, about: 'x' });
        expect(result._meta['omnimemory/card'].state).toBe('waiting');
        expect(JSON.stringify(result)).not.toContain('Three clinics');
      });
    });

    it('does not offer cards or their button to other programs', async () => {
      const { client } = await start({});
      const { tools } = await client.listTools();
      expect(tools.some((tool) => tool.name === 'omnimemory_decide' || tool._meta)).toBe(false);
      const pressed = await call(client, 'omnimemory_decide', {
        id: 'x',
        choice: 'save',
        key: 'x',
      });
      expect(pressed.error).toContain('earlier session');
      expect(await call(client, 'omnimemory_stats')).toMatchObject({
        approval: 'ask',
        dashboardUrl: expect.stringContaining('/dashboard'),
      });
    });
  });
});
