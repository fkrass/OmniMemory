/**
 * Configuration Management
 * Settings come from environment variables, then from the .env file in the data folder
 * (written by `omnimemory setup`), then from the defaults below.
 */

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

export interface Config {
  /** Database, settings and search model. Outside the program folder, so updates cannot delete it. */
  dataDir: string;
  dbPath: string;
  modelDir: string;
  settingsPath: string;
  /** Port of the approval page and REST API. */
  apiPort: number;
  /** Whether the user is asked before an AI saves something, until they choose it themselves. */
  requireApproval: boolean;
  /** Whether to search by meaning. Off = keyword search only, no model download. */
  semanticSearch: boolean;
  /** Most facts the vault may hold. 0 = unlimited. */
  factLimit: number;
}

type Settings = Record<string, string | undefined>;

export function getDataDir(env: Settings = process.env): string {
  const configured = env.OMNIMEMORY_DATA_DIR?.trim();
  if (!configured) return join(homedir(), '.omnimemory');
  // MCP clients start programs in any folder, so relative paths start from the home folder.
  return resolve(homedir(), configured.replace(/^~(?=[\\/]|$)/, '.'));
}

function readNumber(settings: Settings, name: string, fallback: number, max: number): number {
  const raw = settings[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new Error(`Invalid ${name} value: ${raw}`);
  }
  return value;
}

function readSwitch(settings: Settings, name: string, fallback: boolean): boolean {
  const raw = settings[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (['true', 'on', 'yes', '1'].includes(raw)) return true;
  if (['false', 'off', 'no', '0'].includes(raw)) return false;
  throw new Error(`Invalid ${name} value: ${raw} (use true or false)`);
}

export function loadConfig(env: Settings = process.env): Config {
  const dataDir = getDataDir(env);
  const settingsPath = join(dataDir, '.env');
  const saved = existsSync(settingsPath) ? parseEnv(readFileSync(settingsPath, 'utf-8')) : {};
  const settings: Settings = { ...saved, ...env };

  return {
    dataDir,
    dbPath: join(dataDir, 'omnimemory.db'),
    modelDir: join(dataDir, 'models'),
    settingsPath,
    apiPort: readNumber(settings, 'API_PORT', 3042, 65535),
    requireApproval: readSwitch(settings, 'REQUIRE_APPROVAL', true),
    semanticSearch: readSwitch(settings, 'SEMANTIC_SEARCH', true),
    factLimit: readNumber(settings, 'FACT_LIMIT', 5000, Number.MAX_SAFE_INTEGER),
  };
}
