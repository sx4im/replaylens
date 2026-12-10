# Releasing ReplayLens

ReplayLens uses [Semantic Versioning](https://semver.org/) and publishes the `packages/cli` bundle to npm with [npm provenance](https://docs.npmjs.com/generating-provenance-statements) from GitHub Actions (`.github/workflows/release.yml`).

## Pre-publish checklist (first release only)

1. Verify npm package name availability (`npm view replaylens` — if taken, rename `packages/cli/package.json` `"name"` and update README commands).
2. Add an `NPM_TOKEN` (automation token with publish scope) to GitHub repository secrets.
3. Record `docs/assets/demo.gif` following `docs/demo-script.md` and embed it in `README.md`.

## Release steps

1. Ensure `main` is green (`pnpm run format:check`, `bash scripts/verify.sh` prints `VERIFY: PASS`, and `pnpm run test:coverage` shows >= 90% lines and branches on `packages/core`).
2. Bump `"version"` consistently in:
   - `package.json`
   - `packages/core/package.json` and `packages/core/src/version.ts` (`CORE_VERSION`)
   - `packages/cli/package.json`
   - `packages/web/package.json`
3. Update `CHANGELOG.md` with the new version heading and release date.
4. Commit the version bump:
   ```bash
   git commit -am "chore(release): v0.1.0"
   ```
5. Create and push an annotated tag:
   ```bash
   git tag -a v0.1.0 -m "Release v0.1.0"
   git push origin main --follow-tags
   ```
6. GitHub Actions `.github/workflows/release.yml` runs `scripts/verify.sh`, verifies the tag matches `packages/cli/package.json`, publishes with `--provenance --access public`, and creates the GitHub Release.
