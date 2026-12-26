/**
 * omnimemory check — Start OmniMemory as an assistant does, and tell whether it works.
 *
 * The answer is short and in plain words, because mostly an assistant reads it after installing.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadConfig } from '../../config/config.js';
import { openVault } from '../../core/open-vault.js';
import { GemmaEmbedder } from '../../search/embedder.js';
import { VERSION } from '../../version.js';
import { getClients, getServerEntry, isConnected } from '../clients.js';

/** Start a server with an empty memory, and save and find a fact. Returns the number of tools. */
async function tryServer(): Promise<number> {
  const folder = mkdtempSync(join(tmpdir(), 'omnimemory-check-'));
  const client = new Client({ name: 'omnimemory-check', version: VERSION }, { capabilities: {} });
  try {
    await client.connect(
      new StdioClientTransport({
        ...getServerEntry(),
        env: {
          ...(process.env as Record<string, string>),
          OMNIMEMORY_DATA_DIR: folder,
          API_PORT: '0',
          SEMANTIC_SEARCH: 'false',
          REQUIRE_APPROVAL: 'false',
        },
        stderr: 'ignore',
      })
    );
    const { tools } = await client.listTools();
    await client.callTool({
      name: 'omnimemory_store',
      arguments: { entity: 'Test', relationship: 'is', value: 'working' },
    });
    const found = await client.callTool({
      name: 'omnimemory_query',
      arguments: { semantic: 'working' },
    });
    if (!JSON.stringify(found.content).includes('working')) {
      throw new Error('A saved fact was not found again');
    }
    return tools.length;
  } finally {
    await client.close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
  }
}

export async function runCheck(args: string[] = []): Promise<void> {
  const tools = await tryServer();
  console.log(`OmniMemory ${VERSION} works. It gives assistants ${tools} tools.`);
  // The installer only wants to know the above, before it switches to a new version.
  if (args.includes('--quick')) return;

  const config = loadConfig();
  const vault = openVault(config);
  const mode = vault.getApprovalMode();
  await vault.close();
  const downloaded = new GemmaEmbedder(config.modelDir).isDownloaded();
  const search = !config.semanticSearch
    ? 'by keyword'
    : downloaded
      ? 'by meaning'
      : 'by keyword, until the search model is downloaded. That happens on first use';
  const clients = getClients();
  const names = (list: typeof clients) => list.map(({ name }) => name).join(', ') || 'none';
  const connected = clients.filter(isConnected);
  const missing = clients.filter((client) => client.found && !connected.includes(client));
  console.log(`Search: ${search}`);
  console.log(
    `Approval: ${mode === 'ask' ? 'you are asked before something is saved' : 'saved right away, with an undo'}`
  );
  console.log(`Connected: ${names(connected)}`);
  if (missing.length > 0) console.log(`Installed, but not connected: ${names(missing)}`);
  console.log(`Memories: ${config.dataDir}`);
  console.log(
    `Dashboard: http://localhost:${config.apiPort}/dashboard (while an assistant is running)`
  );
}
