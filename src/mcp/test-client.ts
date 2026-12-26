/**
 * MCP Test Client
 * Tests the OmniMemory MCP server functionality
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function testMCPServer() {
  console.log('🧪 Starting MCP Server Test Client...\n');

  // Never touch the user's own memories
  const dataDir = await mkdtemp(join(tmpdir(), 'omnimemory-client-'));

  // Create transport that connects to the server
  const transport = new StdioClientTransport({
    command: 'npx',
    args: ['tsx', join(__dirname, '..', 'api', 'standalone.ts')],
    env: {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? '',
      OMNIMEMORY_DATA_DIR: dataDir,
      API_PORT: '3138',
      REQUIRE_APPROVAL: 'false',
      SEMANTIC_SEARCH: 'false',
    },
  });

  // Create client
  const client = new Client(
    {
      name: 'omnimemory-test-client',
      version: '1.0.0',
    },
    {
      capabilities: {},
    }
  );

  try {
    // Connect to server
    console.log('📡 Connecting to MCP server...');
    await client.connect(transport);
    console.log('✅ Connected!\n');

    // Test 1: List Tools
    console.log('🔧 Test 1: List Tools');
    const tools = await client.listTools();
    console.log(`   Found ${tools.tools?.length || 0} tools:`);
    tools.tools?.forEach((tool) => {
      console.log(`   - ${tool.name}: ${tool.description}`);
    });
    console.log('');

    // Test 2: Store a memory (approval is off in this test)
    console.log('💾 Test 2: Store Memory (approval off - saved right away)');
    const storeResult = await client.callTool({
      name: 'omnimemory_store',
      arguments: {
        entity: 'User',
        relationship: 'prefers',
        value: 'detailed explanations',
        confidence: 0.95,
      },
    });
    console.log('   Result:', JSON.stringify(storeResult, null, 2));
    console.log('');

    // Test 3: Propose a memory (always waits for approval)
    console.log('💾 Test 3: Propose Memory (waits for approval)');
    const proposeResult = await client.callTool({
      name: 'omnimemory_propose',
      arguments: {
        entity: 'User',
        relationship: 'works_on',
        value: 'TypeScript projects',
        confidence: 0.7,
      },
    });
    console.log('   Result:', JSON.stringify(proposeResult, null, 2));
    console.log('');

    // Test 4: Query memories
    console.log('🔍 Test 4: Query Memories');
    const queryResult = await client.callTool({
      name: 'omnimemory_query',
      arguments: {
        semantic: 'user preferences',
        limit: 5,
      },
    });
    console.log('   Result:', JSON.stringify(queryResult, null, 2));
    console.log('');

    // Test 5: Get context
    console.log('📖 Test 5: Get Context');
    const contextResult = await client.callTool({
      name: 'omnimemory_get_context',
      arguments: {
        modelId: 'claude',
      },
    });
    const contentArray = contextResult.content as
      | Array<{ type: string; text?: string }>
      | undefined;
    if (contentArray && contentArray.length > 0) {
      const contextText = contentArray[0];
      if (contextText && 'text' in contextText && typeof contextText.text === 'string') {
        console.log('   Context:', contextText.text.substring(0, 200) || 'No context');
      }
    }
    console.log('');

    // Test 6: Get stats
    console.log('📊 Test 6: Get Vault Statistics');
    const statsResult = await client.callTool({
      name: 'omnimemory_stats',
      arguments: {},
    });
    const statsContentArray = statsResult.content as
      | Array<{ type: string; text?: string }>
      | undefined;
    if (statsContentArray && statsContentArray.length > 0) {
      const statsText = statsContentArray[0];
      if (statsText && 'text' in statsText && typeof statsText.text === 'string') {
        console.log('   Stats:', statsText.text);
      }
    }
    console.log('');

    // Test 7: List Resources
    console.log('📚 Test 7: List Resources');
    const resources = await client.listResources();
    console.log(`   Found ${resources.resources?.length || 0} resources:`);
    resources.resources?.forEach((resource) => {
      console.log(`   - ${resource.uri}: ${resource.name}`);
    });
    console.log('');

    // Test 8: Read Resource
    console.log('📖 Test 8: Read Resource (context)');
    const resourceContent = await client.readResource({
      uri: 'omnimemory://context',
    });
    if (resourceContent.contents && resourceContent.contents.length > 0) {
      const content = resourceContent.contents[0];
      if (content && 'text' in content && typeof content.text === 'string') {
        console.log('   Content preview:', content.text.substring(0, 200) || 'No content');
      }
    }
    console.log('');

    // Test 9: List Prompts
    console.log('💬 Test 9: List Prompts');
    const prompts = await client.listPrompts();
    console.log(`   Found ${prompts.prompts?.length || 0} prompts:`);
    prompts.prompts?.forEach((prompt) => {
      console.log(`   - ${prompt.name}: ${prompt.description}`);
    });
    console.log('');

    // Test 10: Get Prompt
    console.log('💬 Test 10: Get Prompt (search_memories)');
    const promptResult = await client.getPrompt({
      name: 'search_memories',
      arguments: {
        query: 'user preferences',
      },
    });
    console.log('   Prompt messages:', promptResult.messages?.length || 0);
    if (promptResult.messages && promptResult.messages.length > 0) {
      const message = promptResult.messages[0];
      if (message.content) {
        const content = message.content;
        if ('text' in content && typeof content.text === 'string') {
          console.log('   Preview:', content.text.substring(0, 200));
        }
      }
    }
    console.log('');

    console.log('✅ All tests completed successfully!');
  } catch (error) {
    console.error('❌ Test failed:', error);
    if (error instanceof Error) {
      console.error('   Error message:', error.message);
      console.error('   Stack:', error.stack);
    }
    process.exitCode = 1;
  } finally {
    await client.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

testMCPServer().catch((error) => {
  console.error('❌ Fatal error:', error);
  process.exit(1);
});
