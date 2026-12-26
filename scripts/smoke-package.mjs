/**
 * Installs the package as a user does, in a temporary home folder: install, use, a broken update,
 * update, uninstall. Run "npm run build" and "npm run build:package" before.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { parse as parseToml } from 'smol-toml';

const isWindows = process.platform === 'win32';
const temp = mkdtempSync(join(tmpdir(), 'omnimemory package '));
const home = join(temp, 'home');
const work = join(temp, 'work');
const codex = join(home, '.codex', 'config.toml');
const app = join(home, '.omnimemory', 'app');
for (const folder of [join(home, '.codex'), work]) mkdirSync(folder, { recursive: true });
writeFileSync(codex, '# mine\nmodel = "x"\n');
cpSync(resolve('build/omnimemory-mcp.tgz'), join(work, 'omnimemory-mcp.tgz'));

const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  APPDATA: join(home, 'AppData'),
  CODEX_HOME: '',
  API_PORT: '0',
};
delete env.OMNIMEMORY_DATA_DIR;

function npx(file, ...args) {
  const { status, stdout, stderr } = spawnSync('npx', ['-y', `./${file}`, ...args], {
    cwd: work,
    env,
    shell: isWindows,
    encoding: 'utf-8',
  });
  return { status, output: `${stdout}\n${stderr}` };
}

const versions = () => readdirSync(join(app, 'versions'));

async function askServer(command, args, options = {}) {
  const client = new Client({ name: 'package-test', version: '1' }, { capabilities: {} });
  await client.connect(
    new StdioClientTransport({ command, args, env, stderr: 'ignore', ...options })
  );
  const { tools } = await client.listTools();
  await client.close();
  return tools.length;
}

try {
  let result = npx('omnimemory-mcp.tgz', 'install', '--search', 'keywords', '--connect', 'codex');
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /start them again: ChatGPT and Codex/);
  assert.match(result.output, /OmniMemory [\d.]+ works/);
  assert.match(result.output, /Connected: ChatGPT and Codex/);
  console.log('ok  installed');

  const config = parseToml(readFileSync(codex, 'utf-8'));
  assert.equal(config.model, 'x');
  const { command, args } = config.mcp_servers.omnimemory;
  assert.ok((await askServer(command, args)) > 5);
  console.log('ok  starts as an assistant starts it');

  const [first] = versions();
  const broken = join(temp, 'broken');
  cpSync('build/package', broken, { recursive: true });
  writeFileSync(join(broken, 'app', 'dist', 'cli', 'index.js'), 'throw new Error("broken");');
  execFileSync('npm', ['pack', '--silent'], { cwd: broken, shell: isWindows });
  const brokenFile = 'broken.tgz';
  const packed = readdirSync(broken).find((name) => name.endsWith('.tgz'));
  cpSync(join(broken, packed), join(work, brokenFile));
  result = npx(brokenFile, 'install');
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /nothing was changed/);
  assert.deepEqual(versions(), [first]);
  assert.ok((await askServer(command, args)) > 5);
  console.log('ok  a broken update changes nothing');

  result = npx('omnimemory-mcp.tgz', 'install', '--approval', 'show', '--connect', 'none');
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /stays as it was chosen before/);
  assert.equal(versions().length, 2);
  assert.ok((await askServer(command, args)) > 5);
  console.log('ok  updated');

  result = npx('omnimemory-mcp.tgz', 'uninstall');
  assert.equal(result.status, 0, result.output);
  assert.equal(readFileSync(codex, 'utf-8').trim(), '# mine\nmodel = "x"');
  assert.ok(!existsSync(app));
  assert.ok(existsSync(join(home, '.omnimemory', 'omnimemory.db')));
  console.log('ok  uninstalled, and the memories are still there');

  // Settings that only name the package. The first start installs it.
  // On Windows, clients start "npx" through a shell of their own, each in a different way.
  if (!isWindows) {
    assert.ok((await askServer('npx', ['-y', './omnimemory-mcp.tgz'], { cwd: work })) > 5);
    console.log('ok  starts without installing it before');
  }
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 10 });
}
