# Contributing to ReplayLens

Thanks for helping make coding-agent sessions easier to debug. Everything in ReplayLens runs locally with zero telemetry and strict TypeScript.

## Local Development Setup

Use Node.js 24 for development and the pnpm version pinned in [package.json](package.json). The distributed CLI supports Node.js 20 and later. For source builds, use current patches of Node.js 20, 22, 24 or 26 to meet the development tools’ engine requirements.

```bash
git clone https://github.com/sx4im/replaylens.git
cd replaylens
pnpm install --frozen-lockfile
pnpm run format:check
bash scripts/verify.sh
```

`bash scripts/verify.sh` runs ESLint, TypeScript typechecking across all packages, the full Vitest suite (including fuzzing, 100 MB streaming performance, and packed-tarball `npx` smoke tests), and production builds. Every PR must print `VERIFY: PASS`.

### Useful commands

```bash
pnpm run format:check         # Verify Prettier formatting
pnpm run test                 # Run unit & integration tests
pnpm run test:coverage        # Check packages/core coverage (target >= 90% lines & branches)
pnpm run build                # Build core, web, and bundled CLI
node packages/cli/dist/bin.js --demo   # Run locally against bundled sample session
```

Read the [state machine map](docs/state-machines.md) before changing a lifecycle. Add a regression test near its owner and update the map if a transition changes.

## Engineering Standards

- Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), zero `any`.
- Every public function and exported type in `packages/core` needs TSDoc.
- Zero outbound network requests in product code. Never modify or delete source agent logs.
- Never commit raw personal logs, API keys, tokens, or personal filesystem paths in fixtures.
- Follow Conventional Commits (`feat(core): ...`, `fix(web): ...`, `test(cli): ...`).

## Write an adapter

Claude Code and OpenAI Codex CLI support automatic discovery. OpenCode supports explicit exports. To add Cursor, Gemini CLI or another agent, start with the on-disk format. All agent-specific parsing lives behind the `AgentAdapter` interface in `packages/core`.

### Step 1: Document the real on-disk format first (10 min)

Before writing parser code, inspect at least three authorized, sanitized examples (small, medium, large) from the target agent and document the observed schema in `docs/log-format-<agent>.md`:

- Default log directory on Linux, macOS, and Windows
- File format (JSONL, SQLite, JSON) and record structure
- Every observed event type, timestamp field, token usage field, and file-edit payload
- Quirks (duplicate usage blocks, out-of-order timestamps, sidechains)

Create small, medium, and malformed sanitized fixtures under `packages/core/src/adapters/<id>/fixtures/`. Scrub all paths, hostnames, emails, and secrets before committing.

### Step 2: Implement `AgentAdapter` (10 min)

Create `packages/core/src/adapters/<id>/` with two modules:

1. `parse.ts`: Pure streaming transformer mapping raw records to normalized `Step` objects (`packages/core/src/types.ts`).
   - Map events onto the existing `StepKind` values (`user_message`, `assistant_message`, `thinking`, `file_read`, `file_edit`, `file_write`, `shell`, `tool_call`, `search`, `system`, `unknown`).
   - If the agent has a concept that does not fit cleanly, emit `tool_call` with a clear `summary` and open an issue proposing a new kind rather than changing shared types unilaterally.
   - Preserve any unrecognized or malformed record as `kind: 'unknown'` with `raw` intact. Never throw on corrupt input.
   - Populate `fileChange` on edits/writes and `fileRead` on reads so the Diff Scrubber and Repeated-Read detector work automatically.
2. `index.ts`: Exports an `AgentAdapter` implementing `id`, `name`, `discover(opts)`, and `stream(ref, opts)`.

```ts
import type {
  AgentAdapter,
  DiscoverOptions,
  SessionRef,
  Step,
  StreamOptions,
} from '../../types.js';

export const myAgentAdapter: AgentAdapter = {
  id: 'my-agent',
  name: 'My Agent',
  async *discover(opts?: DiscoverOptions): AsyncIterable<SessionRef> {
    // Yield discovered sessions read-only
  },
  async *stream(ref: SessionRef, opts?: StreamOptions): AsyncIterable<Step> {
    // Stream normalized Step objects in constant memory
  },
};
```

### Step 3: Add the required tests (7 min)

Every adapter PR needs four test categories in `packages/core/src/adapters/<id>/`:

1. **Fixture snapshot test:** Deterministic normalized `Step[]` output on your sanitized fixtures.
2. **Unknown-event tolerance:** Unrecognized event types yield `kind: 'unknown'` with `raw` preserved.
3. **Truncated/corrupted file tolerance:** Truncated trailing lines and invalid JSON never throw.
4. **Pricing & usage test:** Token counts map cleanly and unknown models return `costUsd: null` (never `0`).

### Step 4: Register and document (3 min)

1. Register your adapter in `packages/core/src/adapters/registry.ts` and re-export it from `packages/core/src/index.ts`.
2. Add any new model pricing keys to `packages/core/src/pricing/pricing.json`.
3. Update the support matrix in `README.md`.
4. Run `bash scripts/verify.sh` and confirm `VERIFY: PASS` with zero changes to existing adapters' behavior.
