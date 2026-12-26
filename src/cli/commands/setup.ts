/**
 * omnimemory setup — Saves the settings, downloads the search model and connects assistants.
 *
 * It asks in the terminal, or takes the answers as options, so that an assistant can run it.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { openVault } from '../../core/open-vault.js';
import { loadConfig, type Config } from '../../config/config.js';
import { GemmaEmbedder } from '../../search/embedder.js';
import {
  getClients,
  getServerEntry,
  isConnected,
  writeStartFile,
  type Client,
  type PatchResult,
  type ServerEntry,
} from '../clients.js';
import { createPrompt, type Ask } from '../prompt.js';
import { parseAnswers, type Answers } from '../setup-options.js';

/** Change or add settings in an .env file and keep everything else in it. */
export function updateSettings(content: string, changes: Record<string, string>): string {
  const lines = content ? content.replace(/\n$/, '').split('\n') : ['# OmniMemory settings'];
  for (const [name, value] of Object.entries(changes)) {
    const index = lines.findIndex((line) => line.startsWith(`${name}=`));
    if (index === -1) lines.push(`${name}=${value}`);
    else lines[index] = `${name}=${value}`;
  }
  return lines.join('\n') + '\n';
}

/** Asks again when the answer is unclear, so that a typo does not choose anything. */
async function askYesNo(ask: Ask, question: string, fallback: boolean): Promise<boolean> {
  for (;;) {
    const answer = await ask(question);
    if (!answer) return fallback;
    if (/^y(es)?$/i.test(answer)) return true;
    if (/^no?$/i.test(answer)) return false;
    console.log('  Please answer y or n.');
  }
}

export async function runSetup(args: string[] = []): Promise<void> {
  const answers = parseAnswers(args);
  const config = loadConfig();
  const { ask, close } = createPrompt();
  try {
    console.log('\n  OmniMemory Setup');
    console.log('  ' + '─'.repeat(38));
    console.log(`  Your memories are stored on this computer, in ${config.dataDir}\n`);

    await chooseApproval(answers, config, ask);
    const semanticSearch = await chooseSearch(answers, config, ask);
    if (semanticSearch) await downloadModel(config.modelDir);
    const connected = await connectClients(answers, ask, config.dataDir);

    console.log('\n  Done.');
    if (connected.length > 0) {
      console.log(`  Quit these completely and start them again: ${connected.join(', ')}`);
    }
    console.log(`  See and approve memories, while an assistant is running:`);
    console.log(`    http://localhost:${config.apiPort}/dashboard`);
    console.log('  Assistants use OmniMemory by themselves. If yours forgets, see:');
    console.log('    https://github.com/fkrass/OmniMemory/tree/main/docs/instructions\n');
  } finally {
    close();
  }
}

function readSettings({ settingsPath }: Config): string {
  return existsSync(settingsPath) ? readFileSync(settingsPath, 'utf-8') : '';
}

async function chooseApproval(answers: Answers, config: Config, ask: Ask): Promise<void> {
  const vault = openVault(config);
  try {
    const current = vault.getApprovalMode();
    // Before the choice was in the database, it was in the settings file.
    const chosen =
      vault.hasApprovalMode() || Boolean(parseEnv(readSettings(config)).REQUIRE_APPROVAL);
    if (chosen && (answers.yes || answers.approval)) {
      // Options come from an assistant. They must not switch off what the user once chose.
      if (answers.approval && answers.approval !== current) {
        console.log(
          '  Approval: stays as it was chosen before. You can change it in the dashboard.'
        );
      }
      return;
    }
    if (answers.approval) return vault.setApprovalMode(answers.approval);
    // The default is a choice too, so that a later run with other options does not change it.
    if (answers.yes) return vault.setApprovalMode(current);
    const question = '  Do you want to approve memories before they are saved? [Y/n]: ';
    vault.setApprovalMode((await askYesNo(ask, question, true)) ? 'ask' : 'show');
  } finally {
    await vault.close();
  }
}

/** Returns whether to search by meaning. */
async function chooseSearch(answers: Answers, config: Config, ask: Ask): Promise<boolean> {
  const { settingsPath, dataDir } = config;

  let byMeaning: boolean;
  if (answers.search) byMeaning = answers.search === 'meaning';
  else if (answers.yes) byMeaning = config.semanticSearch;
  else {
    const question = '  Search by meaning? Needs a one-time download of about 206 MB. [Y/n]: ';
    byMeaning = await askYesNo(ask, question, true);
  }

  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  writeFileSync(
    settingsPath,
    updateSettings(readSettings(config), {
      SEMANTIC_SEARCH: String(byMeaning),
    })
  );
  console.log(`  Saved ${settingsPath}`);
  return byMeaning;
}

async function downloadModel(modelDir: string): Promise<void> {
  const embedder = new GemmaEmbedder(modelDir);
  if (embedder.isDownloaded()) {
    console.log('  Search model: already downloaded.');
    return;
  }
  let shown = -1;
  try {
    await embedder.load((percent) => {
      const step = Math.floor(percent / 10) * 10;
      if (step === shown) return;
      shown = step;
      console.log(`  Downloading search model: ${step}%`);
    });
    console.log('  Search model: ready.');
  } catch (err) {
    console.log(`  Download failed: ${(err as Error).message}`);
    console.log('  OmniMemory will try again when it is used. Until then it searches by keyword.');
  } finally {
    await embedder.close();
  }
}

/** Returns the names of those that have to be restarted. */
async function connectClients(answers: Answers, ask: Ask, dataDir: string): Promise<string[]> {
  const entry = getServerEntry();
  if (!existsSync(entry.args[0])) {
    console.log('\n  To connect assistants, run "npm run build" and then this setup again.');
    return [];
  }
  const connected: string[] = [];
  for (const client of getClients()) {
    const { id, name, path, found } = client;
    if (answers.connect ? !answers.connect.includes(id) : answers.yes && !found) continue;
    console.log(`\n  ${name}: ${path}`);
    if (!answers.connect && !answers.yes) {
      const choice = found ? '[Y/n]' : 'It does not seem to be installed. [y/N]';
      if (!(await askYesNo(ask, `  Add OmniMemory to ${name}? ${choice}: `, found))) continue;
    }
    if (addTo(client, entry)) connected.push(name);
    if (id === 'gemini' && process.platform === 'darwin') {
      const startFile = join(dataDir, 'start-omnimemory.sh');
      writeStartFile(startFile, entry);
      console.log('  If the Gemini app does not show OmniMemory after a restart, add a local MCP');
      console.log(`  server in its connector settings, with this command: ${startFile}`);
    }
  }
  return connected;
}

function addTo({ path, patch, text }: Client, entry: ServerEntry): boolean {
  let result: PatchResult;
  try {
    result = patch(path, entry);
  } catch (err) {
    // For example a file that the user made read-only. The other assistants can still be added.
    result = { status: 'unreadable', reason: (err as Error).message };
  }
  switch (result.status) {
    case 'already-configured':
      console.log('  Already connected.');
      if (result.byUser) {
        console.log(
          '  But not by this setup, so it may start another copy of OmniMemory. To use this'
        );
        console.log('  one, delete the "omnimemory" entry in that file and run the setup again.');
      }
      return true;
    case 'added':
    case 'updated':
      if (result.backupPath) {
        console.log(`  Backup of the previous settings: ${result.backupPath}`);
      }
      console.log(result.status === 'added' ? '  Added.' : '  Changed to this version.');
      return true;
    case 'unreadable':
      console.log(`  That was not changed (${result.reason}).`);
      console.log('  Fix it, or add this yourself:');
      console.log(text(entry).replace(/^/gm, '    '));
      return false;
  }
}

/** omnimemory disconnect — Remove OmniMemory from the settings of all assistants. */
export function runDisconnect(): void {
  for (const client of getClients()) {
    if (!isConnected(client)) continue;
    const removed = client.remove(client.path);
    console.log(
      removed
        ? `Removed from ${client.name}`
        : `Could not remove it from ${client.name}. Delete the "omnimemory" entry in ${client.path}`
    );
  }
}
