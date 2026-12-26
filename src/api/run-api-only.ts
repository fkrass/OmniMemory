/**
 * Approval page, dashboard and REST API without the MCP server.
 * Uses the same database, so it can run next to the copies started by Claude.
 */

import { loadConfig } from '../config/config.js';
import { openVault } from '../core/open-vault.js';
import { startApprovalApi } from './server.js';

const config = loadConfig();
const vault = openVault(config);
const api = startApprovalApi(vault, config.apiPort);

const shutdown = () => {
  // Every change is already saved, so do not wait for a running download.
  setTimeout(() => process.exit(0), 2000).unref();
  api.close();
  void vault.close().then(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

vault.indexInBackground();
