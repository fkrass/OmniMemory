import { request, type Server } from 'node:http';
import { createServer } from 'node:http';
import { readdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { isAbsolute, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Vault } from '../core/vault.js';
import { SqliteStore } from '../persistence/sqlite-store.js';
import { makeDocx } from '../testing/files.js';
import { makeTempDir } from '../testing/helpers.js';
import { createApprovalApi, startApprovalApi, type ApprovalApi } from './server.js';

function listen(server: Server, port = 0): Promise<number> {
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

describe('approval API', () => {
  let temp: ReturnType<typeof makeTempDir>;
  let vault: Vault;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    temp = makeTempDir();
    vault = new Vault(new SqliteStore(join(temp.dir, 'test.db')));
    server = createApprovalApi(vault);
    port = await listen(server);
  });

  afterEach(async () => {
    server.close();
    server.closeAllConnections();
    await vault.close();
    temp.remove();
    vi.restoreAllMocks();
  });

  /** fetch() does not allow setting Host, so this uses the plain client. */
  function send(
    method: string,
    path: string,
    options: { headers?: Record<string, string>; body?: string | Uint8Array } = {}
  ): Promise<{ status: number; headers: Record<string, unknown>; body: Record<string, unknown> }> {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          method,
          path,
          headers: { host: `localhost:${port}`, ...options.headers },
        },
        (res) => {
          let text = '';
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => {
            const isJson = String(res.headers['content-type']).includes('json');
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: isJson ? JSON.parse(text) : { text },
            });
          });
        }
      );
      req.on('error', reject);
      req.end(options.body);
    });
  }

  const fact = { entity: 'User', relationship: 'prefers', value: 'tea' };
  const post = (path: string, body: object) => send('POST', path, { body: JSON.stringify(body) });

  it('takes a proposal from creation to approval', async () => {
    const created = await post('/proposals', fact);
    expect(created.status).toBe(201);
    const id = created.body.proposalId as string;
    expect((await send('GET', '/proposals')).body.proposals).toMatchObject([{ id, source: 'api' }]);
    expect(vault.getMemories()).toEqual([]);

    expect((await send('POST', `/proposals/${id}/approve`)).status).toBe(200);
    expect(vault.getMemories()).toMatchObject([fact]);
    expect((await send('POST', `/proposals/${id}/approve`)).status).toBe(404);
  });

  it('shows a waiting document, and saves it in place of the older one', async () => {
    const save = (text: string) =>
      vault.saveDocument({ title: 'Plan', about: 'The plan', text, complete: true }, true);
    await save('First version');
    const [first] = vault.getDocumentsToReview();
    expect((await post(`/proposals/${first.id}/approve`, {})).status).toBe(200);
    await save(`<b>Second</b> version ${'x'.repeat(3000)}`);

    const { documents } = (await send('GET', '/proposals')).body as {
      documents: Array<{ id: string; preview: string }>;
    };
    expect(documents).toMatchObject([{ older: [{ id: first.id }], document: { kind: 'copy' } }]);
    expect(documents[0].preview).toHaveLength(1500);
    const [{ id }] = documents;
    const text = await send('GET', `/documents/${id}/text`);
    expect(text.headers['content-type']).toContain('text/plain');
    expect(text.headers['x-content-type-options']).toBe('nosniff');
    expect((text.body.text as string).length).toBeGreaterThan(3000);

    expect(await post(`/proposals/${id}/approve`, { replace: true })).toMatchObject({
      body: { documentId: id },
    });
    expect((await send('GET', '/memories')).body.documents).toMatchObject([{ id }]);
    expect((await send('GET', `/documents/${first.id}/text`)).status).toBe(404);
  });

  it('asks before something is deleted, and lets the user correct a waiting fact', async () => {
    const { memoryId } = (await post('/memories', fact)).body as { memoryId: string };
    vault.proposeDeletion([memoryId], 'codex');
    const waiting = async () =>
      (await send('GET', '/proposals')).body.deletions as Array<{ id: string }>;
    const [deletion] = await waiting();
    expect(deletion).toMatchObject({
      source: 'codex',
      items: [{ kind: 'fact', text: 'You prefer tea' }],
    });
    await send('POST', `/proposals/${deletion.id}/reject`);
    expect(await waiting()).toEqual([]);
    expect(vault.getMemories()).toHaveLength(1);
    const again = vault.proposeDeletion([memoryId]);
    expect(await post(`/proposals/${again.id}/approve`, {})).toMatchObject({
      body: { deleted: 1 },
    });
    expect(vault.getMemories()).toEqual([]);

    const { proposalId } = (await post('/proposals', fact)).body;
    await post(`/proposals/${proposalId}/approve`, { value: 'green tea' });
    expect(vault.getMemories()).toMatchObject([{ value: 'green tea' }]);
  });

  it('shows what assistants saved and read, and takes back what was saved', async () => {
    const old = vault.remember({ ...fact, value: 'coffee', source: 'claude-ai' }).memory;
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
    const { memory } = vault.remember({ ...fact, source: 'codex-mcp-client' }, [old.id]);
    await tick();
    const { note } = vault.saveNote({ title: 'Checkout', result: 'Live', source: 'claude-code' });
    await tick();
    vault.recordRead('gemini-cli', [memory.id, note.id, note.id]);
    const activity = async () => (await send('GET', '/activity')).body.activity as object[];
    expect(await activity()).toMatchObject([
      { action: 'read', by: 'Gemini', items: [{ text: 'You prefer tea' }, { text: 'Checkout' }] },
      { action: 'saved', by: 'Claude Code', items: [{ kind: 'note', text: 'Checkout' }] },
      { action: 'saved', by: 'ChatGPT or Codex', items: [{ id: memory.id }] },
    ]);
    expect((await send('POST', `/undo/${memory.id}`)).status).toBe(200);
    expect((await send('POST', `/undo/${memory.id}`)).status).toBe(404);
    expect(vault.getMemories().filter((m) => !m.note)).toMatchObject([{ value: 'coffee' }]);
    // Nothing of the deleted text is left in the list.
    expect((await activity())[0]).toMatchObject({ items: [{ text: 'Checkout' }] });

    vault.setIncognito(true);
    vault.recordRead('codex', [note.id]);
    expect(vault.getActivity().filter(({ action }) => action === 'read')).toHaveLength(1);
  });

  it('shows what an assistant would find', async () => {
    vault.remember({ entity: 'Atlas', relationship: 'uses', value: 'PostgreSQL' });
    expect((await send('GET', '/search?q=postgresql')).body).toMatchObject({
      memories: [{ sentence: 'Atlas uses PostgreSQL', key: 'atlas' }],
    });
    expect((await send('GET', '/search?q=')).status).toBe(400);
    // Trying it is not an assistant reading it.
    expect(vault.getActivity().every(({ action }) => action === 'saved')).toBe(true);
  });

  it('lets the user choose whether to be asked', async () => {
    const mode = async () => (await send('GET', '/approval-mode')).body.mode;
    expect(await mode()).toBe('ask');
    await post('/approval-mode', { mode: 'show' });
    expect(await mode()).toBe('show');
    expect((await post('/approval-mode', { mode: 'never' })).status).toBe(400);
    expect(await mode()).toBe('show');
  });

  it('saves a file that the user adds, also in place of a copy, and deletes it', async () => {
    const add = (query: string, body: string | Uint8Array) =>
      send('POST', `/documents?${query}`, { body });
    const bad = await add('name=run.sh', 'echo');
    expect(bad).toMatchObject({ status: 400, body: { error: expect.stringContaining('.sh') } });

    await vault.saveDocument(
      { title: 'Study', project: 'Atlas', about: 'x', text: 'Short' },
      false
    );
    const [points] = vault.getDocuments();
    const added = await add(
      `name=${encodeURIComponent('Größe.docx')}&replaces=${points.id}`,
      makeDocx()
    );
    expect(added.status).toBe(201);
    expect(vault.getDocuments()).toMatchObject([
      { title: 'Study', project: 'Atlas', about: 'x', kind: 'original', location: 'Größe.docx' },
    ]);
    const id = added.body.documentId as string;
    expect((await add('name=again.docx&project=Atlas', makeDocx())).body.error).toContain(
      'already'
    );

    const related = await post('/memories/delete-related', { term: 'TRUST' });
    expect(related.body).toMatchObject({ deleted: 0, documents: 1 });
    expect((await send('DELETE', `/documents/${id}`)).status).toBe(200);
    expect((await send('DELETE', `/documents/${id}`)).status).toBe(404);
    expect(vault.getDocuments()).toEqual([]);
  });

  it('rejects a proposal without saving it', async () => {
    const { body } = await post('/proposals', fact);
    expect((await send('POST', `/proposals/${body.proposalId}/reject`)).status).toBe(200);
    expect(vault.getStats()).toMatchObject({ totalMemories: 0, pendingProposals: 0 });
  });

  it('replaces an older fact when the user chooses to, and can restore it', async () => {
    const old = (await post('/memories', { ...fact, value: 'coffee' })).body.memoryId as string;
    const { body } = await post('/proposals', fact);
    expect((await send('GET', '/proposals')).body.proposals).toMatchObject([
      { similar: [{ id: old, value: 'coffee', suggested: false }] },
    ]);
    const bad = await post(`/proposals/${body.proposalId}/approve`, { replaces: 'all' });
    expect(bad.status).toBe(400);
    await post(`/proposals/${body.proposalId}/approve`, { replaces: [old] });

    const after = (await send('GET', '/memories')).body;
    expect(after).toMatchObject({
      memories: [{ value: 'tea' }],
      history: [{ id: old, value: 'coffee' }],
    });
    expect((await send('POST', `/memories/${old}/restore`)).status).toBe(200);
    expect(vault.getMemories()).toHaveLength(2);
    expect((await send('POST', '/memories/unknown/restore')).status).toBe(404);
  });

  it('approves, finishes and deletes work notes', async () => {
    const note = { title: 'Move', project: 'Office', result: 'Lease signed' };
    const { note: first } = vault.saveNote({ ...note, open: ['Order desks', 'Paint'] });
    const [paint, desks] = vault.openItems('Office');
    vault.proposeNote({ ...note, title: 'Desks', done: [desks.id] });
    const { notes } = (await send('GET', '/proposals')).body as { notes: Array<{ id: string }> };
    expect(notes).toMatchObject([{ note: { title: 'Desks' }, done: [{ value: 'Order desks' }] }]);
    const approved = await post(`/proposals/${notes[0].id}/approve`, { done: [desks.id] });
    expect(approved).toMatchObject({ status: 200, body: { message: 'Work note approved' } });

    expect((await send('POST', `/memories/${paint.id}/done`)).status).toBe(200);
    expect((await send('POST', `/memories/${paint.id}/done`)).status).toBe(404);
    expect(vault.openItems('Office')).toEqual([]);

    expect((await send('DELETE', `/notes/${first.id}`)).status).toBe(200);
    expect((await send('DELETE', `/notes/${first.id}`)).status).toBe(404);
    const { body } = await send('GET', '/memories');
    expect(body).toMatchObject({ memories: [], notes: [{ title: 'Desks' }], history: [] });
    expect((await post('/memories/delete-related', { term: 'desks' })).body.deleted).toBe(1);
    expect(vault.getNotes()).toEqual([]);
  });

  it('lets the user decide about names that look alike', async () => {
    await post('/memories', { entity: 'Atlas', relationship: 'deadline', value: 'May' });
    await post('/memories', { entity: 'Project Atlas', relationship: 'owner', value: 'Priya' });
    const pair = { name: 'Atlas', target: 'Project Atlas' };
    expect((await send('GET', '/proposals')).body.names).toMatchObject([pair]);
    expect((await post('/names', { ...pair, decision: 'maybe' })).status).toBe(400);
    expect((await post('/names', { decision: 'same' })).status).toBe(400);
    expect((await post('/names', { ...pair, decision: 'same' })).status).toBe(200);
    expect((await send('GET', '/proposals')).body.names).toEqual([]);
    expect((await send('GET', '/memories')).body.names).toEqual([{ ...pair, same: true }]);
    expect((await post('/names', { ...pair, decision: 'undo' })).status).toBe(200);
    expect((await post('/names', { ...pair, decision: 'undo' })).status).toBe(404);
  });

  it('corrects a fact without keeping the old text', async () => {
    const { body } = await post('/memories', { ...fact, value: 'tae' });
    const put = (id: unknown, change: object) =>
      send('PUT', `/memories/${id}`, { body: JSON.stringify(change) });
    expect(await put(body.memoryId, fact)).toMatchObject({ status: 200, body: { memory: fact } });
    expect((await send('GET', '/memories')).body).toMatchObject({ memories: [fact], history: [] });
    expect((await put('unknown', fact)).status).toBe(404);
    expect((await put(body.memoryId, { ...fact, value: '' })).body.error).toBe('value is required');
    const second = (await post('/memories', { ...fact, value: 'coffee' })).body.memoryId;
    expect((await put(second, fact)).status).toBe(400);
  });

  it('says when a backup is due, with a command that works from any folder', async () => {
    await post('/memories', fact);
    const { backup } = (await send('GET', '/memories')).body as { backup: { command: string } };
    expect(backup).toMatchObject({ lastExport: null, due: true });
    const [, file] = backup.command.match(/^node "(.+)" export$/)!;
    expect(file).toMatch(/dist[\\/]cli[\\/]index\.js$/);
    expect(isAbsolute(file)).toBe(true);
    vault.markExported();
    expect((await send('GET', '/memories')).body.backup).toMatchObject({
      lastExport: expect.any(String),
      due: false,
    });
  });

  it('lists old copies of the database, and deletes nothing else', async () => {
    const copy = join(temp.dir, 'test.db.backup-v5');
    writeFileSync(copy, 'old facts');
    expect((await send('GET', '/memories')).body.oldCopies).toMatchObject([
      { path: copy, bytes: 9 },
    ]);
    const remove = (path: unknown) => post('/old-copies/delete', { path });
    expect((await remove(join(temp.dir, 'test.db'))).status).toBe(404);
    expect((await remove(undefined)).status).toBe(400);
    expect((await remove([copy])).status).toBe(400);
    expect((await remove(copy)).status).toBe(200);
    expect((await remove(copy)).status).toBe(404);
    expect(readdirSync(temp.dir).filter((name) => !/-(wal|shm)$/.test(name))).toEqual(['test.db']);
  });

  it('stores and deletes facts', async () => {
    const { status, body } = await post('/memories', fact);
    expect(status).toBe(201);
    expect((await post('/memories', fact)).status).toBe(200);
    expect((await send('DELETE', `/memories/${body.memoryId}`)).status).toBe(200);
    expect((await send('DELETE', `/memories/${body.memoryId}`)).status).toBe(404);
  });

  it('deletes all facts containing a term, only in the chosen field', async () => {
    await post('/memories', fact);
    await post('/memories', { ...fact, entity: 'Tea shop', value: 'cash' });
    const wrong = await post('/memories/delete-related', { term: 'tea', field: 'id' });
    expect(wrong.status).toBe(400);
    const result = await post('/memories/delete-related', { term: 'tea', field: 'value' });
    expect(result.body.deleted).toBe(1);
    expect(vault.getMemories()).toMatchObject([{ entity: 'Tea shop' }]);

    const old = vault.getMemories()[0].id;
    vault.remember({ ...fact, value: 'coffee' }, [old]);
    const outdated = await post('/memories/delete-related', { term: 'tea shop' });
    expect(outdated.body.deleted).toBe(1);
    expect(vault.getHistory()).toEqual([]);
  });

  it('reports the current memory policy', async () => {
    expect((await send('GET', '/memory-policy')).body.policy).toBeNull();
    await post('/memories', { entity: 'User', relationship: 'memory_policy', value: 'strict' });
    expect((await send('GET', '/memory-policy')).body.policy).toBe('strict');
  });

  it('switches incognito mode', async () => {
    expect((await post('/incognito', { enabled: true })).body).toEqual({ incognito: true });
    expect((await send('GET', '/incognito')).body).toEqual({ incognito: true });
    expect((await send('DELETE', '/incognito')).status).toBe(404);
  });

  it.each(['/', '/approve', '/dashboard'])(
    'serves %s and forbids showing it in a frame',
    async (path) => {
      const page = await send('GET', path);
      expect(page.status).toBe(200);
      expect(page.headers['x-frame-options']).toBe('DENY');
      expect(page.headers['content-security-policy']).toContain('frame-ancestors');
    }
  );

  it.each([
    ['a website', { origin: 'https://evil.example' }],
    ['a page without an address', { origin: 'null' }],
    ['another local port', { origin: 'http://localhost:9999' }],
    ['a domain pointing at this computer', { host: 'evil.example' }],
    ['a script or image tag', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' }],
  ])('refuses requests from %s', async (_name, headers) => {
    const { body } = await post('/proposals', fact);
    const approve = await send('POST', `/proposals/${body.proposalId}/approve`, {
      headers: headers as Record<string, string>,
    });
    expect(approve.status).toBe(403);
    expect(
      (await send('GET', '/memories', { headers: headers as Record<string, string> })).status
    ).toBe(403);
    expect(vault.getMemories()).toEqual([]);
  });

  it('accepts its own pages and links to them', async () => {
    const own = { origin: `http://localhost:${port}`, 'sec-fetch-site': 'same-origin' };
    expect(
      (await send('POST', '/incognito', { headers: own, body: '{"enabled":false}' })).status
    ).toBe(200);
    const link = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' };
    expect((await send('GET', '/approve', { headers: link })).status).toBe(200);
  });

  it('answers unusable requests with a reason', async () => {
    expect((await send('POST', '/memories', { body: 'not json' })).body.error).toBe(
      'Invalid JSON body'
    );
    expect((await send('POST', '/memories', { body: '[]' })).status).toBe(400);
    expect((await post('/memories', { entity: 'User' })).body.error).toBe(
      'relationship is required'
    );
    const huge = await post('/memories', { ...fact, value: 'x'.repeat(2 * 1024 * 1024) });
    expect(huge).toMatchObject({
      status: 400,
      body: { error: 'This is too large (at most 1 MB)' },
    });
    expect((await send('GET', '/nope')).status).toBe(404);
  });

  it('does not reveal internal errors', async () => {
    vi.spyOn(vault, 'getMemories').mockImplementation(() => {
      throw new Error('secret path /Users/someone');
    });
    expect((await send('GET', '/memories')).body.error).toBe('Internal server error');
  });

  describe('when the port is taken', () => {
    let api: ApprovalApi | undefined;

    afterEach(() => api?.close());

    it('points to the page of another copy using the same database, then takes over', async () => {
      const second = new Vault(new SqliteStore(join(temp.dir, 'test.db')));
      api = startApprovalApi(second, port, 50);
      await vi.waitFor(() =>
        expect(console.error).toHaveBeenCalledWith(expect.stringContaining('already serves'))
      );
      expect(api.approvalUrl()).toBe(`http://localhost:${port}/approve`);

      server.close();
      server.closeAllConnections();
      await vi.waitFor(() =>
        expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Approval page: http'))
      );
      expect((await send('GET', '/health')).body.vault).toBe(second.id);
      api.close();
      await second.close();
    });

    it('does not point to a page of another program or another database', async () => {
      const other = new Vault(new SqliteStore(join(temp.dir, 'other.db')));
      api = startApprovalApi(other, port, 50);
      await vi.waitFor(() => expect(api!.approvalUrl()).toBeNull());
      api.close();

      const stranger = createServer((_req, res) => res.end('hello'));
      const strangerPort = await listen(stranger);
      api = startApprovalApi(vault, strangerPort, 50);
      await vi.waitFor(() => expect(api!.approvalUrl()).toBeNull());
      stranger.close();
      stranger.closeAllConnections();
      await other.close();
    });
  });
});
