# Add Model Pricing Override Helper Command

**Labels:** `good first issue`, `cli`, `pricing`

## Goal

Add `replaylens pricing --print` to print the built-in `pricing.json` table to stdout so users can redirect it (`> my-pricing.json`), edit rates, and pass `--pricing my-pricing.json`.

## Context & Files

- `packages/core/src/pricing/calculator.ts` (`getDefaultPricingTable`)
- `packages/cli/src/cli.ts`
- `packages/cli/src/cli.test.ts`

## Acceptance Criteria

- `replaylens pricing --print` prints valid formatted JSON matching `PricingTable` schema and exits `0`.
- Documented in `formatHelpText()` and `README.md`.
- Unit test verifies round-tripping output through `parsePricingTable`.

## Verification

`bash scripts/verify.sh`
