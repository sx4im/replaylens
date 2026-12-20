# Working on ReplayLens

This checkout is named AgentLens. The published package, command and product are named ReplayLens.

## Start here

- Read [the state machine map](docs/state-machines.md) before changing a lifecycle. It identifies the owner, reset conditions and checks for each flow.
- Use the local Graft graph below. On a fresh checkout run `graft build` if the CLI is available. The generated `graft/` cache stays out of Git. Without Graft, use the map and repository search.
- Use Node.js 20+ and the pnpm version pinned in [package.json](package.json). Install with `pnpm install --frozen-lockfile`.

## Where changes belong

- `packages/core/src` owns JSONL framing, Claude Code and Codex adapters, normalized steps, pricing, detectors, reconstruction and offline HTML. Start with `types.ts` and `adapters/registry.ts`. Follow [CONTRIBUTING.md](CONTRIBUTING.md) for adapters. Preserve malformed input as unknown steps and unknown costs as `null`.
- `packages/cli/src` owns argument parsing, discovery, the local HTTP server and the public Node API. Keep `index.ts`, CLI flags, exit codes and API response shapes compatible. The CLI build bundles core and the built web app.
- `packages/web/src` owns the React inspector. Keep transitions in the relevant reducer, requests and cancellation in effects, and isolated interactions local. Match `api/types.ts` to the server. The offline viewer in `packages/core/src/export/viewer-template.ts` runs independently.
- Preserve strict TypeScript, TSDoc on public core APIs, keyboard access and useful accessible names. For behavior changes, add a regression test near the owner and update the map if the transition changes.

## Local data and verification

- Keep the product local-only. Read logs without modifying them. Use sanitized fixtures or `--demo` for tests and screenshots. Never commit personal logs, tokens, keys or generated replays. Path redaction cannot remove every secret.
- Run a focused test with `pnpm exec vitest run packages/web/src/state` or substitute the changed test path.
- Before handoff run `pnpm run format:check` and `bash scripts/verify.sh` (lint, typecheck, build, test). Check core coverage with `pnpm run test:coverage`. Use `node packages/cli/dist/bin.js --demo --no-open --port 0` for browser checks after building.
- Keep generated `dist/`, `web-dist/`, coverage and bundled CLI copies out of changes. Rebuild the local graph and run `graft check` after structural edits.

## Git authorship

- Always use Saim Shafique <msaimshafique4664@gmail.com> as the Git author for commits.
- Never add Co-authored-by trailers, Generated with Codex footers, or any other AI attribution to commits, pull request bodies, or comments.

<!-- graft:start -->

## Graft — repo context graph

This repo is indexed in `graft/`: small linked markdown nodes that explain each
system and carry exact file:line spans, kept in sync with the code through git.

For ANY task here — understanding how something works, finding where code lives,
or scoping a change — get context from the graph before grepping or opening
source files. Re-ask freely (it's cheap) and reuse literal identifiers you
already have (symbol, error string, file name) as the query. New to this repo?
Run `graft map` first — a token-budgeted orientation (dir clusters, hubs,
hotspots), no LLM, no key.

- Run `graft ask "<your question>" --source` → ranked nodes with the relevant
  code spans inlined (each hit's ≤8-line crux by default; `--full` for whole
  definitions when the crux isn't enough). Match the tool to the task shape:
  for understanding or editing, the top node IS the answer — cite its
  `covers:` file:line spans and edit straight from `--source`. For
  exhaustive tasks ("every occurrence / every caller of this pattern"), ranked
  results are top-N, not complete — run `graft grep "<literal>"` instead
  (exhaustive over indexed files, grouped by enclosing symbol), falling back
  to raw `grep -rn` only for unindexed files.
- `graft skeleton <file>` → every definition's signature + span, ~10× cheaper
  than reading the file; use it to skim an API surface.
- `graft callers <symbol>` gives precomputed, exact edges — who calls this.
  Add `--direction out` for what it calls, or `--depth N` to walk
  transitively for the full blast radius. For structural questions, skip
  ranking and use this directly.
- Or browse: `graft/INDEX.md` lists every node; follow the links.
- Monorepos and folders of multiple repos rank fairly across sub-projects —
  hits carry `[scope/]` labels naming which one they're from. Narrow with
  `graft ask "<task>" --in <scope>/` once you know where you're working.

If a returned span is truncated ("+N more lines"), open the file at that exact
range before finalizing. Only open source files when a node genuinely lacks a
needed detail, and then at the exact file:line the node points to — never
re-read whole files.

After big code changes, refresh the graph with `graft build` (deterministic,
no API key, $0).
<!-- graft:end -->
