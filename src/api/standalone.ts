/**
 * OmniMemory for MCP clients: the MCP server on stdio, plus the approval page and REST API.
 * Claude starts this program, once for chat and once for Code.
 */

import { loadConfig } from '../config/config.js';
import { openVault } from '../core/open-vault.js';
import { OmniMemoryMCPServer } from '../mcp/server.js';
import { startApprovalApi } from './server.js';

// stdout carries the MCP protocol, so nothing else may be written to it.
console.log = console.error;

async function main() {
  console.error('🧠 OmniMemory starting...');
  const config = loadConfig();
  const vault = openVault(config);
  const { totalMemories, pendingProposals } = vault.getStats();
  console.error(
    `💾 ${config.dbPath}: ${totalMemories} facts, ${pendingProposals} waiting for approval`
  );

  const api = startApprovalApi(vault, config.apiPort);
  const mcpServer = new OmniMemoryMCPServer(vault, {
    approvalUrl: api.approvalUrl,
  });

  let shuttingDown = false;
  const shutdown = async (reason: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.error(`⏹️  ${reason}, shutting down.`);
    // Every change is already saved, so it is safe to give up on a slow cleanup.
    setTimeout(() => process.exit(0), 2000).unref();
    api.close();
    await vault.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('Interrupted'));
  process.on('SIGTERM', () => void shutdown('Terminated'));
  // The client closes our input when it quits. Without this, the process would stay behind
  // and keep the port.
  process.stdin.on('end', () => void shutdown('Client disconnected'));
  process.stdin.on('close', () => void shutdown('Client disconnected'));

  await mcpServer.start();
  vault.indexInBackground();
}

process.on('uncaughtException', (err) => {
  console.error('❌ Uncaught exception:', err);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('❌ Unhandled rejection:', reason);
});

main().catch((err) => {
  console.error('❌ Startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
