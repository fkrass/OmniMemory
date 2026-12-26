import { spawn } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseToml } from 'smol-toml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Vault } from '../core/vault.js';
import { SqliteStore } from '../persistence/sqlite-store.js';
import { makeTempDir } from '../testing/helpers.js';
import {
  getServerEntry,
  patchJsonConfig,
  patchTomlConfig,
  removeFromJson,
  removeFromToml,
  toTomlText,
  writeStartFile,
} from './clients.js';
import { updateSettings } from './commands/setup.js';
import { parseAnswers } from './setup-options.js';

const isWindows = process.platform === 'win32';
/** The setup would otherwise ask the real Claude Code of whoever runs the tests. */
const pathWithoutClaude = (process.env.PATH ?? '')
  .split(delimiter)
  .filter((folder) => !['', '.exe', '.cmd'].some((end) => existsSync(join(folder, `claude${end}`))))
  .join(delimiter);

describe('setup', () => {
  let temp: ReturnType<typeof makeTempDir>;
  let path: string;
  const entry = { command: '/usr/bin/node', args: ['/app/dist/cli/index.js', 'start'] };

  beforeEach(() => {
    temp = makeTempDir();
    path = join(temp.dir, 'Claude', 'claude_desktop_config.json');
  });

  afterEach(() => temp.remove());

  function writeClaudeConfig(content: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }

  it('creates the Claude settings when there are none', () => {
    expect(patchJsonConfig(path, entry)).toEqual({
      status: 'added',
      backupPath: undefined,
    });
    expect(JSON.parse(readFileSync(path, 'utf-8'))).toEqual({ mcpServers: { omnimemory: entry } });
  });

  it('keeps everything else in the Claude settings, and a backup', () => {
    const original = JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } });
    writeClaudeConfig(original);
    const result = patchJsonConfig(path, entry);
    expect(JSON.parse(readFileSync(path, 'utf-8'))).toEqual({
      theme: 'dark',
      mcpServers: { other: { command: 'x' }, omnimemory: entry },
    });
    expect(result.status === 'added' && readFileSync(result.backupPath!, 'utf-8')).toBe(original);
  });

  it.each(['{ "mcpServers": { // my notes', '[]', '{"mcpServers": []}', ''])(
    'never replaces settings it cannot read: %s',
    (content) => {
      writeClaudeConfig(content);
      expect(patchJsonConfig(path, entry).status).toBe('unreadable');
      expect(readFileSync(path, 'utf-8')).toBe(content);
      expect(readdirSync(dirname(path))).toHaveLength(1);
    }
  );

  it('leaves an existing entry alone', () => {
    const content = '{"mcpServers":{"omnimemory":{"command":"mine"}}}';
    writeClaudeConfig(content);
    expect(patchJsonConfig(path, entry).status).toBe('already-configured');
    expect(readFileSync(path, 'utf-8')).toBe(content);
  });

  it('accepts an empty file only from clients that create one', () => {
    writeClaudeConfig('\n');
    expect(patchJsonConfig(path, entry).status).toBe('unreadable');
    expect(patchJsonConfig(path, entry, { mayBeEmpty: true }).status).toBe('added');
    expect(JSON.parse(readFileSync(path, 'utf-8'))).toEqual({ mcpServers: { omnimemory: entry } });
  });

  it('creates the ChatGPT and Codex settings when there are none', () => {
    expect(patchTomlConfig(path, entry)).toEqual({ status: 'added', backupPath: undefined });
    expect(readFileSync(path, 'utf-8')).toBe(`${toTomlText(entry)}\n`);
  });

  it('adds to the ChatGPT and Codex settings without touching a line of them', () => {
    const original =
      '# my notes\r\nmodel = "x"  # keep\r\n\r\n[mcp_servers.other]\r\ncommand = "y"\r\n';
    writeClaudeConfig(original);
    const windowsEntry = {
      command: 'C:\\Program Files\\node.exe',
      args: ["C:\\it's\\ü.js", 'start'],
    };
    const result = patchTomlConfig(path, windowsEntry);
    const content = readFileSync(path, 'utf-8');
    expect(content.startsWith(original.trimEnd())).toBe(true);
    expect(JSON.parse(JSON.stringify(parseToml(content)))).toEqual({
      model: 'x',
      mcp_servers: { other: { command: 'y' }, omnimemory: windowsEntry },
    });
    expect(result.status === 'added' && readFileSync(result.backupPath!, 'utf-8')).toBe(original);
    expect(patchTomlConfig(path, entry).status).toBe('already-configured');
    expect(readFileSync(path, 'utf-8')).toBe(content);
  });

  it.each([
    'model = ',
    'mcp_servers = 1',
    'mcp_servers = { other = { command = "y" } }',
    '[[mcp_servers]]\ncommand = "y"',
  ])('never changes ChatGPT and Codex settings it cannot add to: %s', (content) => {
    writeClaudeConfig(content);
    expect(patchTomlConfig(path, entry).status).toBe('unreadable');
    expect(readFileSync(path, 'utf-8')).toBe(content);
    expect(readdirSync(dirname(path))).toHaveLength(1);
  });

  const ours = (path: string) => ({ command: '/old/node', args: [path, 'start'] });

  it('changes its own entry after a move, but none that the user wrote', () => {
    for (const old of [
      ours('/old/OmniMemory/dist/cli/index.js'),
      ours('C:\\Users\\me\\.omnimemory\\app\\start.mjs'),
    ]) {
      writeClaudeConfig(
        JSON.stringify({ mcpServers: { omnimemory: { ...old, env: { A: '1' } } } })
      );
      expect(patchJsonConfig(path, entry).status).toBe('updated');
      expect(JSON.parse(readFileSync(path, 'utf-8'))).toEqual({
        mcpServers: { omnimemory: { ...entry, env: { A: '1' } } },
      });
      expect(patchJsonConfig(path, entry).status).toBe('already-configured');

      const others = 'startup_timeout_sec = 20 # slow\n\n[mcp_servers.omnimemory.env]\nA = "1"\n';
      const table = `[mcp_servers.omnimemory]\ncommand = "/old/node"\nargs = [\n  ${JSON.stringify(old.args[0])},\n  "start",\n]\n`;
      writeClaudeConfig(`# mine\n${table}${others}`);
      expect(patchTomlConfig(path, entry).status).toBe('updated');
      expect(readFileSync(path, 'utf-8')).toBe(`# mine\n${toTomlText(entry)}\n${others}`);
      expect(patchTomlConfig(path, entry).status).toBe('already-configured');
    }
    const own = '[mcp_servers.omnimemory]\ncommand = "npx"\nargs = ["-y", "omnimemory-mcp"]\n';
    writeClaudeConfig(own);
    expect(patchTomlConfig(path, entry).status).toBe('already-configured');
    expect(readFileSync(path, 'utf-8')).toBe(own);
  });

  it('is not misled by other ways to write the same settings', () => {
    const inline = `mcp_servers.omnimemory = { command = "/old/node", args = ["/x/dist/cli/index.js", "start"] }\n`;
    writeClaudeConfig(inline);
    expect(patchTomlConfig(path, entry).status).toBe('unreadable');
    expect(removeFromToml(path)).toBe(false);
    expect(readFileSync(path, 'utf-8')).toBe(inline);
  });

  it('removes only its own entry', () => {
    writeClaudeConfig(JSON.stringify({ theme: 'dark', mcpServers: { other: {}, omnimemory: {} } }));
    expect(removeFromJson(path)).toBe(true);
    expect(JSON.parse(readFileSync(path, 'utf-8'))).toEqual({
      theme: 'dark',
      mcpServers: { other: {} },
    });
    expect(removeFromJson(path)).toBe(false);
    expect(removeFromJson(join(temp.dir, 'missing.json'))).toBe(false);

    const [before, after] = ['# mine\nmodel = "x"\n\n', '[mcp_servers.other]\ncommand = "y"\n'];
    writeClaudeConfig(
      `${before}${toTomlText(entry)}\n[mcp_servers.omnimemory.env]\nA = "1"\n${after}`
    );
    expect(removeFromToml(path)).toBe(true);
    expect(readFileSync(path, 'utf-8')).toBe(before + after);
    expect(removeFromToml(path)).toBe(false);
  });

  it('understands the answers of an assistant', () => {
    expect(parseAnswers(['--yes', '--approval', 'show', '--connect', 'codex, gemini'])).toEqual({
      yes: true,
      approval: 'show',
      search: undefined,
      connect: ['codex', 'gemini'],
    });
    expect(parseAnswers(['--connect=none']).connect).toEqual([]);
    expect(() => parseAnswers(['--approval', 'never'])).toThrow('ask or show');
    expect(() => parseAnswers(['--connect', 'chatgpt'])).toThrow('codex');
    expect(() => parseAnswers(['--aproval', 'show'])).toThrow('--aproval');
  });

  it.skipIf(isWindows)('keeps the settings private, and a link to them a link', () => {
    const real = join(temp.dir, 'dotfiles.toml');
    writeFileSync(real, 'key = "secret"\n', { mode: 0o600 });
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(real, path);
    expect(patchTomlConfig(path, entry).status).toBe('added');
    expect(lstatSync(path).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, 'utf-8')).toContain('omnimemory');
    expect(statSync(real).mode & 0o777).toBe(0o600);
  });

  it.skipIf(isWindows)('writes a start file that needs no arguments', async () => {
    const script = join(temp.dir, "it's a folder", 'print.mjs');
    mkdirSync(dirname(script));
    writeFileSync(script, 'console.log(process.argv.slice(2).join())');
    const startFile = join(temp.dir, 'data', 'start.sh');
    writeStartFile(startFile, { command: process.execPath, args: [script, 'start', '$HOME'] });
    const child = spawn(startFile, [], { env: {} });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    await new Promise((resolve) => child.on('close', resolve));
    expect(output).toBe('start,$HOME\n');
  });

  it('starts the server with full paths, because clients have no working folder', () => {
    const { command, args } = getServerEntry();
    expect(command).toMatch(/^(\/|[A-Z]:)/);
    expect(existsSync(command)).toBe(true);
    expect(args[0]).toMatch(/dist[\\/]cli[\\/]index\.js$/);
  });

  it('changes only its own lines in the settings file', () => {
    expect(
      updateSettings('# mine\nAPI_PORT=4000\nREQUIRE_APPROVAL=true\n', {
        REQUIRE_APPROVAL: 'false',
      })
    ).toBe('# mine\nAPI_PORT=4000\nREQUIRE_APPROVAL=false\n');
  });

  async function runCli(dataDir: string, args: string[], input: string, extra = {}) {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', fileURLToPath(new URL('./index.ts', import.meta.url)), ...args],
      {
        env: {
          PATH: pathWithoutClaude,
          HOME: temp.dir,
          USERPROFILE: temp.dir,
          OMNIMEMORY_DATA_DIR: dataDir,
          SEMANTIC_SEARCH: 'false',
          INIT_CWD: temp.dir,
          ...extra,
        },
      }
    );
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.stdin.end(input);
    const code = await new Promise((resolve) => child.on('close', resolve));
    return { code, output };
  }

  it('moves memories to another computer with a password-protected file', async () => {
    const [first, second] = [join(temp.dir, 'first'), join(temp.dir, 'second')];
    const vault = new Vault(new SqliteStore(join(first, 'omnimemory.db')));
    vault.remember({ entity: 'User', relationship: 'drinks', value: 'tea' });
    await vault.close();

    const typo = await runCli(first, ['export', 'my.backup'], 'long password\nother password\n');
    expect(typo).toMatchObject({ code: 1, output: expect.stringContaining('different') });
    const short = await runCli(first, ['export', 'my.backup'], 'short\nshort\n');
    expect(short).toMatchObject({ code: 1, output: expect.stringContaining('at least 8') });
    expect(existsSync(join(temp.dir, 'my.backup'))).toBe(false);

    const password = 'long password\n';
    expect((await runCli(first, ['status'], '')).output).toMatch(/Last backup: +never, make one/);
    const saved = await runCli(first, ['export', 'my.backup'], password + password);
    expect(saved).toMatchObject({ code: 0, output: expect.stringContaining('Saved 1 facts') });
    const again = await runCli(first, ['export', 'my.backup'], password + password);
    expect(again).toMatchObject({ code: 1, output: expect.stringContaining('already exists') });
    expect((await runCli(first, ['status'], '')).output).toMatch(/Last backup: +\d{4}-\d\d-\d\d\n/);

    const wrong = await runCli(second, ['import', 'my.backup'], 'wrong password\n');
    expect(wrong).toMatchObject({ code: 1, output: expect.stringContaining('Wrong password') });
    const restored = await runCli(second, ['import', 'my.backup'], password);
    expect(restored).toMatchObject({ code: 0, output: expect.stringContaining('Added 1 facts') });
  }, 60_000);

  it('shows old copies of the database in the status', async () => {
    const dataDir = join(temp.dir, 'data');
    expect((await runCli(dataDir, ['status'], '')).output).not.toContain('Old copies');
    writeFileSync(join(dataDir, 'omnimemory.db.backup-v5'), 'old facts');
    const { code, output } = await runCli(dataDir, ['status'], '');
    expect(code).toBe(0);
    expect(output).toMatch(/Old copies[^]*backup-v5[^]*facts that you deleted later[^]*dashboard/);
  }, 30_000);

  it('runs with piped answers', async () => {
    const dataDir = join(temp.dir, 'data');
    expect((await runCli(dataDir, ['setup'], 'n\nn\nn\n')).code).toBe(0);
    expect(readFileSync(join(dataDir, '.env'), 'utf-8')).toContain('SEMANTIC_SEARCH=false');
    expect((await runCli(dataDir, ['status'], '')).output).toContain('saved right away');
    expect(readdirSync(temp.dir)).toEqual(['data']);
  }, 30_000);

  it('asks again when an answer is unclear', async () => {
    const dataDir = join(temp.dir, 'data');
    const { code, output } = await runCli(dataDir, ['setup'], 'yes please\ny\nno\n');
    expect(code).toBe(0);
    expect(output.match(/Please answer y or n/g)).toHaveLength(1);
    expect((await runCli(dataDir, ['status'], '')).output).toContain('you are asked first');
  }, 30_000);

  // The entry points to the built program, which CI has at this point.
  describe.skipIf(!existsSync(getServerEntry().args[0]))('with the built program', () => {
    it('adds OmniMemory to the assistants it finds, without questions', async () => {
      const dataDir = join(temp.dir, 'data');
      const codex = join(temp.dir, '.codex', 'config.toml');
      const gemini = join(temp.dir, '.gemini', 'config', 'mcp_config.json');
      mkdirSync(dirname(codex));
      mkdirSync(join(temp.dir, '.gemini'));
      const options = ['--yes', '--search', 'keywords', '--connect', 'codex,gemini'];
      const { code, output } = await runCli(dataDir, ['setup', ...options], '');
      expect(code).toBe(0);
      expect(output).toContain('start them again: ChatGPT and Codex, Gemini and Antigravity');
      const { args } = getServerEntry();
      const expected = { omnimemory: { command: expect.stringContaining('node'), args } };
      expect(JSON.parse(JSON.stringify(parseToml(readFileSync(codex, 'utf-8'))))).toEqual({
        mcp_servers: expected,
      });
      expect(JSON.parse(readFileSync(gemini, 'utf-8'))).toEqual({ mcpServers: expected });

      const checked = await runCli(dataDir, ['check'], '');
      expect(checked.output).toMatch(/OmniMemory [\d.]+ works\. .*11 tools/);
      expect(checked.output).toContain('Connected: ChatGPT and Codex, Gemini and Antigravity');

      expect((await runCli(dataDir, ['disconnect'], '')).output).toBe(
        'Removed from ChatGPT and Codex\nRemoved from Gemini and Antigravity\n'
      );
      expect((await runCli(dataDir, ['check'], '')).output).toContain('Connected: none');
    }, 60_000);

    it('says when an entry of the user may start another copy', async () => {
      const gemini = join(temp.dir, '.gemini', 'config', 'mcp_config.json');
      mkdirSync(dirname(gemini), { recursive: true });
      const entry = { command: 'npx', args: ['tsx', '/old/standalone.ts'] };
      writeFileSync(gemini, JSON.stringify({ mcpServers: { omnimemory: entry } }));
      const setup = ['setup', '--yes', '--search', 'keywords', '--connect', 'gemini'];
      const { output } = await runCli(join(temp.dir, 'data'), setup, '');
      expect(output).toMatch(/Already connected\.\n +But not by this setup/);
      expect(JSON.parse(readFileSync(gemini, 'utf-8')).mcpServers.omnimemory).toEqual(entry);

      writeFileSync(gemini, '');
      await runCli(join(temp.dir, 'data'), setup, '');
      const again = await runCli(join(temp.dir, 'data'), setup, '');
      expect(again.output).toContain('Already connected.');
      expect(again.output).not.toContain('But not by this setup');
    }, 30_000);

    it('does not let an option change what the user chose', async () => {
      const dataDir = join(temp.dir, 'data');
      const setup = (...options: string[]) =>
        runCli(dataDir, ['setup', '--connect', 'none', '--search', 'keywords', ...options], 'n\n');
      const approval = async () =>
        (await runCli(dataDir, ['status'], '')).output.match(/Approval: +(.*)/)?.[1];
      await setup('--yes');
      expect(await approval()).toBe('you are asked first');
      expect((await setup('--yes', '--approval', 'show')).output).toContain('stays as it was');
      expect((await setup('--approval', 'show')).output).toContain('stays as it was');
      expect(await approval()).toBe('you are asked first');
      // Only the user, who answers the question.
      await setup();
      expect(await approval()).toBe('saved right away, with an undo');
    }, 60_000);

    it.skipIf(isWindows)(
      'lets Claude Code change its own settings',
      async () => {
        // Stands in for the real program: writes what it was asked to add.
        const programs = join(temp.dir, 'bin');
        mkdirSync(programs);
        writeFileSync(
          join(programs, 'claude'),
          `#!${process.execPath}
        const { readFileSync, writeFileSync } = require('node:fs');
        const file = process.env.HOME + '/.claude.json';
        const config = JSON.parse(readFileSync(file, 'utf-8'));
        const [, action, , scope, name, , command, ...args] = process.argv.slice(2);
        if (scope !== 'user') process.exit(1);
        if (action === 'add') config.mcpServers[name] = { type: 'stdio', command, args, env: {} };
        else delete config.mcpServers[name];
        writeFileSync(file, JSON.stringify(config));`,
          { mode: 0o755 }
        );
        const file = join(temp.dir, '.claude.json');
        writeFileSync(
          file,
          JSON.stringify({ mcpServers: { omnimemory: ours('/x/dist/cli/index.js') } })
        );
        const path = `${programs}:${process.env.PATH}`;
        const setup = ['setup', '--yes', '--search', 'keywords', '--connect', 'claude-code'];
        const { output } = await runCli(join(temp.dir, 'data'), setup, '', { PATH: path });
        expect(output).toContain('Changed to this version');
        expect(JSON.parse(readFileSync(file, 'utf-8')).mcpServers.omnimemory).toMatchObject(
          getServerEntry()
        );
      },
      30_000
    );
  });
});
