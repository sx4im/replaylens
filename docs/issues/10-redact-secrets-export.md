# Add Secret-Pattern Redaction Option (`--redact-secrets`) to HTML Export

**Implemented in v0.3.0. See [export privacy and limits](../export-budget.md).**

## Goal

Extend `packages/core/src/export/redact.ts` and `replaylens export` with an optional `--redact-secrets` flag that masks common token patterns (AWS keys `AKIA...`, GitHub tokens `ghp_...`, OpenAI/Anthropic keys `sk-...`, Bearer headers) with `<REDACTED_SECRET>`.

## Context & Files

- `packages/core/src/export/redact.ts` & `redact.test.ts`
- `packages/core/src/export/html-export.ts`
- `packages/cli/src/cli.ts` & `export-cmd.ts`

## Acceptance Criteria

- `--redact-secrets` masks common credential patterns across step outputs, commands, inputs, and raw JSON.
- Explicitly documented as best-effort (never replaces manual review before sharing).
- Unit tests verify masking with synthetic fake keys and zero false negatives on standard token formats.

## Verification

`bash scripts/verify.sh && pnpm run test:coverage`
