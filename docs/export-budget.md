# Export Size Budget and Truncation Policy

ReplayLens exports a session as a single self-contained `.html` file (`replaylens export <session> --out replay.html`). Because coding-agent logs can reach tens or hundreds of megabytes, exports enforce deterministic size caps so generated files stay fast to open in any browser and easy to attach to PRs or bug reports.

## Default Limits

| Setting                       | Default                 | CLI Flag                 |
| ----------------------------- | ----------------------- | ------------------------ |
| Per-step text/output cap      | 16 KB (`16384` bytes)   | `--max-output-bytes <n>` |
| Total HTML export size budget | 5 MiB (`5242880` bytes) | `--max-export-mb <n>`    |

## Progressive Escalation Stages

When serializing an export bundle (`enforceExportBudget` in `packages/core/src/export/truncate.ts`), ReplayLens applies truncation in four ordered stages and stops as soon as the output fits within the budget:

1. **Per-step string cap (`--max-output-bytes`):** Truncates `step.output`, `step.text`, `step.fileRead.content`, and `step.fileChange.content` / `originalFile` on clean UTF-8 boundaries and appends:
   `[truncated by ReplayLens export: showing <X> of <Y> bytes]`
2. **Raw payload stripping:** If total size still exceeds the budget, replaces `step.raw` on non-`unknown` steps with `{ "_truncated": true, "reason": "Raw payload omitted to stay within ReplayLens export size budget" }`. (`unknown` steps preserve their raw payload as long as possible.)
3. **Progressive tightening & diff hunk capping:** Halves the per-step string cap down to 1 KB and caps embedded diff hunks to 40 lines per hunk with an inline truncation marker.
4. **Extreme-session compaction:** Truncates oversized `step.input` objects and non-essential snapshot bodies so the final UTF-8 HTML file stays strictly within `--max-export-mb`.

## Transparency in the Offline Viewer

Every export records `exportMeta` (`truncatedStepsCount`, `strippedRawCount`, `budgetEnforced`, `redactedPaths`). When any truncation occurred, the offline HTML viewer renders a visible banner at the top of the replay explaining how many steps were truncated or had raw JSON omitted.
