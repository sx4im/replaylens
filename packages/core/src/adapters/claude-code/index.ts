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
import { discoverClaudeCodeSessions } from './discover.js';
import { parseClaudeCodeRecords, type ParsedSessionMetadata } from './parse.js';

/**
 * Built-in adapter for Anthropic Claude Code JSONL session logs.
 */
export class ClaudeCodeAdapter implements AgentAdapter {
  public readonly id = 'claude-code';
  public readonly name = 'Claude Code';

  public discover(opts?: DiscoverOptions): AsyncIterable<SessionRef> {
    return discoverClaudeCodeSessions(opts);
  }

  public async *stream(
    ref: SessionRef,
    opts?: StreamOptions & { onMetadata?: (meta: Partial<ParsedSessionMetadata>) => void },
  ): AsyncIterable<Step> {
    const pricingTable = opts?.pricingTable ?? getDefaultPricingTable();
    const records = readJsonlStream(openFileByteStream(ref.sourcePath));
    yield* parseClaudeCodeRecords(records, {
      calculateCost: (usage, model) => calculateStepCost(usage, model, pricingTable),
      onMetadata: opts?.onMetadata,
    });
  }
}

/** Singleton default Claude Code adapter instance. */
export const claudeCodeAdapter = new ClaudeCodeAdapter();
