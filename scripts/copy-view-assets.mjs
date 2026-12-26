import { mkdirSync, readdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';

const srcDir = join(process.cwd(), 'src', 'api', 'views');
const distDir = join(process.cwd(), 'dist', 'api', 'views');

mkdirSync(distDir, { recursive: true });

for (const file of readdirSync(srcDir)) {
  if (!file.endsWith('.html')) continue;
  copyFileSync(join(srcDir, file), join(distDir, file));
}

console.log('Copied API view assets to dist/api/views');
