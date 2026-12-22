import type { AgentAdapter } from '../types.js';
import { claudeCodeAdapter } from './claude-code/index.js';
import { codexAdapter } from './codex/index.js';
import { openCodeAdapter } from './opencode/index.js';

const adapters = new Map<string, AgentAdapter>([
  [claudeCodeAdapter.id, claudeCodeAdapter],
  [codexAdapter.id, codexAdapter],
  [openCodeAdapter.id, openCodeAdapter],
]);

/**
 * Registers an {@link AgentAdapter} by its unique {@link AgentAdapter.id}.
 */
export function registerAdapter(adapter: AgentAdapter): void {
  adapters.set(adapter.id, adapter);
}

/**
 * Looks up a registered adapter by ID.
 */
export function getAdapter(id: string): AgentAdapter | undefined {
  return adapters.get(id);
}

/**
 * Lists all registered adapters in registration order.
 */
export function listAdapters(): AgentAdapter[] {
  return Array.from(adapters.values());
}
