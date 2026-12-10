# Add Regex Toggle to Timeline Search Input

**Labels:** `good first issue`, `web-ui`, `cli`

## Goal

Allow power users to toggle regular expression matching (`.*` button) in the Timeline search bar alongside plain substring matching.

## Context & Files

- `packages/cli/src/session-store.ts` (`querySteps`)
- `packages/cli/src/server.ts` (`regex=true` query param)
- `packages/web/src/components/FilterBar.tsx`

## Acceptance Criteria

- Invalid regex syntax returns a clean 400 or inline validation hint instead of throwing an unhandled error.
- Guard against catastrophic backtracking (reject overly long patterns or catch safely).
- Unit tests in `packages/cli/src/server.test.ts` and `FilterBar.test.tsx`.

## Verification

`bash scripts/verify.sh`
