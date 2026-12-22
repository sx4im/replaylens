# Releasing ReplayLens

Use [Semantic Versioning](https://semver.org/). Maintainers publish the npm package from a terminal. Pushing a matching annotated `v*.*.*` tag starts the [GitHub release workflow](../.github/workflows/release.yml). It verifies the checkout, packages the standalone CLI and attaches the tarball to the release. The plugin and Agent Skill are distributed from GitHub.

## Prepare the release

1. Start from an up-to-date `main`. Check the latest CI matrix, `npm whoami` and GitHub access before releasing. Use the pinned pnpm version.
2. Set the same version in the root, core, web and CLI `package.json` files, `CORE_VERSION` in `packages/core/src/version.ts`, `.claude-plugin/plugin.json` and `metadata.version` in `.claude-plugin/marketplace.json`. The packed CLI test checks all six manifests against core.
3. Add a `## [x.y.z] - YYYY-MM-DD` entry to [CHANGELOG.md](../CHANGELOG.md). Use absolute links that work in both the npm README and the GitHub release notes.
4. Run the local gates and inspect the generated `packages/cli/RELEASE_NOTES.md` and `packages/cli/README.md`. Keep those generated copies out of Git. Check the pinned npx, pnpm and Bun examples in `README.md`, `skills/replaylens/SKILL.md` and `commands/check.md` against the new version.

```bash
pnpm install --frozen-lockfile
pnpm run format:check
bash scripts/verify.sh
pnpm run test:coverage
pnpm audit
claude plugin validate .
node packages/cli/dist/bin.js --demo --no-open --port 0
```

Stop the demo after checking the timeline, diff, findings and an offline export. Confirm `VERIFY: PASS` and at least 90% line and branch coverage in core. Commit and push the reviewed changes. Wait for the Linux, macOS and Windows checks on this exact commit.

## Publish and verify

From the clean verified checkout, rebuild and use pnpm to resolve workspace references in the published manifest.

```bash
version="$(node -p "require('./packages/cli/package.json').version")"
pnpm run build
pnpm --filter replaylens publish --access public --no-git-checks
npm view "replaylens@$version" version dist.integrity
```

Push the matching tag from the same commit.

```bash
git tag -a "v$version" -m "Release v$version"
git push origin "v$version"
```

Check the GitHub workflow result, release notes and `replaylens-x.y.z.tgz` asset. Verify `npm view replaylens@latest version` and install each public artifact in a clean temporary project. Run `replaylens --version` and `replaylens check --demo --json --summary-only`. Confirm that the GitHub plugin manifest and skill match the release. Test the [single-command install](plugins.md#install-the-skill) in a clean profile. Check that all three agents can load the skill and run the demo with no other logs. Never republish an existing version or move a public tag.
