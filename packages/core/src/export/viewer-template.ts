import { createHash } from 'node:crypto';

/**
 * Self-contained offline HTML5 viewer template with embedded CSS and vanilla JS.
 * Zero external resources, zero network requests, strict Content-Security-Policy.
 * Uses incremental inner-container updates so typing in search and dragging the
 * diff slider never drop focus or recreate input elements.
 */

const VIEWER_CSS = `
:root, [data-theme="dark"] {
  --bg-canvas: #0a0b0d;
  --bg-panel: #111318;
  --bg-elevated: #181b22;
  --bg-hover: #1e222b;
  --bg-selected: #132535;
  --border-subtle: #232732;
  --text-primary: #f1f5f9;
  --text-secondary: #a1abbc;
  --text-muted: #94a3b8;
  --accent: #38bdf8;
  --accent-soft: rgba(56, 189, 248, 0.14);
  --sem-success: #4ade80;
  --sem-success-bg: rgba(74, 222, 128, 0.12);
  --sem-warn: #fbbf24;
  --sem-warn-bg: rgba(251, 191, 36, 0.14);
  --sem-error: #f87171;
  --sem-error-bg: rgba(248, 113, 113, 0.14);
}
[data-theme="light"] {
  --bg-canvas: #f8f9fb;
  --bg-panel: #ffffff;
  --bg-elevated: #f1f3f7;
  --bg-hover: #e7ebf2;
  --bg-selected: #e0f2fe;
  --border-subtle: #d5dce6;
  --text-primary: #0f172a;
  --text-secondary: #475569;
  --text-muted: #5b6778;
  --accent: #0369a1;
  --accent-soft: rgba(3, 105, 161, 0.12);
  --sem-success: #056747;
  --sem-success-bg: rgba(4, 120, 87, 0.11);
  --sem-warn: #92400e;
  --sem-warn-bg: rgba(180, 83, 9, 0.11);
  --sem-error: #be123c;
  --sem-error-bg: rgba(190, 18, 60, 0.11);
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; height: 100%; background: var(--bg-canvas); color: var(--text-primary); font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; font-size: 13px; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
.nums { font-variant-numeric: tabular-nums; }
.app { display: flex; flex-direction: column; height: 100vh; height: 100dvh; min-height: 480px; overflow: hidden; }
.topbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 14px; background: var(--bg-panel); border-bottom: 1px solid var(--border-subtle); flex-shrink: 0; }
.brand { display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 13px; min-width: 0; margin: 0; }
.badge { display: inline-flex; align-items: center; padding: 2px 6px; border-radius: 4px; font-size: 11px; border: 1px solid var(--border-subtle); background: var(--bg-elevated); color: var(--text-secondary); white-space: nowrap; }
.badge-warn { background: var(--sem-warn-bg); color: var(--sem-warn); border-color: var(--sem-warn); }
.badge-err { background: var(--sem-error-bg); color: var(--sem-error); border-color: var(--sem-error); }
.badge-accent { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); }
.tabs { display: flex; gap: 4px; flex-shrink: 0; }
.btn { background: var(--bg-canvas); color: var(--text-secondary); border: 1px solid var(--border-subtle); border-radius: 4px; padding: 5px 10px; font-size: 12px; cursor: pointer; white-space: nowrap; }
.btn:hover { color: var(--text-primary); background: var(--bg-hover); }
.btn:disabled { cursor: default; opacity: .5; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.btn.active { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); font-weight: 600; }
.summary { display: flex; flex-wrap: wrap; gap: 16px; padding: 6px 14px; background: var(--bg-elevated); border-bottom: 1px solid var(--border-subtle); font-size: 12px; flex-shrink: 0; }
.notice { padding: 6px 14px; background: var(--sem-warn-bg); color: var(--sem-warn); border-bottom: 1px solid var(--border-subtle); font-size: 11px; flex-shrink: 0; }
.filters { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 8px 14px; background: var(--bg-panel); border-bottom: 1px solid var(--border-subtle); flex-shrink: 0; }
.input { background: var(--bg-canvas); color: var(--text-primary); border: 1px solid var(--border-subtle); border-radius: 4px; padding: 5px 8px; font-size: 12px; min-width: 180px; }
.split { display: flex; flex: 1; min-height: 0; overflow: hidden; }
.left { flex: 1; overflow-y: auto; border-right: 1px solid var(--border-subtle); }
.right { width: 45%; min-width: 320px; overflow-y: auto; padding: 14px; background: var(--bg-panel); }
.row { display: flex; align-items: center; gap: 8px; width: 100%; color: inherit; background: transparent; text-align: left; padding: 6px 12px; border: 0; border-bottom: 1px solid var(--border-subtle); cursor: pointer; font-size: 12px; }
.row:hover { background: var(--bg-hover); }
.row.selected { background: var(--bg-selected); border-left: 2px solid var(--accent); padding-left: 10px; }
.row-summary { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pre { background: var(--bg-canvas); border: 1px solid var(--border-subtle); border-radius: 4px; padding: 10px; overflow-x: auto; white-space: pre-wrap; word-break: break-word; font-size: 11.5px; line-height: 1.5; margin: 6px 0 0; }
.sidebar { width: 240px; border-right: 1px solid var(--border-subtle); background: var(--bg-panel); overflow-y: auto; flex-shrink: 0; }
.diff-line { display: flex; font-size: 11.5px; line-height: 1.45; }
.diff-add { background: var(--sem-success-bg); color: var(--sem-success); }
.diff-del { background: var(--sem-error-bg); color: var(--sem-error); }
.diff-num { width: 42px; text-align: right; padding: 0 6px; color: var(--text-muted); user-select: none; border-right: 1px solid var(--border-subtle); flex-shrink: 0; }
.diff-code { padding: 0 8px; white-space: pre-wrap; word-break: break-all; flex: 1; }
.card { border: 1px solid var(--border-subtle); border-radius: 5px; background: var(--bg-panel); padding: 12px; margin-bottom: 10px; }
.card-high { border-left: 3px solid var(--sem-error); }
.card-warning { border-left: 3px solid var(--sem-warn); }
.card-info { border-left: 3px solid var(--accent); }
.muted { color: var(--text-muted); }
.sec { color: var(--text-secondary); }
.right, .card, .summary, #al-diff-body { overflow-wrap: anywhere; }
@media (max-width: 820px) {
  .split { flex-direction: column; }
  .right { min-width: 0; width: 100%; height: 45%; border-top: 1px solid var(--border-subtle); }
  .sidebar { width: 100%; max-height: 30%; border-bottom: 1px solid var(--border-subtle); }
  .topbar { align-items: stretch; gap: 6px; flex-direction: column; }
  .summary, .filters, .topbar, .notice { padding: 6px 8px; }
  .summary { gap: 4px 10px; }
  .tabs .btn { flex: 1; padding: 6px 4px; }
  .input { flex: 1; min-width: 110px; }
  .row { gap: 4px; padding-inline: 6px; }
  .row.selected { padding-left: 4px; }
  .badge { font-size: 10px; }
}
`.trim();

const VIEWER_JS = `
(function () {
  var dataEl = document.getElementById('replaylens-data');
  if (!dataEl) return;
  var DATA = JSON.parse(dataEl.textContent || '{}');
  var state = {
    theme: 'dark',
    tab: 'timeline',
    mountedTab: null,
    query: '',
    kind: '',
    errorsOnly: false,
    findingsOnly: false,
    selectedStepId: DATA.steps && DATA.steps[0] ? DATA.steps[0].id : null,
    showRaw: false,
    expandedOutputs: Object.create(null),
    diffFile: DATA.mutations && DATA.mutations[0] ? DATA.mutations[0].filePath : (DATA.files && DATA.files[0]) || null,
    diffStepIndex: DATA.mutations && DATA.mutations[0] ? DATA.mutations[0].stepIndex : Math.max(0, (DATA.steps ? DATA.steps.length : 1) - 1),
    diffMode: 'previous'
  };

  var findingByStep = Object.create(null);
  var stepIndexById = Object.create(null);
  (DATA.steps || []).forEach(function (s) { stepIndexById[s.id] = s.index; });
  ((DATA.findingsReport && DATA.findingsReport.findings) || []).forEach(function (f) {
    (f.stepIds || []).forEach(function (sid) {
      var prev = findingByStep[sid];
      var rank = { high: 3, warning: 2, info: 1 };
      if (!prev || rank[f.severity] > rank[prev]) findingByStep[sid] = f.severity;
    });
  });

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function sumTok(u) {
    if (!u) return 0;
    return (u.inputTokens || 0) + (u.outputTokens || 0) + (u.cacheReadTokens || 0) + (u.cacheWriteTokens || 0);
  }
  function fmtTok(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e4) return (n / 1e3).toFixed(1) + 'k';
    if (n >= 1e3) return (n / 1e3).toFixed(2) + 'k';
    return String(n);
  }
  function fmtCost(c, unknown) {
    if (c == null) return 'N/A';
    var base = c === 0 ? '$0.00' : c < 0.01 ? '$' + c.toFixed(4) : '$' + c.toFixed(2);
    return unknown ? base + '+' : base;
  }
  function filteredSteps() {
    var q = state.query.trim().toLowerCase();
    return (DATA.steps || []).filter(function (s) {
      if (state.kind && s.kind !== state.kind) return false;
      if (state.errorsOnly && !s.isError) return false;
      if (state.findingsOnly && !findingByStep[s.id]) return false;
      if (q) {
        var hay = [s.summary, s.filePath, s.command, s.text, s.output].join('\\n').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }
  function getSnapshot(fp, idx) {
    var list = DATA.fileSnapshots && DATA.fileSnapshots[fp];
    if (!Array.isArray(list)) return { omitted: !!(DATA.exportMeta && DATA.exportMeta.budgetEnforced) };
    var low = 0;
    var high = list.length;
    while (low < high) {
      var mid = Math.floor((low + high) / 2);
      if (list[mid].stepIndex <= idx) low = mid + 1;
      else high = mid;
    }
    return { latest: list[low - 1] || null, first: list[0] || null };
  }

  // Keep DOM work bounded while making every matching step reachable.
  var pageSize = 100;
  var pageStart = -1;
  var matches = [];
  var selectedIndex = -1;

  function updateTimelineContent() {
    matches = filteredSteps();
    pageStart = -1;
    setPressed('al-err', state.errorsOnly);
    setPressed('al-find', state.findingsOnly);
    var idx = matches.findIndex(function (s) { return s.id === state.selectedStepId; });
    selectStep(Math.max(idx, 0), false);
  }

  function setPressed(id, pressed) {
    var btn = document.getElementById(id);
    btn.classList.toggle('active', pressed);
    btn.setAttribute('aria-pressed', String(pressed));
  }

  function renderPage(listEl, start) {
    pageStart = start;
    var end = Math.min(matches.length, start + pageSize);
    var paged = matches.length > pageSize;
    var count = paged ? (start + 1) + '–' + end + ' of ' + matches.length : matches.length + ' / ' + DATA.steps.length;
    document.getElementById('al-count').textContent = count + ' steps';
    var prev = document.getElementById('al-prev');
    var next = document.getElementById('al-next');
    prev.hidden = next.hidden = !paged;
    prev.disabled = start === 0;
    next.disabled = end === matches.length;

    var rowsHtml = '';
    for (var i = start; i < end; i++) {
      var s = matches[i];
      var sev = findingByStep[s.id];
      rowsHtml += '<button class="row" tabindex="-1" data-step="' + esc(s.id) + '" data-index="' + i + '">';
      rowsHtml += '<span class="muted mono nums" style="width:42px">#' + s.index + '</span>';
      rowsHtml += '<span class="badge mono">' + esc(s.kind) + '</span>';
      rowsHtml += '<span class="row-summary mono">' + esc(s.summary) + '</span>';
      if (s.isError) rowsHtml += '<span class="badge badge-err mono">err</span>';
      if (sev) rowsHtml += '<span class="badge ' + (sev === 'high' ? 'badge-err' : 'badge-warn') + ' mono">' + esc(sev) + '</span>';
      if (s.costUsd != null) rowsHtml += '<span class="sec mono nums">' + fmtCost(s.costUsd) + '</span>';
      rowsHtml += '</button>';
    }
    listEl.innerHTML = rowsHtml || '<div style="padding:24px;text-align:center" class="sec">No steps match current filters.</div>';
    listEl.scrollTop = 0;
  }

  function selectStep(index, focus) {
    var listEl = document.getElementById('al-list');
    var sel = matches[index] || null;
    selectedIndex = sel ? index : -1;
    state.selectedStepId = sel ? sel.id : null;
    var start = Math.floor(index / pageSize) * pageSize;
    if (pageStart !== start) renderPage(listEl, start);
    var previous = listEl.querySelector('.selected');
    if (previous) {
      previous.classList.remove('selected');
      previous.removeAttribute('aria-current');
      previous.tabIndex = -1;
    }
    if (sel) {
      var row = listEl.children[index - pageStart];
      row.classList.add('selected');
      row.setAttribute('aria-current', 'step');
      row.tabIndex = 0;
      if (focus) row.focus({ preventScroll: true });
      if (row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
    }
    document.getElementById('al-detail').scrollTop = 0;
    renderDetail(sel);
  }

  function renderDetail(sel) {
    var detailEl = document.getElementById('al-detail');
    if (!detailEl) return;
    if (!sel) {
      detailEl.innerHTML = '<div class="muted">Select a step to inspect its payload.</div>';
      return;
    }
    var html = '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px">';
    html += '<div><span class="badge badge-accent mono">#' + sel.index + ' ' + esc(sel.kind) + '</span> <strong class="mono">' + esc(sel.toolName || '') + '</strong></div>';
    html += '<button id="al-raw-toggle" class="btn mono">' + (state.showRaw ? 'Overview' : 'Raw JSON') + '</button></div>';
    html += '<div class="mono" style="margin-bottom:8px;font-weight:600">' + esc(sel.summary) + '</div>';
    html += '<div class="sec mono nums" style="font-size:11px;margin-bottom:10px">';
    if (sel.filePath) html += 'file: ' + esc(sel.filePath) + ' &nbsp; ';
    if (sel.command) html += 'cmd: ' + esc(sel.command) + ' &nbsp; ';
    if (sel.usage) html += 'tokens: ' + fmtTok(sumTok(sel.usage)) + ' &nbsp; ';
    html += 'cost: ' + fmtCost(sel.costUsd) + '</div>';

    if (state.showRaw) {
      html += sel.raw === undefined
        ? '<p class="sec">Raw JSON was omitted from this replay. Open the original session to inspect it.</p>'
        : '<pre class="pre mono">' + esc(JSON.stringify(sel.raw, null, 2)) + '</pre>';
    } else {
      if (sel.text) {
        html += '<div class="muted mono" style="font-size:11px">TEXT</div><pre class="pre mono">' + esc(sel.text) + '</pre>';
      }
      if (sel.input !== undefined) {
        html += '<div class="muted mono" style="font-size:11px;margin-top:10px">INPUT</div><pre class="pre mono">' + esc(JSON.stringify(sel.input, null, 2)) + '</pre>';
      }
      if (sel.output) {
        var isLong = sel.output.length > 1200;
        var expanded = !!state.expandedOutputs[sel.id];
        var body = isLong && !expanded ? sel.output.slice(0, 1200) + '\\n... (collapsed)' : sel.output;
        html += '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px"><span class="muted mono" style="font-size:11px">OUTPUT</span>';
        if (isLong) html += '<button id="al-expand" class="btn mono">' + (expanded ? 'Collapse' : 'Expand full output') + '</button>';
        html += '</div><pre class="pre mono">' + esc(body) + '</pre>';
      }
    }
    detailEl.innerHTML = html;

    var rawEl = document.getElementById('al-raw-toggle');
    if (rawEl) rawEl.addEventListener('click', function () {
      state.showRaw = !state.showRaw;
      renderDetail(sel);
      document.getElementById('al-raw-toggle').focus();
    });
    var expEl = document.getElementById('al-expand');
    if (expEl) expEl.addEventListener('click', function () {
      state.expandedOutputs[sel.id] = !state.expandedOutputs[sel.id];
      renderDetail(sel);
      document.getElementById('al-expand').focus();
    });
  }

  function mountTimeline(root) {
    var kinds = Array.from(new Set((DATA.steps || []).map(function (s) { return s.kind; }))).sort();
    var html = '<div class="filters">';
    html += '<input id="al-search" type="search" aria-label="Search steps" class="input mono" placeholder="Search steps..." value="' + esc(state.query) + '">';
    html += '<select id="al-kind" aria-label="Step kind" class="input mono"><option value="">All kinds</option>';
    kinds.forEach(function (k) {
      html += '<option value="' + esc(k) + '"' + (state.kind === k ? ' selected' : '') + '>' + esc(k) + '</option>';
    });
    html += '</select>';
    html += '<button id="al-err" class="btn">Errors only</button>';
    html += '<button id="al-find" class="btn">Findings only</button>';
    html += '<span id="al-count" role="status" class="muted mono nums" style="margin-left:auto"></span>';
    html += '<button id="al-prev" class="btn" aria-label="Previous page">Previous</button>';
    html += '<button id="al-next" class="btn" aria-label="Next page">Next</button>';
    html += '</div>';
    html += '<div class="split"><div class="left" id="al-list"></div><div class="right" id="al-detail"></div></div>';
    root.innerHTML = html;

    document.getElementById('al-list').addEventListener('click', function (e) {
      var row = e.target.closest('[data-index]');
      if (row) selectStep(Number(row.dataset.index), true);
    });
    document.getElementById('al-prev').addEventListener('click', function () { selectStep(pageStart - pageSize, true); });
    document.getElementById('al-next').addEventListener('click', function () { selectStep(pageStart + pageSize, true); });
    var searchEl = document.getElementById('al-search');
    if (searchEl) searchEl.addEventListener('input', function (e) { state.query = e.target.value; updateTimelineContent(); });
    var kindEl = document.getElementById('al-kind');
    if (kindEl) kindEl.addEventListener('change', function (e) { state.kind = e.target.value; updateTimelineContent(); });
    var errEl = document.getElementById('al-err');
    if (errEl) errEl.addEventListener('click', function () { state.errorsOnly = !state.errorsOnly; updateTimelineContent(); });
    var findEl = document.getElementById('al-find');
    if (findEl) findEl.addEventListener('click', function () { state.findingsOnly = !state.findingsOnly; updateTimelineContent(); });

    updateTimelineContent();
  }

  function updateDiffContent() {
    var maxStep = Math.max(0, (DATA.steps ? DATA.steps.length : 1) - 1);
    var labelEl = document.getElementById('al-step-label');
    if (labelEl) labelEl.textContent = 'Step #' + state.diffStepIndex + ' / ' + maxStep;
    var sliderEl = document.getElementById('al-slider');
    if (sliderEl && Number(sliderEl.value) !== state.diffStepIndex) sliderEl.value = String(state.diffStepIndex);
    setPressed('al-mode-prev', state.diffMode === 'previous');
    setPressed('al-mode-start', state.diffMode === 'session_start');

    document.querySelectorAll('[data-file]').forEach(function (el) {
      var fp = el.getAttribute('data-file');
      el.classList.toggle('selected', fp === state.diffFile);
      el.setAttribute('aria-pressed', String(fp === state.diffFile));
    });

    var bodyEl = document.getElementById('al-diff-body');
    if (!bodyEl || !state.diffFile) return;

    var res = getSnapshot(state.diffFile, state.diffStepIndex);
    var snap = res.latest;
    var activeDiff = snap ? (state.diffMode === 'previous' ? snap.diffVsPrevious : snap.diffVsSessionStart) : null;

    var html = '';
    if (res.omitted) {
      html = '<p class="sec">File snapshots were omitted to meet the export budget. Export again with a larger size limit to inspect the diff.</p>';
    } else if (!snap) {
      var msg = res.first && res.first.status === 'created'
        ? 'File did not exist at step #' + state.diffStepIndex + '. Scrub forward to step #' + res.first.stepIndex + ' to see it created.'
        : 'No recorded changes before step #' + state.diffStepIndex + '. Scrub forward to inspect mutations.';
      html = '<div class="sec">' + msg + '</div>';
    } else {
      html += '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap">';
      html += '<strong class="mono">' + esc(snap.filePath) + '</strong>';
      html += '<span class="badge mono">' + esc(snap.status) + '</span>';
      if (snap.partial) html += '<span class="badge badge-warn mono">Partial</span>';
      if (snap.isBinary) html += '<span class="badge mono">Binary</span>';
      if (activeDiff) html += '<span class="mono nums" style="margin-left:auto"><span style="color:var(--sem-success)">+' + activeDiff.additions + '</span> <span style="color:var(--sem-error)">-' + activeDiff.deletions + '</span></span>';
      html += '</div>';

      if (snap.partial) {
        html += '<div class="notice" style="margin-bottom:10px;border:1px solid var(--sem-warn);border-radius:4px">Partial reconstruction: ' + esc(snap.partialReason || 'Base file content was not recorded prior to this edit.') + '</div>';
        (snap.recordedPatch || []).forEach(function (h) {
          html += '<pre class="pre mono">@@ -' + h.oldStart + ',' + h.oldLines + ' +' + h.newStart + ',' + h.newLines + ' @@\\n' + esc((h.lines || []).join('\\n')) + '</pre>';
        });
      } else if (snap.isBinary) {
        html += '<div class="sec">Binary file — text diff unavailable.</div>';
      } else if (activeDiff && activeDiff.hunks && activeDiff.hunks.length > 0) {
        html += '<div style="border:1px solid var(--border-subtle);border-radius:4px;overflow:hidden">';
        activeDiff.hunks.forEach(function (h) {
          html += '<div class="mono" style="padding:4px 10px;background:var(--accent-soft);color:var(--accent);font-size:11px">@@ -' + h.oldStart + ',' + h.oldLines + ' +' + h.newStart + ',' + h.newLines + ' @@</div>';
          (h.lines || []).forEach(function (l) {
            var cls = l.type === 'add' ? 'diff-add' : l.type === 'delete' ? 'diff-del' : '';
            var pfx = l.type === 'add' ? '+' : l.type === 'delete' ? '-' : ' ';
            html += '<div class="diff-line mono ' + cls + '"><span class="diff-num nums">' + (l.oldLineNumber == null ? '' : l.oldLineNumber) + '</span><span class="diff-num nums">' + (l.newLineNumber == null ? '' : l.newLineNumber) + '</span><span class="diff-code">' + pfx + ' ' + esc(l.content) + '</span></div>';
          });
        });
        html += '</div>';
      } else {
        html += '<div class="sec">No changes in this comparison window.</div>';
      }
    }
    bodyEl.innerHTML = html;
  }

  function mountDiff(root) {
    var files = DATA.files || [];
    if (files.length === 0) {
      root.innerHTML = '<div style="padding:32px;text-align:center" class="sec">No file snapshots recorded in this session.</div>';
      return;
    }
    if (!state.diffFile) state.diffFile = files[0];
    var maxStep = Math.max(0, (DATA.steps ? DATA.steps.length : 1) - 1);

    var html = '<div class="filters">';
    html += '<input id="al-slider" type="range" aria-label="File history step" min="0" max="' + maxStep + '" value="' + state.diffStepIndex + '" style="flex:1">';
    html += '<span id="al-step-label" class="mono nums">Step #' + state.diffStepIndex + ' / ' + maxStep + '</span>';
    html += '<button id="al-mode-prev" class="btn">vs. Previous Step</button>';
    html += '<button id="al-mode-start" class="btn">vs. Session Start</button>';
    html += '</div>';

    html += '<div class="split"><div class="sidebar">';
    files.forEach(function (fp) {
      html += '<button class="row mono" data-file="' + esc(fp) + '" title="' + esc(fp) + '"><span class="row-summary">' + esc(fp) + '</span></button>';
    });
    html += '</div><div id="al-diff-body" class="left" tabindex="0" role="region" aria-label="File comparison" style="padding:14px;border-right:none"></div></div>';
    root.innerHTML = html;

    var slider = document.getElementById('al-slider');
    if (slider) slider.addEventListener('input', function (e) { state.diffStepIndex = parseInt(e.target.value, 10) || 0; updateDiffContent(); });
    var mp = document.getElementById('al-mode-prev');
    if (mp) mp.addEventListener('click', function () { state.diffMode = 'previous'; updateDiffContent(); });
    var ms = document.getElementById('al-mode-start');
    if (ms) ms.addEventListener('click', function () { state.diffMode = 'session_start'; updateDiffContent(); });
    root.querySelectorAll('[data-file]').forEach(function (el) {
      el.addEventListener('click', function () {
        state.diffFile = el.getAttribute('data-file');
        var muts = (DATA.mutations || []).filter(function (m) { return m.filePath === state.diffFile; });
        if (muts.length > 0) state.diffStepIndex = muts[muts.length - 1].stepIndex;
        updateDiffContent();
      });
    });

    updateDiffContent();
  }

  function mountFindings(root) {
    var report = DATA.findingsReport || { findings: [], summary: { totalFindings: 0 } };
    var findings = report.findings || [];
    if (findings.length === 0) {
      root.innerHTML = '<div style="padding:32px;text-align:center" class="sec">No waste findings detected in this session.</div>';
      return;
    }
    var html = '<div style="padding:14px;overflow-y:auto;flex:1"><div style="max-width:960px;margin:0 auto">';
    findings.forEach(function (f) {
      html += '<div class="card card-' + esc(f.severity) + '">';
      html += '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center">';
      html += '<div><strong>' + esc(f.title) + '</strong> <span class="badge mono">' + esc(f.detectorId) + '</span></div>';
      html += '<span class="mono nums sec">' + fmtTok(sumTok(f.wastedTokens)) + ' tok · ' + fmtCost(f.wastedCostUsd) + '</span>';
      html += '</div>';
      html += '<p class="sec" style="margin:6px 0 8px">' + esc(f.description) + '</p>';
      html += '<div style="display:flex;flex-wrap:wrap;gap:4px">';
      (f.stepIds || []).slice(0, 12).forEach(function (sid) {
        var idx = stepIndexById[sid];
        html += '<button class="btn mono nums" data-jump="' + esc(sid) + '">#' + (idx != null ? idx : esc(sid)) + '</button>';
      });
      html += '</div></div>';
    });
    html += '</div></div>';
    root.innerHTML = html;

    root.querySelectorAll('[data-jump]').forEach(function (el) {
      el.addEventListener('click', function () {
        state.query = '';
        state.kind = '';
        state.errorsOnly = false;
        state.findingsOnly = false;
        state.selectedStepId = el.getAttribute('data-jump');
        state.tab = 'timeline';
        state.mountedTab = null;
        renderChromeAndTab();
        var target = document.querySelector('[data-step].selected');
        if (target) target.focus();
      });
    });
  }

  function renderChromeAndTab() {
    document.documentElement.setAttribute('data-theme', state.theme);
    var sess = DATA.session || { id: 'session', totals: { steps: 0, usage: {}, costUsd: null } };
    var meta = DATA.exportMeta || {};
    var sum = (DATA.findingsReport && DATA.findingsReport.summary) || { totalFindings: 0, wastedCostUsd: null };

    var top = document.getElementById('al-top');
    top.innerHTML =
      '<h1 class="brand">ReplayLens <span class="badge mono">Offline Replay</span> <span class="sec mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(sess.title || sess.id) + '</span></h1>' +
      '<div class="tabs">' +
        '<button class="btn' + (state.tab === 'timeline' ? ' active' : '') + '" data-tab="timeline">Timeline</button>' +
        '<button class="btn' + (state.tab === 'diff' ? ' active' : '') + '" data-tab="diff">Diff</button>' +
        '<button class="btn' + (state.tab === 'findings' ? ' active' : '') + '" data-tab="findings">Findings (' + (sum.totalFindings || 0) + ')</button>' +
        '<button id="al-theme" class="btn mono">' + (state.theme === 'dark' ? 'Light' : 'Dark') + '</button>' +
      '</div>';

    var summaryEl = document.getElementById('al-summary');
    summaryEl.innerHTML =
      '<span class="mono nums"><span class="muted">project</span> ' + esc(sess.projectName || '') + '</span>' +
      '<span class="mono nums"><span class="muted">steps</span> ' + (sess.totals ? sess.totals.steps : 0) + '</span>' +
      '<span class="mono nums"><span class="muted">tokens</span> ' + fmtTok(sumTok(sess.totals && sess.totals.usage)) + '</span>' +
      '<span class="mono nums"><span class="muted">cost</span> ' + fmtCost(sess.totals && sess.totals.costUsd, sess.totals && sess.totals.hasUnknownModelCost) + '</span>' +
      (sum.totalFindings > 0 ? '<span class="mono nums" style="color:var(--sem-warn)">' + sum.totalFindings + ' findings · est. waste ' + fmtCost(sum.wastedCostUsd, sum.hasUnknownModelCost) + '</span>' : '');

    var noticeEl = document.getElementById('al-notice');
    var notices = [];
    var masking = [];
    if (meta.redactedPaths) masking.push('local paths');
    if (meta.redactedSecrets) masking.push('common credentials');
    notices.push(masking.length ? 'Masking applied to ' + masking.join(' and ') + '. Sensitive content may remain.' : 'Original paths included. Review the content before sharing.');
    if (meta.truncatedStepsCount > 0 || meta.strippedRawCount > 0 || meta.budgetEnforced) {
      var trimmed = meta.truncatedStepsCount || 0;
      var omitted = meta.strippedRawCount || 0;
      notices.push('Export size limit applied. ' + trimmed + ' step ' + (trimmed === 1 ? 'output' : 'outputs') + ' shortened, ' + omitted + ' raw ' + (omitted === 1 ? 'record' : 'records') + ' omitted.');
    }
    noticeEl.style.display = notices.length > 0 ? 'block' : 'none';
    noticeEl.textContent = notices.join(' ');

    top.querySelectorAll('[data-tab]').forEach(function (el) {
      el.setAttribute('aria-pressed', String(el.dataset.tab === state.tab));
      el.addEventListener('click', function () {
        state.tab = el.dataset.tab;
        renderChromeAndTab();
        top.querySelector('[aria-pressed="true"]').focus();
      });
    });
    var themeBtn = document.getElementById('al-theme');
    if (themeBtn) themeBtn.addEventListener('click', function () {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', state.theme);
      themeBtn.textContent = state.theme === 'dark' ? 'Light' : 'Dark';
    });

    var main = document.getElementById('al-main');
    if (state.mountedTab !== state.tab) {
      state.mountedTab = state.tab;
      if (state.tab === 'timeline') mountTimeline(main);
      else if (state.tab === 'diff') mountDiff(main);
      else mountFindings(main);
    }
  }

  window.addEventListener('keydown', function (e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    if (state.tab !== 'timeline' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === '/') {
      e.preventDefault();
      document.getElementById('al-search').focus();
      return;
    }
    if (!matches.length) return;
    var next = selectedIndex;
    if (e.key === 'j' || e.key === 'ArrowDown') next++;
    else if (e.key === 'k' || e.key === 'ArrowUp') next--;
    else if (e.key === 'g') next = 0;
    else if (e.key === 'G') next = matches.length - 1;
    else return;
    e.preventDefault();
    if (next >= 0 && next < matches.length) selectStep(next, true);
  });

  renderChromeAndTab();
})();
`.trim();

const VIEWER_SCRIPT_HASH = createHash('sha256').update(VIEWER_JS).digest('base64');

/**
 * Serializes arbitrary data as JSON safe for embedding inside an HTML `<script>` tag.
 * Escapes `<`, `>`, `&`, U+2028, and U+2029 so `</script>` sequences can never break out.
 */
export function serializeSafeJsonForHtml(data: unknown): string {
  return escapeJsonForHtml(JSON.stringify(data));
}

/** Escapes already serialized JSON for embedding and HTML byte-budget measurement. */
export function escapeJsonForHtml(json: string): string {
  return json
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Renders the self-contained offline HTML5 replay document for a serialized bundle.
 */
export function renderOfflineViewerHtml(title: string, serializedJson: string): string {
  return [
    '<!doctype html>',
    '<html lang="en" data-theme="dark">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${VIEWER_SCRIPT_HASH}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';">`,
    `<title>ReplayLens Replay — ${escapeHtmlText(title)}</title>`,
    `<style>${VIEWER_CSS}</style>`,
    '</head>',
    '<body>',
    '<div class="app">',
    '<header id="al-top" class="topbar"></header>',
    '<section id="al-summary" class="summary" aria-label="Session summary"></section>',
    '<aside id="al-notice" class="notice" aria-label="Export details" style="display:none"></aside>',
    '<main id="al-main" style="display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden"></main>',
    '</div>',
    `<script id="replaylens-data" type="application/json">${serializedJson}</script>`,
    `<script>${VIEWER_JS}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** Measures the static HTML shell byte overhead without the embedded JSON payload. */
export function getViewerTemplateOverheadBytes(title: string): number {
  const shell = renderOfflineViewerHtml(title, '');
  return typeof Buffer !== 'undefined'
    ? Buffer.byteLength(shell, 'utf8')
    : new TextEncoder().encode(shell).byteLength;
}
