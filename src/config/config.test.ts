import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDir } from '../testing/helpers.js';
import { getDataDir, loadConfig } from './config.js';

describe('loadConfig', () => {
  let temp: ReturnType<typeof makeTempDir>;

  beforeEach(() => {
    temp = makeTempDir();
  });

  afterEach(() => temp.remove());

  it('has safe defaults', () => {
    expect(loadConfig({ OMNIMEMORY_DATA_DIR: temp.dir })).toMatchObject({
      dbPath: join(temp.dir, 'omnimemory.db'),
      apiPort: 3042,
      requireApproval: true,
      semanticSearch: true,
      factLimit: 5000,
    });
  });

  it('keeps data in the home folder, whatever folder it is started from', () => {
    expect(getDataDir({})).toBe(join(homedir(), '.omnimemory'));
    expect(getDataDir({ OMNIMEMORY_DATA_DIR: '~/notes' })).toBe(join(homedir(), 'notes'));
    expect(getDataDir({ OMNIMEMORY_DATA_DIR: 'notes' })).toBe(join(homedir(), 'notes'));
  });

  it('reads saved settings, and lets the environment override them', () => {
    mkdirSync(temp.dir, { recursive: true });
    writeFileSync(join(temp.dir, '.env'), 'REQUIRE_APPROVAL=false\nAPI_PORT=4000\n');
    const config = loadConfig({ OMNIMEMORY_DATA_DIR: temp.dir, API_PORT: '5000' });
    expect(config).toMatchObject({ requireApproval: false, apiPort: 5000 });
  });

  it.each([
    ['API_PORT', 'abc'],
    ['API_PORT', '70000'],
    ['FACT_LIMIT', '-1'],
    ['REQUIRE_APPROVAL', 'maybe'],
  ])('rejects %s=%s instead of guessing', (name, value) => {
    expect(() => loadConfig({ OMNIMEMORY_DATA_DIR: temp.dir, [name]: value })).toThrow(
      `Invalid ${name}`
    );
  });
});
