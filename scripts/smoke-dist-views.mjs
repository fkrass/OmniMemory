import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const port = 3137;
const dataDir = mkdtempSync(join(tmpdir(), 'omnimemory-views-'));
const server = spawn('node', ['dist/api/run-api-only.js'], {
  env: { ...process.env, API_PORT: String(port), OMNIMEMORY_DATA_DIR: dataDir, SEMANTIC_SEARCH: 'false' },
  stdio: 'ignore',
});

async function waitForReady(timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) return;
    } catch {
      // retry
    }
    await delay(150);
  }
  throw new Error('Timed out waiting for dist API to start');
}

async function expectHtml(path, expectedText) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`);
  if (!response.ok) {
    throw new Error(`Expected ${path} to return 200, got ${response.status}`);
  }
  const text = await response.text();
  if (!text.includes(expectedText)) {
    throw new Error(`Expected ${path} response to include: ${expectedText}`);
  }
}

try {
  await waitForReady();
  await expectHtml('/approve', 'Waiting for you');
  await expectHtml('/dashboard', 'Your memory');
  console.log('Dist view smoke test passed.');
} finally {
  const exited = new Promise((resolve) => server.on('exit', resolve));
  server.kill('SIGTERM');
  await exited;
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 10 });
}
