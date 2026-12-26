/**
 * omnimemory status — Show current settings and vault statistics.
 */

import { loadConfig } from '../../config/config.js';
import { openVault } from '../../core/open-vault.js';
import { GemmaEmbedder } from '../../search/embedder.js';
import { VERSION } from '../../version.js';

export async function runStatus(): Promise<void> {
  const config = loadConfig();
  const vault = openVault(config);
  const stats = vault.getStats();
  const downloaded = new GemmaEmbedder(config.modelDir).isDownloaded();
  const search = !config.semanticSearch
    ? 'keyword only (SEMANTIC_SEARCH=false)'
    : downloaded
      ? 'by meaning and keyword'
      : 'by meaning and keyword (model is downloaded on first use)';

  console.log(`OmniMemory ${VERSION}`);
  console.log('─'.repeat(40));
  console.log(`Database:         ${config.dbPath}`);
  console.log(`Settings:         ${config.settingsPath}`);
  console.log(
    `Approval page:    http://localhost:${config.apiPort}/approve (while OmniMemory runs)`
  );
  console.log(
    `Approval:         ${vault.getApprovalMode() === 'ask' ? 'you are asked first' : 'saved right away, with an undo'}`
  );
  console.log(`Search:           ${search}`);
  if (vault.isIncognito()) console.log('Incognito:        on, no memories are shared');
  console.log('');
  console.log(`Facts:            ${stats.totalMemories}`);
  if (config.semanticSearch) console.log(`  Indexed:        ${stats.indexedMemories}`);
  console.log(`Documents:        ${stats.documents}`);
  if (config.semanticSearch && stats.indexedPassages < stats.passages) {
    console.log(`  Indexed:        ${stats.indexedPassages} of ${stats.passages} parts`);
  }
  console.log(`Waiting:          ${stats.pendingProposals}`);
  const { lastExport, due } = vault.getBackupStatus();
  console.log(
    `Last backup:      ${lastExport ? lastExport.toISOString().slice(0, 10) : 'never'}` +
      (due ? ', make one with: npx -y omnimemory-mcp export' : '')
  );
  const copies = vault.getOldCopies();
  if (copies.length > 0) {
    console.log('\nOld copies, from before an upgrade or a repair:');
    for (const { path, bytes, saved } of copies) {
      const size = (bytes / 1024 / 1024).toFixed(1);
      console.log(`  ${path} (${saved.toISOString().slice(0, 10)}, ${size} MB)`);
    }
    console.log('  They still have facts that you deleted later. If everything works, you can');
    console.log(`  delete them at http://localhost:${config.apiPort}/dashboard`);
  }
  await vault.close();
}
