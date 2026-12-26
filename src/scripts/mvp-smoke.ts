import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { spawn, type ChildProcess } from 'node:child_process';

const HOST = '127.0.0.1';
const PORT = 3139;
const BASE_URL = `http://${HOST}:${PORT}`;
const TIMEOUT_MS = 30_000;

function fail(message: string): never {
  throw new Error(`[smoke:mvp] ${message}`);
}

function startServer(dataDir: string): ChildProcess {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/api/standalone.ts'], {
    // The server stops when its input closes, so stdin has to stay open.
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      API_PORT: String(PORT),
      OMNIMEMORY_DATA_DIR: dataDir,
      SEMANTIC_SEARCH: 'false',
    },
  });

  child.stdout?.on('data', (chunk) => {
    process.stdout.write(String(chunk));
  });
  child.stderr?.on('data', (chunk) => {
    process.stderr.write(String(chunk));
  });

  return child;
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.killed) {
    return;
  }

  child.stdin?.end();
  for (let i = 0; i < 10; i += 1) {
    if (child.exitCode !== null) {
      return;
    }
    await sleep(250);
  }

  child.kill('SIGKILL');
}

async function waitForHealth(): Promise<void> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < TIMEOUT_MS) {
    try {
      const response = await fetch(`${BASE_URL}/health`);
      if (response.ok) {
        return;
      }
    } catch {
      // Server not up yet.
    }
    await sleep(500);
  }

  fail('Server did not become healthy within timeout');
}

interface MemoryResponse {
  memories: Array<{
    id: string;
    entity: string;
    relationship: string;
    value: string;
  }>;
}

async function storeMemory(): Promise<void> {
  const response = await fetch(`${BASE_URL}/memories`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      entity: 'SmokeUser',
      relationship: 'prefers',
      value: 'espresso',
      confidence: 0.95,
      source: 'manual',
    }),
  });

  if (!response.ok) {
    fail(`Failed to store memory. HTTP ${response.status}`);
  }
}

async function fetchMemories(): Promise<MemoryResponse> {
  const response = await fetch(`${BASE_URL}/memories`);
  if (!response.ok) {
    fail(`Failed to fetch memories. HTTP ${response.status}`);
  }

  const body = (await response.json()) as MemoryResponse;
  if (!Array.isArray(body.memories)) {
    fail('Unexpected /memories response shape');
  }
  return body;
}

async function run(): Promise<void> {
  const tempRoot = await mkdtemp(path.join(tmpdir(), 'omnimemory-smoke-'));
  let server: ChildProcess | undefined;

  try {
    server = startServer(tempRoot);
    await waitForHealth();

    await storeMemory();
    const beforeRestart = await fetchMemories();
    const hasInsertedMemory = beforeRestart.memories.some(
      (memory) =>
        memory.entity === 'SmokeUser' &&
        memory.relationship === 'prefers' &&
        memory.value === 'espresso'
    );
    if (!hasInsertedMemory) {
      fail('Stored memory was not returned before restart');
    }

    await stopServer(server);

    server = startServer(tempRoot);
    await waitForHealth();

    const afterRestart = await fetchMemories();
    const stillPresent = afterRestart.memories.some(
      (memory) =>
        memory.entity === 'SmokeUser' &&
        memory.relationship === 'prefers' &&
        memory.value === 'espresso'
    );
    if (!stillPresent) {
      fail('Stored memory was not persisted across restart');
    }

    console.log('[smoke:mvp] PASS - memory persisted across restart');
  } finally {
    if (server) {
      await stopServer(server);
    }
    await rm(tempRoot, { recursive: true, force: true, maxRetries: 10 });
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
