import { stat } from 'node:fs/promises';
import {
  buildFileTimeline,
  compareSeverity,
  CORE_VERSION,
  DEFAULT_DETECTORS,
  exportSessionToHtml,
  getDefaultPricingTable,
  getFileStateAtStep,
  loadPricingTable,
  readLineAtByteOffset,
  renderSummaryHtml,
  runDetectors,
  summarizeSession,
  type FileTimeline,
  type FindingsReport,
  type FindingSeverity,
  type ParsedSessionMetadata,
  type PricingTable,
  type ReconstructedFileState,
  type Session,
  type SessionRef,
  type Step,
  type StepKind,
  type SummaryHtmlResult,
  type Usage,
} from '@replaylens/core';
import { discoverSessionRefs, streamSessionWithAdapter } from './session-resolver.js';

/** Compact step summary returned in paginated timeline listings (omits heavy raw JSON). */
export interface StepSummaryItem {
  id: string;
  index: number;
  kind: StepKind;
  timestamp: string | null;
  durationMs: number | null;
  usage: Step['usage'];
  costUsd: number | null;
  summary: string;
  filePath?: string;
  command?: string;
  exitCode?: number | null;
  isError: boolean;
  model?: string;
  messageId?: string;
  toolName?: string;
  toolUseId?: string;
  outputBytes?: number;
  findingSeverity?: 'info' | 'warning' | 'high';
}

/** Full step detail returned by `GET /api/sessions/:id/steps/:stepId`. */
export interface StepDetailResponse extends Step {
  resultRaw?: unknown;
}

/** Session entry returned in `GET /api/sessions`. */
export interface SessionListItem extends Session {
  fileSizeBytes: number;
  mtimeMs: number;
  findingCount: number;
  wastedCostUsd: number | null;
  isSidechain?: boolean;
  parentSessionId?: string;
}

/** Query filters accepted by `GET /api/sessions/:id/steps`. */
export interface StepFilterQuery {
  offset?: number;
  limit?: number;
  kinds?: StepKind[];
  file?: string;
  errorsOnly?: boolean;
  findingsOnly?: boolean;
  q?: string;
}

interface CachedSummaryEntry {
  mtimeMs: number;
  fileSizeBytes: number;
  sourcePath: string;
  item: SessionListItem;
}

function loadKey(ref: SessionRef): string {
  return JSON.stringify([ref.id, ref.adapter, ref.sourcePath, ref.mtimeMs, ref.fileSizeBytes]);
}

interface CachedSession {
  ref: SessionRef;
  mtimeMs: number;
  fileSizeBytes: number;
  session: Session;
  steps: Step[]; // steps with raw stripped to keep RAM low
  stepById: Map<string, Step>;
  summaries: StepSummaryItem[];
  files: string[];
  kindCounts: Record<string, number>;
  fileTimeline: FileTimeline | null;
  findingsReport: FindingsReport;
}

interface RefCacheEntry {
  fetchedAt: number;
  refs: SessionRef[];
}

/** Options for {@link SessionStore}. */
export interface SessionStoreOptions {
  dir?: string;
  /** Optional JSONL transcript or OpenCode JSON session export to inspect directly. */
  filePath?: string;
  /** Optional adapter filter. OpenCode requires an explicit `.json` file. */
  adapter?: string;
  pricingPath?: string;
  includeSidechains?: boolean;
  /** Max full session details retained in memory (default: 4). */
  maxCachedDetails?: number;
}

const DEFAULT_MAX_CACHED_DETAILS = 4;
const REF_CACHE_TTL_MS = 2_000;
const MAX_LIST_CONCURRENCY = 4;

async function mapConcurrent<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      const item = items[idx];
      if (item !== undefined) {
        results[idx] = await fn(item);
      }
    }
  };

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function buildSessionListItem(
  ref: SessionRef,
  session: Session,
  findingsReport: FindingsReport,
): SessionListItem {
  return {
    ...session,
    fileSizeBytes: ref.fileSizeBytes,
    mtimeMs: ref.mtimeMs,
    findingCount: findingsReport.summary.totalFindings,
    wastedCostUsd: findingsReport.summary.wastedCostUsd,
    isSidechain: ref.isSidechain,
    parentSessionId: ref.parentSessionId,
  };
}

function createStepSearch(query: string): (step: Step) => boolean {
  // Search the original fields directly so large outputs don't need a second,
  // lowercase copy. Long or multiline queries retain the joined-field semantics.
  const pattern =
    query.length <= 1024 && !query.includes('\n')
      ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu')
      : undefined;
  const needle = query.toLowerCase();
  return (step) => {
    const fields = [
      step.summary,
      step.filePath,
      step.command,
      step.toolName,
      step.text,
      step.output,
    ];
    return pattern
      ? fields.some((value) => value !== undefined && pattern.test(value))
      : fields.join('\n').toLowerCase().includes(needle);
  };
}

async function readRawRecord(filePath: string, byteOffset: number): Promise<unknown> {
  const line = await readLineAtByteOffset(filePath, byteOffset);
  if (line === null) return undefined;
  try {
    return JSON.parse(line);
  } catch {
    return line;
  }
}

/**
 * Read-only session index and cache supporting fast pagination, bounded LRU
 * memory usage, in-flight request deduplication, and O(1) on-demand raw-record
 * hydration via source file byte offsets.
 */
export class SessionStore {
  private readonly dir?: string;
  private readonly filePath?: string;
  private readonly adapter?: string;
  private readonly pricingPath?: string;
  private readonly includeSidechains: boolean;
  private readonly maxCachedDetails: number;
  private pricingTablePromise: Promise<PricingTable> | null = null;
  private refCache: RefCacheEntry | null = null;
  private inflightRefs: Promise<SessionRef[]> | null = null;
  private readonly summaryCache = new Map<string, CachedSummaryEntry>();
  private readonly detailCache = new Map<string, CachedSession>();
  private readonly inflightSummary = new Map<string, Promise<SessionListItem>>();
  private readonly inflightDetail = new Map<string, Promise<CachedSession>>();

  public constructor(opts: SessionStoreOptions = {}) {
    this.dir = opts.dir;
    this.filePath = opts.filePath;
    this.adapter = opts.adapter;
    this.pricingPath = opts.pricingPath;
    this.includeSidechains = opts.includeSidechains === true;
    this.maxCachedDetails = Math.max(1, opts.maxCachedDetails ?? DEFAULT_MAX_CACHED_DETAILS);
  }

  /** Clears cached directory discovery so the next call rescans disk immediately. */
  public invalidate(): void {
    this.refCache = null;
    this.inflightRefs = null;
  }

  private getPricingTable(): Promise<PricingTable> {
    if (!this.pricingTablePromise) {
      this.pricingTablePromise = this.pricingPath
        ? loadPricingTable(this.pricingPath).catch((error: unknown) => {
            this.pricingTablePromise = null;
            throw error;
          })
        : Promise.resolve(getDefaultPricingTable());
    }
    return this.pricingTablePromise;
  }

  private async scanRefs(): Promise<SessionRef[]> {
    // An OpenCode reference holds the parsed export. Check freshness before
    // decoding a potentially large, unchanged JSON document every two seconds.
    const prior = this.refCache?.refs[0];
    if (this.filePath && prior?.adapter === 'opencode') {
      const info = await stat(prior.sourcePath).catch(() => null);
      if (info?.isFile() && info.mtimeMs === prior.mtimeMs && info.size === prior.fileSizeBytes) {
        return [prior];
      }
    }
    return discoverSessionRefs({
      dir: this.dir,
      filePath: this.filePath,
      adapter: this.adapter,
      includeSidechains: this.includeSidechains,
    });
  }

  private async discoverRefs(refresh = false): Promise<SessionRef[]> {
    if (!refresh) {
      if (this.inflightRefs) return this.inflightRefs;
      if (this.refCache && Date.now() - this.refCache.fetchedAt < REF_CACHE_TTL_MS) {
        return this.refCache.refs;
      }
    }

    const scan = this.scanRefs();
    this.inflightRefs = scan;
    this.refCache = null;
    try {
      const refs = await scan;
      // A manual refresh or invalidate can supersede a slower scan.
      if (this.inflightRefs === scan) this.refCache = { fetchedAt: Date.now(), refs };
      return refs;
    } finally {
      if (this.inflightRefs === scan) this.inflightRefs = null;
    }
  }

  private getFreshDetail(ref: SessionRef): CachedSession | undefined {
    const existing = this.detailCache.get(ref.id);
    if (
      existing &&
      existing.mtimeMs === ref.mtimeMs &&
      existing.fileSizeBytes === ref.fileSizeBytes &&
      existing.ref.adapter === ref.adapter &&
      existing.ref.sourcePath === ref.sourcePath
    ) {
      // Refresh LRU insertion order
      this.detailCache.delete(ref.id);
      this.detailCache.set(ref.id, existing);
      return existing;
    }
    return undefined;
  }

  private putDetail(id: string, entry: CachedSession): void {
    this.detailCache.delete(id);
    this.detailCache.set(id, entry);
    while (this.detailCache.size > this.maxCachedDetails) {
      const oldestKey = this.detailCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.detailCache.delete(oldestKey);
    }
  }

  private async loadSummary(ref: SessionRef): Promise<SessionListItem> {
    const freshDetail = this.getFreshDetail(ref);
    if (freshDetail) {
      const item = buildSessionListItem(ref, freshDetail.session, freshDetail.findingsReport);
      this.summaryCache.set(ref.id, {
        mtimeMs: ref.mtimeMs,
        fileSizeBytes: ref.fileSizeBytes,
        sourcePath: ref.sourcePath,
        item,
      });
      return item;
    }

    const cachedSummary = this.summaryCache.get(ref.id);
    if (
      cachedSummary &&
      cachedSummary.mtimeMs === ref.mtimeMs &&
      cachedSummary.fileSizeBytes === ref.fileSizeBytes &&
      cachedSummary.item.adapter === ref.adapter &&
      cachedSummary.sourcePath === ref.sourcePath
    ) {
      return cachedSummary.item;
    }

    const inflightKey = loadKey(ref);
    const existingInflight = this.inflightSummary.get(inflightKey);
    if (existingInflight) {
      return existingInflight;
    }

    const promise = (async (): Promise<SessionListItem> => {
      const pricingTable = await this.getPricingTable();
      const metadata: Partial<ParsedSessionMetadata> = {};
      const steps: Step[] = [];

      for await (const step of streamSessionWithAdapter(ref, {
        pricingTable,
        onMetadata: (partial) => Object.assign(metadata, partial),
      })) {
        // Strip raw immediately; steps array is discarded right after summarization & detectors
        steps.push({ ...step, raw: undefined });
      }

      const session = summarizeSession(ref, steps, metadata);
      const findingsReport = runDetectors(steps, DEFAULT_DETECTORS, { pricingTable });
      const item = buildSessionListItem(ref, session, findingsReport);
      this.summaryCache.set(ref.id, {
        mtimeMs: ref.mtimeMs,
        fileSizeBytes: ref.fileSizeBytes,
        sourcePath: ref.sourcePath,
        item,
      });
      return item;
    })();

    this.inflightSummary.set(inflightKey, promise);
    try {
      return await promise;
    } finally {
      this.inflightSummary.delete(inflightKey);
    }
  }

  private async loadDetail(ref: SessionRef): Promise<CachedSession> {
    const existing = this.getFreshDetail(ref);
    if (existing) {
      return existing;
    }

    const inflightKey = loadKey(ref);
    const existingInflight = this.inflightDetail.get(inflightKey);
    if (existingInflight) {
      return existingInflight;
    }

    const promise = (async (): Promise<CachedSession> => {
      const pricingTable = await this.getPricingTable();
      const metadata: Partial<ParsedSessionMetadata> = {};
      const steps: Step[] = [];
      const stepById = new Map<string, Step>();
      const summaries: StepSummaryItem[] = [];
      const fileSet = new Set<string>();
      const kindCounts: Record<string, number> = {};

      for await (const step of streamSessionWithAdapter(ref, {
        pricingTable,
        onMetadata: (partial) => Object.assign(metadata, partial),
      })) {
        // JSONL payloads can be read by offset. Imported JSON parts have no offsets.
        const compactStep: Step = {
          ...step,
          raw: step.byteOffset === undefined ? step.raw : undefined,
        };
        steps.push(compactStep);
        stepById.set(compactStep.id, compactStep);
        kindCounts[compactStep.kind] = (kindCounts[compactStep.kind] ?? 0) + 1;
        if (compactStep.filePath) {
          fileSet.add(compactStep.filePath);
        }

        const summaryItem: StepSummaryItem = {
          id: compactStep.id,
          index: compactStep.index,
          kind: compactStep.kind,
          timestamp: compactStep.timestamp,
          durationMs: compactStep.durationMs,
          usage: compactStep.usage,
          costUsd: compactStep.costUsd,
          summary: compactStep.summary,
          filePath: compactStep.filePath,
          command: compactStep.command,
          exitCode: compactStep.exitCode,
          isError: compactStep.isError,
          model: compactStep.model,
          messageId: compactStep.messageId,
          toolName: compactStep.toolName,
          toolUseId: compactStep.toolUseId,
          outputBytes: compactStep.outputBytes,
        };
        summaries.push(summaryItem);
      }

      const session = summarizeSession(ref, steps, metadata);
      const findingsReport = runDetectors(steps, DEFAULT_DETECTORS, { pricingTable });

      // Annotate compact step summaries with highest finding severity per step
      const severityByStepId = new Map<string, FindingSeverity>();
      for (const finding of findingsReport.findings) {
        for (const sid of finding.stepIds) {
          const prev = severityByStepId.get(sid);
          if (!prev || compareSeverity(finding.severity, prev) > 0) {
            severityByStepId.set(sid, finding.severity);
          }
        }
      }
      for (const summaryItem of summaries) {
        const sev = severityByStepId.get(summaryItem.id);
        if (sev) {
          summaryItem.findingSeverity = sev;
        }
      }

      const cached: CachedSession = {
        ref,
        mtimeMs: ref.mtimeMs,
        fileSizeBytes: ref.fileSizeBytes,
        session,
        steps,
        stepById,
        summaries,
        files: Array.from(fileSet).sort(),
        kindCounts,
        fileTimeline: null,
        findingsReport,
      };
      this.putDetail(ref.id, cached);
      this.summaryCache.set(ref.id, {
        mtimeMs: ref.mtimeMs,
        fileSizeBytes: ref.fileSizeBytes,
        sourcePath: ref.sourcePath,
        item: buildSessionListItem(ref, session, findingsReport),
      });
      return cached;
    })();

    this.inflightDetail.set(inflightKey, promise);
    try {
      return await promise;
    } finally {
      this.inflightDetail.delete(inflightKey);
    }
  }

  private ensureFileTimeline(cached: CachedSession): FileTimeline {
    if (!cached.fileTimeline) {
      cached.fileTimeline = buildFileTimeline(cached.steps);
    }
    return cached.fileTimeline;
  }

  private async resolveSession(sessionId: string, refresh = false): Promise<CachedSession | null> {
    let refs = await this.discoverRefs(refresh);
    let ref = refs.find((r) => r.id === sessionId);
    if (!ref && !refresh) {
      // One fresh rescan if session wasn't in the cached ref list (e.g., newly created session)
      refs = await this.discoverRefs(true);
      ref = refs.find((r) => r.id === sessionId);
    }
    if (!ref) {
      return null;
    }
    return this.loadDetail(ref);
  }

  /** Lists all discovered sessions with lightweight summaries sorted newest-first. */
  public async listSessions(opts: { refresh?: boolean } = {}): Promise<SessionListItem[]> {
    const refs = await this.discoverRefs(opts.refresh === true);
    if (this.filePath && refs[0]?.adapter === 'opencode') {
      const detail = await this.loadDetail(refs[0]);
      return [buildSessionListItem(detail.ref, detail.session, detail.findingsReport)];
    }
    return mapConcurrent(refs, MAX_LIST_CONCURRENCY, (ref) => this.loadSummary(ref));
  }

  /** Gets full session summary, touched files, kind counts, and waste totals. */
  public async getSessionSummary(
    sessionId: string,
    opts: { refresh?: boolean } = {},
  ): Promise<{
    session: Session;
    files: string[];
    kindCounts: Record<string, number>;
    findingCount: number;
    wastedCostUsd: number | null;
    wastedTokens: Usage;
    hasUnknownWasteCost: boolean;
  } | null> {
    const cached = await this.resolveSession(sessionId, opts.refresh === true);
    if (!cached) {
      return null;
    }
    return {
      session: cached.session,
      files: cached.files,
      kindCounts: cached.kindCounts,
      findingCount: cached.findingsReport.summary.totalFindings,
      wastedCostUsd: cached.findingsReport.summary.wastedCostUsd,
      wastedTokens: cached.findingsReport.summary.wastedTokens,
      hasUnknownWasteCost: cached.findingsReport.summary.hasUnknownModelCost,
    };
  }

  /** Returns full waste findings report for a session. */
  public async getFindings(sessionId: string): Promise<FindingsReport | null> {
    const cached = await this.resolveSession(sessionId);
    if (!cached) {
      return null;
    }
    return cached.findingsReport;
  }

  /** Queries paginated and filtered compact step summaries for a session. */
  public async querySteps(
    sessionId: string,
    query: StepFilterQuery = {},
  ): Promise<{
    total: number;
    filteredTotal: number;
    offset: number;
    limit: number;
    steps: StepSummaryItem[];
  } | null> {
    const cached = await this.resolveSession(sessionId);
    if (!cached) {
      return null;
    }

    const kindSet = query.kinds && query.kinds.length > 0 ? new Set(query.kinds) : null;
    const fileFilter = query.file?.trim();
    const search = query.q?.trim();
    const matches = search ? createStepSearch(search) : undefined;

    const offset = Math.max(0, query.offset ?? 0);
    const limit = Math.min(50_000, Math.max(1, query.limit ?? 200));
    const total = cached.summaries.length;
    if (!kindSet && !query.errorsOnly && !query.findingsOnly && !fileFilter && !matches) {
      return {
        total,
        filteredTotal: total,
        offset,
        limit,
        steps: cached.summaries.slice(offset, offset + limit),
      };
    }
    const steps: StepSummaryItem[] = [];
    let filteredTotal = 0;
    for (let i = 0; i < cached.summaries.length; i += 1) {
      const item = cached.summaries[i];
      if (!item) continue;

      if (kindSet && !kindSet.has(item.kind)) continue;
      if (query.errorsOnly && !item.isError) continue;
      if (query.findingsOnly && !item.findingSeverity) continue;
      if (fileFilter && item.filePath !== fileFilter) continue;
      if (matches) {
        const step = cached.steps[i];
        if (!step || !matches(step)) continue;
      }
      if (filteredTotal >= offset && steps.length < limit) steps.push(item);
      filteredTotal += 1;
    }

    return { total, filteredTotal, offset, limit, steps };
  }

  /** Hydrates full detail for a single step, loading `raw` from disk by byte offset. */
  public async getStepDetail(
    sessionId: string,
    stepId: string,
  ): Promise<StepDetailResponse | null> {
    const cached = await this.resolveSession(sessionId);
    if (!cached) {
      return null;
    }
    const step = cached.stepById.get(stepId);
    if (!step) {
      return null;
    }

    const raw =
      step.byteOffset === undefined
        ? step.raw
        : await readRawRecord(cached.ref.sourcePath, step.byteOffset);
    const resultRaw =
      step.resultByteOffset === undefined
        ? undefined
        : await readRawRecord(cached.ref.sourcePath, step.resultByteOffset);

    return {
      ...step,
      raw: raw ?? null,
      ...(resultRaw !== undefined ? { resultRaw } : {}),
    };
  }

  /** Returns cached steps for internal consumers (diff scrubber, waste findings). */
  public async getSessionStepsInternal(
    sessionId: string,
  ): Promise<{ ref: SessionRef; session: Session; steps: Step[] } | null> {
    const cached = await this.resolveSession(sessionId);
    if (!cached) {
      return null;
    }
    return { ref: cached.ref, session: cached.session, steps: cached.steps };
  }

  /** Returns tracked files and file-mutation markers for the Diff Scrubber. */
  public async getFilesOverview(sessionId: string): Promise<{
    files: string[];
    mutations: FileTimeline['mutations'];
    totalSteps: number;
  } | null> {
    const cached = await this.resolveSession(sessionId);
    if (!cached) return null;
    const timeline = this.ensureFileTimeline(cached);
    return {
      files: timeline.files,
      mutations: timeline.mutations,
      totalSteps: timeline.totalSteps,
    };
  }

  /** Returns reconstructed file state and diffs at a specific step index. */
  public async getFileState(
    sessionId: string,
    filePath: string,
    stepIndex: number,
  ): Promise<ReconstructedFileState | null> {
    const cached = await this.resolveSession(sessionId);
    if (!cached) return null;
    const timeline = this.ensureFileTimeline(cached);
    return getFileStateAtStep(timeline, filePath, stepIndex);
  }

  /** Exports aggregate totals without hydrating raw records or reconstructing files. */
  public async exportSummaryHtml(sessionId: string): Promise<SummaryHtmlResult | null> {
    const cached = await this.resolveSession(sessionId);
    if (!cached) return null;
    const { session, findingsReport } = cached;
    return renderSummaryHtml(session.totals, findingsReport.summary, findingsReport.errors.length);
  }

  /** Exports a session as a self-contained offline HTML replay bundle. */
  public async exportSessionHtml(
    sessionId: string,
    opts: {
      redactPaths?: boolean;
      redactSecrets?: boolean;
      maxOutputBytes?: number;
      maxExportMb?: number;
    } = {},
  ): Promise<{ html: string; filename: string; byteLength: number } | null> {
    const cached = await this.resolveSession(sessionId);
    if (!cached) return null;
    // Unrecognized events have no normalized equivalent. Include their original
    // records in the replay without retaining heavy payloads in the detail cache.
    const steps = cached.kindCounts['unknown']
      ? await mapConcurrent(cached.steps, MAX_LIST_CONCURRENCY, async (step) =>
          step.kind === 'unknown' && step.byteOffset !== undefined
            ? { ...step, raw: await readRawRecord(cached.ref.sourcePath, step.byteOffset) }
            : step,
        )
      : cached.steps;
    const result = exportSessionToHtml(cached.session, steps, cached.findingsReport, {
      redactPaths: opts.redactPaths !== false,
      redactSecrets: opts.redactSecrets,
      maxOutputBytes: opts.maxOutputBytes,
      maxExportMb: opts.maxExportMb,
      version: CORE_VERSION,
    });
    const safeId =
      result.bundle.session.id.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 80) || 'session';
    return {
      html: result.html,
      filename: `${safeId}-replay.html`,
      byteLength: result.byteLength,
    };
  }

  /** Exposes current detail-cache size for diagnostics and LRU tests. */
  public getCachedDetailCount(): number {
    return this.detailCache.size;
  }
}
