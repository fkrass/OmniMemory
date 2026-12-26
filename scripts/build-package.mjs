/**
 * Makes the package that users install: build/omnimemory-mcp.tgz. Run "npm run build" before.
 *
 * It has no dependencies of its own. The installer in it downloads them, see src/installer/cli.ts.
 */

import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The name on npm. "omnimemory" belongs to someone else. */
const NAME = 'omnimemory-mcp';
const OUT = 'build';
const folder = join(OUT, 'package');
const { version, description, repository, homepage, bugs, license, keywords, engines } = JSON.parse(
  readFileSync('package.json', 'utf-8')
);

rmSync(folder, { recursive: true, force: true });
mkdirSync(join(folder, 'app'), { recursive: true });
cpSync('dist', join(folder, 'app', 'dist'), {
  recursive: true,
  // Only for development.
  filter: (path) => !/\.(map|d\.ts)$|[\\/]dist[\\/]scripts$|test-client\.js$/.test(path),
});
cpSync('package.json', join(folder, 'app', 'package.json'));
cpSync('package-lock.json', join(folder, 'app', 'lock.json'));
for (const file of ['README.md', 'LICENSE', 'CHANGELOG.md']) cpSync(file, join(folder, file));
writeFileSync(
  join(folder, 'package.json'),
  JSON.stringify(
    {
      name: NAME,
      version,
      description,
      type: 'module',
      bin: { [NAME]: 'app/dist/installer/cli.js' },
      files: ['app'],
      repository,
      homepage,
      bugs,
      license,
      keywords,
      engines,
    },
    null,
    2
  )
);

const shell = process.platform === 'win32';
execFileSync('npm', ['pack', '--silent', '--pack-destination', '..'], { cwd: folder, shell });
// Always the same name, so that a link to the latest release can point to it.
renameSync(join(OUT, `${NAME}-${version}.tgz`), join(OUT, `${NAME}.tgz`));
console.log(`Made ${join(OUT, `${NAME}.tgz`)} (version ${version})`);
