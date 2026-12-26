/**
 * OmniMemory as a library. To run the server, use the `omnimemory` command.
 */

export { loadConfig, type Config } from './config/config.js';
export { openVault } from './core/open-vault.js';
export { InvalidInputError, Vault } from './core/vault.js';
export type * from './core/types.js';
export { SqliteStore } from './persistence/sqlite-store.js';
export { GemmaEmbedder, type Embedder } from './search/embedder.js';
