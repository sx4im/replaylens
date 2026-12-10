# Add Waste Detector: Unnecessary Broad Grep/Glob Scans

**Labels:** `good first issue`, `detector`

## Goal

Add a new `WasteDetector` that flags repeated identical or near-identical `search` steps (Grep/Glob) returning empty results or scanning the entire repo 3+ times without narrowing the pattern.

## Context & Files

- Reference `packages/core/src/detectors/repeated-read.ts` and `failing-command.ts`.
- Create `packages/core/src/detectors/redundant-search.ts` and `redundant-search.test.ts`.
- Export from `packages/core/src/detectors/index.ts` and add to `DEFAULT_DETECTORS`.

## Acceptance Criteria

- Deterministic `Finding` IDs and structured `evidence` (`pattern`, `count`, `stepIds`).
- Unit tests cover repeated empty searches, narrowed searches (no false positive), and severity thresholds (`warning` 3–4, `high` >= 5).

## Verification

`bash scripts/verify.sh && pnpm run test:coverage`
