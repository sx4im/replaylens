# Add OpenAI Codex CLI Adapter

**Implemented in v0.2.0. See the [Codex log format](../log-format-codex.md).**

## Goal

Implement an `AgentAdapter` for OpenAI Codex CLI session logs so Codex sessions appear alongside Claude Code sessions in ReplayLens.

## Context & Files

- Read `CONTRIBUTING.md` ("Write an adapter in 30 minutes").
- Document observed Codex CLI JSONL format in `docs/log-format-codex.md` first.
- Create `packages/core/src/adapters/codex/{index.ts,parse.ts,fixtures/}`.
- Register in `packages/core/src/adapters/registry.ts` and update `README.md`.

## Acceptance Criteria

- `docs/log-format-codex.md` documents >= 3 real sanitized sessions.
- Snapshot, unknown-event, truncated-line, and pricing tests pass.
- No changes to existing Claude Code adapter behavior.

## Verification

`bash scripts/verify.sh`
