#!/usr/bin/env node

/**
 * OmniMemory CLI
 * Usage:
 *   omnimemory start    — Launch MCP server + approval page (default)
 *   omnimemory setup    — Settings, search model and assistants
 *   omnimemory check    — Try whether it works
 *   omnimemory disconnect — Remove it from all assistants
 *   omnimemory status   — Show settings and vault stats
 *   omnimemory export   — Save all memories in a password-protected file
 *   omnimemory import   — Add the memories from such a file
 *   omnimemory --help   — Show help
 */

const args = process.argv.slice(2);
const command = args[0] || 'start';

async function main() {
  switch (command) {
    case 'start': {
      // Re-use the existing standalone entrypoint
      await import('../api/standalone.js');
      break;
    }
    case 'setup': {
      const { runSetup } = await import('./commands/setup.js');
      await runSetup(args.slice(1));
      break;
    }
    case 'disconnect': {
      const { runDisconnect } = await import('./commands/setup.js');
      runDisconnect();
      break;
    }
    case 'check': {
      const { runCheck } = await import('./commands/check.js');
      await runCheck(args.slice(1));
      break;
    }
    case 'status': {
      const { runStatus } = await import('./commands/status.js');
      await runStatus();
      break;
    }
    case 'export': {
      const { runExport } = await import('./commands/backup.js');
      await runExport(args[1]);
      break;
    }
    case 'import': {
      const { runImport } = await import('./commands/backup.js');
      await runImport(args[1]);
      break;
    }
    case '--help':
    case '-h':
    case 'help': {
      const { SETUP_HELP } = await import('./setup-options.js');
      console.log(`
OmniMemory — Local memory for AI agents

Usage:
  omnimemory [command]

Commands:
  start    Launch MCP server + approval page (default)
  setup    Choose the settings, download the search model and connect assistants
  check    Try whether OmniMemory works, and show what is connected
  disconnect  Remove OmniMemory from the settings of all assistants
  status   Show settings, data folder, and number of facts
  export   Save all memories in a password-protected file: export [file]
  import   Add the memories from such a file: import <file>
  help     Show this help message

Options for setup, for example when an assistant runs it:
${SETUP_HELP}

Settings (environment, or .env in the data folder):
  OMNIMEMORY_DATA_DIR  Data folder (default: ~/.omnimemory, environment only)
  API_PORT             Port of the approval page (default: 3042)
  REQUIRE_APPROVAL     Ask before saving, until you choose it in the setup or dashboard (default: true)
  SEMANTIC_SEARCH      Search by meaning (default: true)
  FACT_LIMIT           Max facts (default: 5000, 0 = unlimited)

Docs: https://github.com/fkrass/OmniMemory
`);
      break;
    }
    default: {
      console.error(`Unknown command: ${command}`);
      console.error('Run "omnimemory help" for available commands.');
      process.exit(1);
    }
  }
}

main().catch((err) => {
  console.error('Error:', err.message || err);
  process.exit(1);
});
