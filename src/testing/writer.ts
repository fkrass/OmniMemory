/**
 * Writes facts to a database. The storage test runs several of these at once.
 */

import { SqliteStore } from '../persistence/sqlite-store.js';
import { makeMemory } from './helpers.js';

const [path, name, count] = process.argv.slice(2);
const store = new SqliteStore(path);
for (let i = 0; i < Number(count); i++) {
  store.addMemory(makeMemory({ id: `${name}-${i}`, entity: name, value: `value ${i}` }));
}
store.close();
