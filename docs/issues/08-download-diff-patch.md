# Add Download `.patch` Button in Diff Scrubber

**Labels:** `good first issue`, `web-ui`

## Goal

Add a compact "Download `.patch`" button in the Diff Scrubber header that exports the currently viewed file diff (`vs. Previous Step` or `vs. Session Start`) as a standard unified `.patch` file.

## Context & Files

- `packages/web/src/components/DiffViewer.tsx`
- `packages/web/src/components/DiffScrubber.test.tsx`

## Acceptance Criteria

- Clicking generates a standard unified diff (`--- a/<path>` / `+++ b/<path>` + hunks) via `Blob` + `URL.createObjectURL` with zero network calls.
- Works for both full structured diffs and partial recorded patches; disabled or hidden for binary or unchanged states.
- Revokes the object URL cleanly after triggering download.

## Verification

`bash scripts/verify.sh`
