import type { FindingsSummary } from '../detectors/types.js';
import type { SessionTotals, Usage } from '../types.js';

/** Static summary download. No session object, transcript or replay data is attached. */
export interface SummaryHtmlResult {
  html: string;
  byteLength: number;
  filename: string;
}

function count(value: number): string {
  return Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString('en-US') : 'N/A';
}

function tokens(usage: Usage): string {
  const values = [
    usage.inputTokens,
    usage.outputTokens,
    usage.cacheReadTokens,
    usage.cacheWriteTokens,
  ];
  return values.every((n) => Number.isSafeInteger(n) && n >= 0)
    ? count(values.reduce((sum, n) => sum + n, 0))
    : 'N/A';
}

function cost(value: number | null, partial: boolean): string {
  if (value === null || !Number.isFinite(value) || value < 0) return 'N/A';
  const amount =
    value > 0 && value < 0.000001
      ? '&lt;$0.000001'
      : value.toLocaleString('en-US', {
          style: 'currency',
          currency: 'USD',
          maximumFractionDigits: 6,
        });
  return partial ? amount + ' (partial)' : amount;
}

/**
 * Renders only fixed labels and validated numeric aggregates. Keep this separate
 * from replay serialization so new transcript fields cannot enter the summary.
 */
export function renderSummaryHtml(
  totals: SessionTotals,
  findings: FindingsSummary,
  detectorErrors: number,
): SummaryHtmlResult {
  const { usage } = totals;
  const { bySeverity } = findings;
  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Session summary · ReplayLens</title>
<style>
:root{--bg:#f5f7fa;--panel:white;--fg:#111827;--muted:#475569;--line:#d9e0ea;--accent:#03628a}
@media screen and (prefers-color-scheme:dark){
  :root{--bg:#0a0b0d;--panel:#111318;--fg:#f1f5f9;--muted:#b3bfd1;--line:#2e3645;--accent:#38bdf8}
}
body{margin:0;background:var(--bg);color:var(--fg);font:1rem/1.5 system-ui,sans-serif}
main{max-width:46rem;margin:auto;padding:clamp(1rem,5vw,3rem)}
header{color:var(--accent);font-weight:700;letter-spacing:.04em}
h1{font-size:clamp(1.6rem,5vw,2.2rem);margin:.15em 0 .6em}
h2{font-size:1.05rem;margin:0 0 .5rem}
section{background:var(--panel);border:1px solid var(--line);border-radius:.75rem;padding:1rem 1.25rem;break-inside:avoid}
article{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(18rem,100%),1fr));gap:1rem}
dl{margin:0}dl div{border-top:1px solid var(--line);display:flex;flex-wrap:wrap;justify-content:space-between;gap:.25rem .75rem;padding:.5rem 0}
dt,p{color:var(--muted)}dd{margin:0;font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
p{font-size:.9rem}
</style></head>
<body><main>
<header>ReplayLens</header>
<h1>Session summary</h1>
${detectorErrors > 0 ? '<p>Some checks failed. Findings may be incomplete.</p>' : ''}
<article>
<section><h2>Session</h2><dl>
<div><dt>Steps</dt><dd>${count(totals.steps)}</dd></div>
<div><dt>Unknown steps</dt><dd>${count(totals.unknownSteps)}</dd></div>
<div><dt>Total tokens</dt><dd>${tokens(usage)}</dd></div>
<div><dt>Estimated cost</dt><dd>${cost(totals.costUsd, totals.hasUnknownModelCost)}</dd></div>
</dl></section>
<section><h2>Token breakdown</h2><dl>
<div><dt>Input</dt><dd>${count(usage.inputTokens)}</dd></div>
<div><dt>Output</dt><dd>${count(usage.outputTokens)}</dd></div>
<div><dt>Cache reads</dt><dd>${count(usage.cacheReadTokens)}</dd></div>
<div><dt>Cache writes</dt><dd>${count(usage.cacheWriteTokens)}</dd></div>
</dl></section>
<section><h2>Findings</h2><dl>
<div><dt>Total findings</dt><dd>${count(findings.totalFindings)}</dd></div>
<div><dt>High</dt><dd>${count(bySeverity.high)}</dd></div>
<div><dt>Warning</dt><dd>${count(bySeverity.warning)}</dd></div>
<div><dt>Info</dt><dd>${count(bySeverity.info)}</dd></div>
</dl></section>
<section><h2>Potential waste</h2><dl>
<div><dt>Flagged tokens</dt><dd>${tokens(findings.wastedTokens)}</dd></div>
<div><dt>Estimated cost</dt><dd>${cost(findings.wastedCostUsd, findings.hasUnknownModelCost)}</dd></div>
</dl><p>Each flagged step counts once. Some flagged work may be necessary.</p></section>
</article>
<p>Estimates are in USD. This summary omits transcripts, file details and session identifiers.</p>
</main></body></html>`;
  return {
    html,
    byteLength: new TextEncoder().encode(html).length,
    filename: 'replaylens-summary.html',
  };
}
