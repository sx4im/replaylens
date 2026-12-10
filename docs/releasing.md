# Releasing ReplayLens

ReplayLens uses [Semantic Versioning](https://semver.org/). npm packages are published manually from a maintainer's terminal, and pushing a `v*.*.*` git tag triggers `.github/workflows/release.yml` to run verification and create the GitHub Release automatically (no `NPM_TOKEN` required).

## Release steps

1. Ensure `main` is green (`pnpm run format:check`, `bash scripts/verify.sh` prints `VERIFY: PASS`, and `pnpm run test:coverage` shows >= 90% lines and branches on `packages/core`).
2. Bump `"version"` consistently in:
   - `package.json`
   - `packages/core/package.json` and `packages/core/src/version.ts` (`CORE_VERSION`)
   - `packages/cli/package.json`
   - `packages/web/package.json`
3. Update `CHANGELOG.md` with the new version heading and release date.
4. Commit and push the version bump:
   ```bash
   git commit -am "chore(release): v0.1.0"
   git push origin main
   ```
5. Build and publish `packages/cli` to npm from your terminal (use `pnpm` so workspace devDependencies resolve cleanly):
   ```bash
   pnpm run build
   pnpm --filter replaylens publish --access public --no-git-checks
   ```
6. Create and push the matching annotated tag to trigger the GitHub Release workflow:
   ```bash
   git tag -a v0.1.0 -m "Release v0.1.0"
   git push origin v0.1.0
   ```
