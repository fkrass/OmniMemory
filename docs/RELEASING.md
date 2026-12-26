# Publish a new version

Users get OmniMemory in two ways, which both come from the same file, `omnimemory-mcp.tgz`:

- from the npm registry: `npx -y omnimemory-mcp install`
- from the latest release on GitHub, for the link in the README

## Every time

1. Change `version` in `package.json`, run `npm install --package-lock-only`, and describe what is new
   in `CHANGELOG.md`.
2. Merge that into `main`.
3. Tag it: `git tag v2.0.0 && git push origin v2.0.0`

The workflow in `.github/workflows/release.yml` tests the package and makes the release on GitHub. If
publishing to npm is on, it does that too.

The name of the package is in `scripts/build-package.mjs`, `src/installer/cli.ts` and the README.
