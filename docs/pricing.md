# Estimating session cost

ReplayLens uses recorded token counts and local USD rates per million tokens. It makes no price lookups while reading a session. A cost is an estimate of equivalent API usage. Subscription charges, priority service, batch discounts, server tools, regional pricing, different cache lifetimes and contract rates can change an invoice.

## Inspect or override rates

```bash
replaylens pricing --print > pricing.json
replaylens check --demo --pricing pricing.json --json
replaylens --pricing pricing.json
```

The first command writes the complete built-in table to standard output. Edit that copy, or save just the models you want to add or replace. Use UTF-8 JSON. The loader accepts a UTF-8 byte order mark.

```json
{
  "currency": "USD",
  "models": {
    "my-model": {
      "inputPerMillion": 2,
      "outputPerMillion": 8,
      "cacheReadPerMillion": 0.2,
      "cacheWritePerMillion": 2.5,
      "longContext": {
        "aboveInputTokens": 200000,
        "inputPerMillion": 4,
        "outputPerMillion": 12,
        "cacheReadPerMillion": 0.4,
        "cacheWritePerMillion": 5
      }
    }
  }
}
```

All four rates are required and must be finite and nonnegative. The `longContext` object is optional. When the recorded input, cache reads and cache writes together **exceed** the threshold, the higher tier applies to the entire usage record. At the threshold the base tier still applies. Each override replaces the whole model entry, including any existing tier.

## How to read the estimate

- Each token count is multiplied by its matching rate. ReplayLens adds the four products and divides by one million. For the example above, 1,000 uncached input tokens and 500 output tokens cost $0.006.
- Codex cached input is deducted from its total input before pricing. Claude usage shared across multiple content blocks is counted once.
- The lookup tries an exact key, a normalized provider name, then a recognized dated snapshot or provider version. A new variant of a built-in model needs its own rate. Custom model families also match the longest hyphen-delimited prefix.
- An unpriced usage record returns `null`. When some models are known, the session reports the known subtotal and sets `hasUnknownModelCost`. A session with no billable usage can legitimately cost zero.
- Estimates depend on how the agent groups usage into records. Incomplete or combined records can change context-tier selection. To reproduce a historical estimate, save the printed table with your private report.

## Sources

The [bundled table](../packages/core/src/pricing/pricing.json) records its revision date in `updatedAt`. Claude rates use [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing) and [model IDs](https://platform.claude.com/docs/en/models/overview). OpenAI rates use [API pricing](https://developers.openai.com/api/docs/pricing) and the individual model cards, including [GPT-5.4](https://developers.openai.com/api/docs/models/gpt-5.4) and [GPT-5.3-Codex](https://developers.openai.com/api/docs/models/gpt-5.3-codex). Where a cache write has several retention options, the estimate uses the short-lived rate. Older models keep their listed rates for historical sessions.
