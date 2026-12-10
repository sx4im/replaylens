# Add Gemini CLI Adapter

**Labels:** `good first issue`, `adapter`, `help wanted`

## Goal

Implement an `AgentAdapter` for Gemini CLI transcripts under `packages/core/src/adapters/gemini-cli/`.

## Context & Files

- Follow `CONTRIBUTING.md` and `docs/log-format.md` as a reference.
- Create `docs/log-format-gemini-cli.md` with observed paths and fields.
- Create `packages/core/src/adapters/gemini-cli/{index.ts,parse.ts,fixtures/}`.
- Add Gemini model rates to `packages/core/src/pricing/pricing.json`.

## Acceptance Criteria

- Streaming parser never throws on malformed or truncated JSON.
- Unknown event types degrade to `kind: 'unknown'` with `raw` preserved.
- Registered in `packages/core/src/adapters/registry.ts`.

## Verification

`bash scripts/verify.sh`
