/**
 * Open the vault described by the configuration.
 */

import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Config } from '../config/config.js';
import { copyLegacyDatabase } from '../persistence/copy-database.js';
import { SqliteStore } from '../persistence/sqlite-store.js';
import { GemmaEmbedder } from '../search/embedder.js';
import { Vault } from './vault.js';

const PROJECT_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const LEGACY_DB_PATH = join(PROJECT_ROOT, '.omnimemory', 'omnimemory.db');

export function openVault(config: Config, legacyDbPath = LEGACY_DB_PATH): Vault {
  // Only for the default folder: a folder the user chose is used exactly as it is.
  const isDefault = config.dataDir === join(homedir(), '.omnimemory');
  if (isDefault && copyLegacyDatabase(legacyDbPath, config.dbPath)) {
    console.error(
      `💾 Copied your existing memories from ${legacyDbPath} (the old file is unchanged)`
    );
  }
  const store = new SqliteStore(config.dbPath);
  const embedder = config.semanticSearch ? new GemmaEmbedder(config.modelDir) : undefined;
  return new Vault(store, embedder, {
    factLimit: config.factLimit,
    approvalMode: config.requireApproval ? 'ask' : 'show',
    ...(isDefault ? { legacyDbPath } : {}),
  });
}
