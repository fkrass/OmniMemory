import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const required = [
  join(process.cwd(), 'dist', 'api', 'views', 'approve.html'),
  join(process.cwd(), 'dist', 'api', 'views', 'dashboard.html'),
  join(process.cwd(), 'dist', 'api', 'views', 'card.html'),
];

for (const file of required) {
  if (!existsSync(file)) {
    throw new Error(`Missing required dist view asset: ${file}`);
  }
  if (statSync(file).size === 0) {
    throw new Error(`Dist view asset is empty: ${file}`);
  }
}

console.log('Verified dist view assets.');
