# Releasing ReplayLens

ReplayLens uses [Semantic Versioning](https://semver.org/). npm packages are published manually from a maintainer's terminal, and pushing a `v*.*.*` git tag triggers `.github/workflows/release.yml` to run verification and create the GitHub Release automatically (no `NPM_TOKEN` required).

## Release steps

1. Ensure `main` is green (`pnpm run format:check`, `bash scripts/verify.sh` prints `VERIFY: PASS`, and `pnpm run test:coverage` shows >= 90% lines and branches on `packages/core`).
2. Bump `"version"` consistently in:
   - `package.json`
   - `packages/core/package.json` and `packages/core/src/version.ts` (`CORE_VERSION`)
   - `packages/cli/package.json`
   - `packages/web/package.json`
   - `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json` (metadata version)
3. Add `## [x.y.z] - YYYY-MM-DD` to `CHANGELOG.md`. Use absolute links so the entry works on both registries. Run the checks in step 1 again and `claude plugin validate .`. Review the generated `packages/cli/RELEASE_NOTES.md` and npm README. GitHub uses the same entry when the tag builds.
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
