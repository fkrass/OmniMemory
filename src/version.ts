/**
 * The version from package.json, which is next to both src and dist.
 */

import { readFileSync } from 'node:fs';

const file = new URL('../package.json', import.meta.url);

export const VERSION = (JSON.parse(readFileSync(file, 'utf-8')) as { version: string }).version;
