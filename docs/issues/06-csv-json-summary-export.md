# Add JSON and CSV Export for Session Cost Summaries

**Labels:** `good first issue`, `cli`

## Goal

Add a `--format json|csv` option (or `replaylens summary --dir ... --format csv`) so users can pipe per-session token, cost, and waste numbers into spreadsheets or shell scripts.

## Context & Files

- `packages/cli/src/cli.ts`
- `packages/cli/src/session-store.ts`
- `packages/cli/src/cli.test.ts`

## Acceptance Criteria

- Outputs deterministic columns: `session_id,project,started_at,steps,input_tokens,output_tokens,cache_read_tokens,cost_usd,findings,wasted_cost_usd`.
- Unknown costs serialize as empty cell in CSV and `null` in JSON (never `0`).
- Zero new runtime dependencies.

## Verification

`bash scripts/verify.sh`
