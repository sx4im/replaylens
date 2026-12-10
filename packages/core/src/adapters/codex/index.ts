import { openFileByteStream } from '../../io/node-stream.js';
import { readJsonlStream } from '../../jsonl/reader.js';
import { calculateStepCost, getDefaultPricingTable } from '../../pricing/calculator.js';
import type {
  AgentAdapter,
  DiscoverOptions,
  SessionRef,
  Step,
  StreamOptions,
} from '../../types.js';
import { discoverCodexSessions } from './discover.js';
import { parseCodexRecords, type CodexSessionMetadata } from './parse.js';

/**
 * Built-in adapter for OpenAI Codex CLI JSONL rollout session logs.
 */
export class CodexAdapter implements AgentAdapter {
  public readonly id = 'codex';
  public readonly name = 'OpenAI Codex CLI';

  /** Discovers available Codex CLI sessions read-only. */
  public discover(opts?: DiscoverOptions): AsyncIterable<SessionRef> {
    return discoverCodexSessions(opts);
  }

  /** Streams normalized ReplayLens {@link Step} objects from a Codex rollout file. */
  public async *stream(
    ref: SessionRef,
    opts?: StreamOptions & { onMetadata?: (meta: Partial<CodexSessionMetadata>) => void },
  ): AsyncIterable<Step> {
    const pricingTable = opts?.pricingTable ?? getDefaultPricingTable();
    const records = readJsonlStream(openFileByteStream(ref.sourcePath));
    yield* parseCodexRecords(records, {
      calculateCost: (usage, model) => calculateStepCost(usage, model, pricingTable),
      onMetadata: opts?.onMetadata,
    });
  }
}

/** Singleton default OpenAI Codex CLI adapter instance. */
export const codexAdapter = new CodexAdapter();
