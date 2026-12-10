# Add Side-by-Side Diff View Toggle in Diff Scrubber

**Labels:** `good first issue`, `web-ui`

## Goal

Allow switching the Diff Scrubber between unified diff (current default) and split side-by-side diff view on wide screens (>= 1024px).

## Context & Files

- `packages/web/src/components/DiffViewer.tsx`
- `packages/web/src/components/DiffScrubber.tsx`
- `packages/web/src/components/DiffScrubber.test.tsx`

## Acceptance Criteria

- Toggle button switches cleanly between `Unified` and `Split` modes with `aria-pressed`.
- Line numbers stay aligned in `tabular-nums` monospace; `Partial` and `Binary` states remain unchanged.
- Tested in `DiffScrubber.test.tsx`.

## Verification

`bash scripts/verify.sh`
