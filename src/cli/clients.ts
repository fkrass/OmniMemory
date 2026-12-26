/**
 * Add the OmniMemory MCP server to the settings of the programs that can start it, change it when
 * OmniMemory moved, and remove it.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, delimiter, dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parse as parseToml } from 'smol-toml';
import type { ClientId } from './setup-options.js';

const PROJECT_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

export function getClaudeDesktopConfigPath(): string {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return join(process.env.APPDATA, 'Claude', 'claude_desktop_config.json');
  }
  if (process.platform === 'linux') {
    return join(homedir(), '.config', 'Claude', 'claude_desktop_config.json');
  }
  return join(homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
}

/** Codex and the ChatGPT desktop app share this file. */
export function getCodexConfigPath(): string {
  return join(process.env.CODEX_HOME?.trim() || join(homedir(), '.codex'), 'config.toml');
}

/** Used by Antigravity (app, editor and command line), and by the Gemini app for macOS. */
export function getGeminiConfigPath(): string {
  return join(homedir(), '.gemini', 'config', 'mcp_config.json');
}

/**
 * Path of the Node.js running this program. Prefers the entry on PATH, because the real path
 * can contain a version number (as with Homebrew) and disappear with the next update.
 */
function findNode(): string {
  const running = realpathSync(process.execPath);
  for (const folder of (process.env.PATH ?? '').split(delimiter)) {
    const candidate = join(folder, process.platform === 'win32' ? 'node.exe' : 'node');
    if (existsSync(candidate) && realpathSync(candidate) === running) return candidate;
  }
  return process.execPath;
}

export interface ServerEntry {
  command: string;
  args: string[];
}

/**
 * The file that starts this copy of OmniMemory. The installer puts each version into a folder of its
 * own and one start file above them, so that the settings of clients stay right after an update.
 */
export function getStartFile(): string {
  const versions = dirname(PROJECT_ROOT);
  const startFile = join(dirname(versions), 'start.mjs');
  if (basename(versions) === 'versions' && existsSync(startFile)) return startFile;
  return join(PROJECT_ROOT, 'dist', 'cli', 'index.js');
}

/** How a client should start OmniMemory. */
export function getServerEntry(): ServerEntry {
  return { command: findNode(), args: [getStartFile(), 'start'] };
}

/** An entry that this program wrote, and may change. Not one that the user wrote. */
function isOurs(entry: unknown): boolean {
  if (!isObject(entry) || !Array.isArray(entry.args)) return false;
  const [file, command, ...others] = entry.args as unknown[];
  return (
    command === 'start' &&
    others.length === 0 &&
    /[\\/](?:dist[\\/]cli[\\/]index\.js|start\.mjs)$/.test(String(file))
  );
}

function isSame(found: unknown, entry: ServerEntry): boolean {
  return (
    isObject(found) &&
    found.command === entry.command &&
    isDeepStrictEqual(toPlain(found.args), entry.args)
  );
}

export type PatchResult =
  | { status: 'added' | 'updated'; backupPath?: string }
  /** The same entry is there, or one that the user wrote. That may start another copy. */
  | { status: 'already-configured'; byUser?: boolean }
  /** The file exists but is not what we expect, so it was not touched. */
  | { status: 'unreadable'; reason: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Replace a settings file in one step, so an interruption cannot leave half a file behind.
 * Returns the path of the backup, if there was a file before.
 */
function replaceFile(path: string, content: string): string | undefined {
  // The file can be a link into a folder with all of the user's settings. Keep that link.
  const target = existsSync(path) ? realpathSync(path) : undefined;
  mkdirSync(dirname(path), { recursive: true });
  const backupPath = target && `${path}.backup-${Date.now()}`;
  if (backupPath) copyFileSync(path, backupPath);
  const partial = `${target ?? path}.partial-${process.pid}`;
  // Settings can hold keys for other servers, so nobody else may read more than before.
  writeFileSync(partial, content, { encoding: 'utf-8', mode: 0o600 });
  if (target) chmodSync(partial, statSync(target).mode);
  renameSync(partial, target ?? path);
  return backupPath;
}

/**
 * For clients that keep their servers under "mcpServers" in a JSON file.
 * With `mayBeEmpty`, an empty file is normal for the client and not a sign of damage.
 */
export function patchJsonConfig(
  path: string,
  entry = getServerEntry(),
  { mayBeEmpty = false } = {}
): PatchResult {
  let config: Record<string, unknown> = {};
  if (existsSync(path)) {
    try {
      const content = readFileSync(path, 'utf-8');
      const parsed: unknown = JSON.parse(mayBeEmpty && !content.trim() ? '{}' : content);
      if (!isObject(parsed)) return { status: 'unreadable', reason: 'it is not a JSON object' };
      config = parsed;
    } catch (err) {
      return { status: 'unreadable', reason: (err as Error).message };
    }
  }

  const servers = config.mcpServers ?? {};
  if (!isObject(servers)) return { status: 'unreadable', reason: '"mcpServers" is not an object' };
  const old = servers.omnimemory;
  if (old && isSame(old, entry)) return { status: 'already-configured' };
  if (old && !isOurs(old)) return { status: 'already-configured', byUser: true };

  config.mcpServers = { ...servers, omnimemory: isObject(old) ? { ...old, ...entry } : entry };
  const backupPath = replaceFile(path, JSON.stringify(config, null, 2) + '\n');
  return { status: old ? 'updated' : 'added', backupPath };
}

/** Returns false if there is nothing to remove, or the file cannot be read. */
export function removeFromJson(path: string): boolean {
  if (!existsSync(path)) return false;
  let config: unknown;
  try {
    config = JSON.parse(readFileSync(path, 'utf-8'));
  } catch {
    return false;
  }
  if (!isObject(config) || !isObject(config.mcpServers) || !config.mcpServers.omnimemory) {
    return false;
  }
  delete config.mcpServers.omnimemory;
  replaceFile(path, JSON.stringify(config, null, 2) + '\n');
  return true;
}

/** The entry as text for a JSON or a TOML file, also for users who add it themselves. */
export function toJsonText(entry: ServerEntry): string {
  return JSON.stringify({ mcpServers: { omnimemory: entry } }, null, 2);
}

export function toTomlText({ command, args }: ServerEntry): string {
  // A JSON string is also a valid TOML string.
  const list = args.map((arg) => JSON.stringify(arg)).join(', ');
  return `[mcp_servers.omnimemory]\ncommand = ${JSON.stringify(command)}\nargs = [${list}]`;
}

/**
 * For Codex and ChatGPT. The entry is added at the end, so the user's comments and order stay.
 * The result is read again before it is saved, because a mistake would stop their program.
 */
export function patchTomlConfig(path: string, entry = getServerEntry()): PatchResult {
  const before = existsSync(path) ? readFileSync(path, 'utf-8') : '';
  let after: string;
  let old: unknown;
  try {
    const config: Record<string, unknown> = parseToml(before);
    const servers = config.mcp_servers ?? {};
    if (!isObject(servers)) return { status: 'unreadable', reason: 'mcp_servers is not a table' };
    old = servers.omnimemory;
    if (old && isSame(old, entry)) return { status: 'already-configured' };
    if (old && !isOurs(old)) return { status: 'already-configured', byUser: true };

    after = old
      ? replaceTomlEntry(before, entry)
      : `${before.trimEnd()}${before.trim() ? '\n\n' : ''}${toTomlText(entry)}\n`;
    const changed = isObject(old) ? { ...old, ...entry } : { ...entry };
    const expected = { ...config, mcp_servers: { ...servers, omnimemory: changed } };
    if (!isDeepStrictEqual(toPlain(parseToml(after)), toPlain(expected))) {
      return { status: 'unreadable', reason: 'the entry could not be changed safely' };
    }
  } catch (err) {
    return { status: 'unreadable', reason: (err as Error).message.split('\n')[0] };
  }
  return { status: old ? 'updated' : 'added', backupPath: replaceFile(path, after) };
}

/** Our table, up to the next one. Its own sub-tables count as the next one. */
const TOML_TABLE = /^\[mcp_servers\.omnimemory\][^\n]*\n(?:(?!\s*\[)[^\n]*(?:\n|$))*/m;

function replaceTomlEntry(content: string, entry: ServerEntry): string {
  const [, command, args] = toTomlText(entry).split('\n');
  return content.replace(TOML_TABLE, (table) =>
    table.replace(/^command\s*=.*$/m, () => command).replace(/^args\s*=\s*\[[^\]]*\]/m, () => args)
  );
}

/** Returns false if there is nothing to remove, or it cannot be done safely. */
export function removeFromToml(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    const before = readFileSync(path, 'utf-8');
    const config: Record<string, unknown> = parseToml(before);
    if (!isObject(config.mcp_servers) || !config.mcp_servers.omnimemory) return false;
    const servers = { ...config.mcp_servers };
    delete servers.omnimemory;
    // With the tables below it, such as [mcp_servers.omnimemory.env].
    const table =
      /^\[mcp_servers\.omnimemory(?:\.[^\]\n]*)?\][^\n]*(?:\n|$)(?:(?!\s*\[)[^\n]*(?:\n|$))*/gm;
    const after = before.replace(table, '').replace(/\n+$/, '\n');
    const result = toPlain(parseToml(after)) as Record<string, unknown>;
    const expected = { ...config, mcp_servers: servers };
    if (!isDeepStrictEqual({ mcp_servers: {}, ...result }, toPlain(expected))) return false;
    replaceFile(path, after);
    return true;
  } catch {
    return false;
  }
}

/** The parser's objects have no prototype, which counts as a difference. */
function toPlain(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_key, v) => (typeof v === 'bigint' ? `${v}n` : v)));
}

/**
 * The Gemini app for macOS asks for one command and may not accept arguments, so give it a file
 * to start. Apps do not know the user's PATH, so everything in it is a full path.
 */
export function writeStartFile(path: string, { command, args }: ServerEntry): void {
  const words = [command, ...args].map((word) => `'${word.replace(/'/g, `'\\''`)}'`);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `#!/bin/sh\nexec ${words.join(' ')}\n`, 'utf-8');
  chmodSync(path, 0o700);
}

// ── Claude Code ────────────────────────────────────────────────────────────

/** Its settings, which it changes all the time while it runs. So it has to change them itself. */
function getClaudeCodeConfigPath(): string {
  return join(process.env.CLAUDE_CONFIG_DIR?.trim() || homedir(), '.claude.json');
}

function runClaude(...args: string[]): boolean {
  // On Windows, "claude" can be a script, which only a shell can start. The paths are our own.
  const isWindows = process.platform === 'win32';
  const quoted = isWindows ? args.map((arg) => (/[\s&()^]/.test(arg) ? `"${arg}"` : arg)) : args;
  const { status } = spawnSync('claude', quoted, {
    shell: isWindows,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
  });
  return status === 0;
}

function claudeCodeEntry(): unknown {
  try {
    const config: unknown = JSON.parse(readFileSync(getClaudeCodeConfigPath(), 'utf-8'));
    return isObject(config) && isObject(config.mcpServers) ? config.mcpServers.omnimemory : null;
  } catch {
    return null;
  }
}

function patchClaudeCode(_path: string, entry: ServerEntry): PatchResult {
  const old = claudeCodeEntry();
  if (old && isSame(old, entry)) return { status: 'already-configured' };
  if (old && !isOurs(old)) return { status: 'already-configured', byUser: true };
  if (old) runClaude('mcp', 'remove', '-s', 'user', 'omnimemory');
  runClaude('mcp', 'add', '-s', 'user', 'omnimemory', '--', entry.command, ...entry.args);
  if (!isSame(claudeCodeEntry(), entry)) {
    return { status: 'unreadable', reason: 'the "claude" program did not add it' };
  }
  return { status: old ? 'updated' : 'added' };
}

function isOnPath(program: string): boolean {
  const names = process.platform === 'win32' ? ['.exe', '.cmd', '.ps1'] : [''];
  return (process.env.PATH ?? '')
    .split(delimiter)
    .some((folder) => folder && names.some((end) => existsSync(join(folder, program + end))));
}

// ── All of them ────────────────────────────────────────────────────────────

export interface Client {
  id: ClientId;
  name: string;
  path: string;
  /** Whether it seems to be installed. */
  found: boolean;
  patch: (path: string, entry: ServerEntry) => PatchResult;
  remove: (path: string) => boolean;
  /** What to add by hand when the settings cannot be changed. */
  text: (entry: ServerEntry) => string;
}

export function getClients(): Client[] {
  const claude = getClaudeDesktopConfigPath();
  const codex = getCodexConfigPath();
  const gemini = getGeminiConfigPath();
  return [
    {
      id: 'claude-desktop',
      name: 'Claude Desktop',
      path: claude,
      found: existsSync(dirname(claude)),
      patch: patchJsonConfig,
      remove: removeFromJson,
      text: toJsonText,
    },
    {
      id: 'claude-code',
      name: 'Claude Code',
      path: getClaudeCodeConfigPath(),
      found: isOnPath('claude'),
      patch: patchClaudeCode,
      remove: () =>
        Boolean(claudeCodeEntry()) && runClaude('mcp', 'remove', '-s', 'user', 'omnimemory'),
      text: ({ command, args }) =>
        `claude mcp add -s user omnimemory -- "${command}" "${args[0]}" start`,
    },
    {
      id: 'codex',
      name: 'ChatGPT and Codex',
      path: codex,
      found: existsSync(dirname(codex)),
      patch: patchTomlConfig,
      remove: removeFromToml,
      text: toTomlText,
    },
    {
      id: 'gemini',
      name: 'Gemini and Antigravity',
      path: gemini,
      found: existsSync(dirname(dirname(gemini))),
      patch: (path, entry) => patchJsonConfig(path, entry, { mayBeEmpty: true }),
      remove: removeFromJson,
      text: toJsonText,
    },
  ];
}

/** Whether a client has an entry for OmniMemory, also one that the user wrote. */
export function isConnected({ id, path }: Client): boolean {
  if (id === 'claude-code') return Boolean(claudeCodeEntry());
  try {
    const content = readFileSync(path, 'utf-8');
    const config: unknown = id === 'codex' ? parseToml(content) : JSON.parse(content);
    const servers = isObject(config) ? (config.mcpServers ?? config.mcp_servers) : null;
    return isObject(servers) && Boolean(servers.omnimemory);
  } catch {
    return false;
  }
}
