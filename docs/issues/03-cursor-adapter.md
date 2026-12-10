# Add Cursor Agent Log Adapter

**Labels:** `good first issue`, `adapter`, `help wanted`

## Goal

Add read-only discovery and parsing for Cursor agent session logs so developers can inspect Cursor sessions locally.

## Context & Files

- Investigate Cursor's local storage format on Linux, macOS, and Windows and document in `docs/log-format-cursor.md`.
- Implement `packages/core/src/adapters/cursor/{index.ts,parse.ts,fixtures/}`.
- Register in `packages/core/src/adapters/registry.ts`.

## Acceptance Criteria

- Strictly read-only access (never holds write locks on active Cursor databases or logs).
- Normalized steps populate `fileChange` and `fileRead` where available.
- Snapshot, unknown-event, and truncation tests pass.

## Verification

`bash scripts/verify.sh`
