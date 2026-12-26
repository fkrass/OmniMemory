#!/usr/bin/env node

/**
 * The program in the npm package. It installs OmniMemory into the data folder and starts it there.
 *
 *   npx -y omnimemory-mcp install     Install or update, and connect the assistants
 *   npx -y omnimemory-mcp uninstall   Remove the program. The memories stay
 *   npx -y omnimemory-mcp <command>   Any other command of OmniMemory, such as status or export
 *
 * Without this step, "npx" alone would not work: new versions of npm do not run the script that
 * SQLite needs, and the folder that npx uses can disappear at any time.
 *
 * Each version gets a folder of its own, and is tried before it is used. So an update that fails
 * changes nothing, and works while an assistant still uses the old version:
 *
 *   ~/.omnimemory/app/start.mjs       What assistants start
 *   ~/.omnimemory/app/current.json    Which version that is
 *   ~/.omnimemory/app/versions/…
 *
 * This file runs before anything is installed, so it can only use what is part of Node.js.
 */

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseAnswers, SETUP_HELP } from '../cli/setup-options.js';
import { getDataDir } from '../config/config.js';
import { VERSION } from '../version.js';

const NEEDED_NODE = [20, 12];
/** How many versions to keep. Assistants that run already use the one before until a restart. */
const KEEP_VERSIONS = 2;

/** The folder with "dist", "package.json" and the list of exact package versions. */
const SOURCE = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const APP = join(getDataDir(), 'app');
const VERSIONS = join(APP, 'versions');
const CURRENT = join(APP, 'current.json');
const START_FILE = join(APP, 'start.mjs');

const START_CODE = `// Written by the OmniMemory installer. Assistants start this file.
import { readFileSync } from 'node:fs';

const { folder } = JSON.parse(readFileSync(new URL('./current.json', import.meta.url), 'utf-8'));
await import(new URL('./versions/' + folder + '/dist/cli/index.js', import.meta.url).href);
`;

/** stdout belongs to the MCP protocol when an assistant started us. */
const say = (text: string) => console.error(text);

class InstallError extends Error {}

function checkNode(): void {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major > NEEDED_NODE[0] || (major === NEEDED_NODE[0] && minor >= NEEDED_NODE[1])) return;
  throw new InstallError(
    `OmniMemory needs Node.js ${NEEDED_NODE.join('.')} or newer, better 22, and this is ${process.version}. Install it from https://nodejs.org`
  );
}

/** Run npm, the same one that started us if possible. */
function runNpm(args: string[], cwd: string): { ok: boolean; output: string } {
  const given = process.env.npm_execpath ?? '';
  const npmCli = join(dirname(given), 'npm-cli.js');
  const useGiven = /^np[mx]-cli\.js$/.test(basename(given)) && existsSync(npmCli);
  const isWindows = process.platform === 'win32';
  const { status, stdout, stderr, error } = spawnSync(
    useGiven ? process.execPath : 'npm',
    useGiven ? [npmCli, ...args] : args,
    {
      cwd,
      // On Windows, npm is a script, which only a shell can start. The arguments are our own.
      shell: isWindows && !useGiven,
      encoding: 'utf-8',
      maxBuffer: 64 * 1024 * 1024,
      env: {
        ...process.env,
        // Files for graphics cards, which OmniMemory does not use.
        ONNXRUNTIME_NODE_INSTALL: 'skip',
      },
    }
  );
  return { ok: status === 0, output: [stdout, stderr, error?.message].filter(Boolean).join('\n') };
}

/** Download this version into a new folder and try it. Returns the name of the folder. */
function addVersion(): string {
  const folder = `${VERSION}-${randomBytes(3).toString('hex')}`;
  const target = join(VERSIONS, folder);
  mkdirSync(target, { recursive: true, mode: 0o700 });
  try {
    say(`Installing OmniMemory ${VERSION}. This takes about a minute.`);
    cpSync(join(SOURCE, 'dist'), join(target, 'dist'), { recursive: true });
    cpSync(join(SOURCE, 'package.json'), join(target, 'package.json'));
    // npm leaves files with this name out of packages, so it has another one there.
    cpSync(join(SOURCE, 'lock.json'), join(target, 'package-lock.json'));
    const install = runNpm(['ci', '--omit=dev', '--no-audit', '--no-fund'], target);
    if (!install.ok) {
      throw new InstallError(
        `npm could not download what OmniMemory needs:\n${install.output.trim().split('\n').slice(-15).join('\n')}`
      );
    }
    const check = spawnSync(
      process.execPath,
      [join(target, 'dist', 'cli', 'index.js'), 'check', '--quick'],
      { encoding: 'utf-8', timeout: 60_000 }
    );
    if (check.status !== 0) {
      throw new InstallError(
        `The new version does not start, so nothing was changed:\n${(check.stderr ?? '').trim()}`
      );
    }
    return folder;
  } catch (err) {
    rmSync(target, { recursive: true, force: true, maxRetries: 5 });
    throw err;
  }
}

function currentFolder(): string | null {
  try {
    const { folder } = JSON.parse(readFileSync(CURRENT, 'utf-8')) as { folder: string };
    return existsSync(join(VERSIONS, folder, 'dist')) ? folder : null;
  } catch {
    return null;
  }
}

function useVersion(folder: string): void {
  writeFileSync(START_FILE, START_CODE);
  const partial = `${CURRENT}.partial-${process.pid}`;
  writeFileSync(partial, JSON.stringify({ folder }));
  renameSync(partial, CURRENT);
}

function removeOldVersions(): void {
  const current = currentFolder();
  const others = readdirSync(VERSIONS)
    .filter((folder) => folder !== current)
    .map((folder) => ({ folder, time: statSync(join(VERSIONS, folder)).mtimeMs }))
    .sort((a, b) => b.time - a.time);
  for (const { folder } of others.slice(KEEP_VERSIONS - 1)) {
    try {
      rmSync(join(VERSIONS, folder), { recursive: true, force: true });
    } catch {
      // Windows does not delete files in use. The next update tries again.
    }
  }
}

/** Run a command of the installed version. */
function runInstalled(args: string[]): void {
  const { status } = spawnSync(process.execPath, [START_FILE, ...args], { stdio: 'inherit' });
  if (status !== 0) throw new InstallError(`"${args[0]}" did not work`);
}

function install(args: string[]): void {
  // Before the download, because a mistake here should not take a minute to show.
  parseAnswers(args);
  const before = currentFolder();
  useVersion(addVersion());
  removeOldVersions();
  if (before) say(`Updated from ${before.replace(/-[^-]*$/, '')} to ${VERSION}.`);
  // A person at a terminal is asked. An assistant gives the answers as options.
  const interactive = args.length === 0 && process.stdin.isTTY;
  runInstalled(['setup', ...(interactive ? [] : ['--yes']), ...args]);
  runInstalled(['check']);
}

function uninstall(): void {
  if (currentFolder()) runInstalled(['disconnect']);
  try {
    rmSync(APP, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    throw new InstallError(`Some files are still in use. Quit all assistants and delete ${APP}`);
  }
  say(`OmniMemory is removed. Restart your assistants.`);
  say(`Your memories are still in ${getDataDir()}. Delete that folder if you do not need them.`);
}

const HELP = `OmniMemory ${VERSION} — one memory for all your AI assistants, on your computer

  npx -y omnimemory-mcp install [options]   Install or update, and connect the assistants
  npx -y omnimemory-mcp uninstall           Remove the program. Your memories stay
  npx -y omnimemory-mcp check               Try whether it works
  npx -y omnimemory-mcp status              Show settings and number of memories
  npx -y omnimemory-mcp export [file]       Save all memories in a password-protected file
  npx -y omnimemory-mcp import <file>       Add the memories from such a file

Options for install:
${SETUP_HELP}`;

async function main(): Promise<void> {
  checkNode();
  const args = process.argv.slice(2);
  const command = args[0] ?? (process.stdin.isTTY ? 'install' : 'start');
  switch (command) {
    case 'install':
    case 'update':
      return install(args.slice(1));
    case 'uninstall':
      return uninstall();
    case 'help':
    case '--help':
    case '-h':
      return say(HELP);
    case 'start':
      // For settings that only say "npx -y omnimemory-mcp".
      if (!currentFolder()) useVersion(addVersion());
      break;
  }
  if (!currentFolder()) {
    throw new InstallError('OmniMemory is not installed yet. Run: npx -y omnimemory-mcp install');
  }
  process.argv[2] ??= command;
  await import(pathToFileURL(START_FILE).href);
}

main().catch((err: Error) => {
  say(`❌ ${err.message}`);
  process.exit(1);
});
