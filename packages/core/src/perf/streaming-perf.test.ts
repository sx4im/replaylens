import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { claudeCodeAdapter } from '../adapters/claude-code/index.js';
import type { SessionRef } from '../types.js';

const TARGET_BYTES = 105 * 1024 * 1024; // 105 MB (> 100 MiB)

async function generateSyntheticSession(filePath: string): Promise<number> {
  const padding = 'x'.repeat(2048);
  const out = createWriteStream(filePath, { encoding: 'utf8' });

  let written = 0;
  let seq = 0;

  try {
    while (written < TARGET_BYTES) {
      let batch = '';
      for (let i = 0; i < 64 && written + batch.length < TARGET_BYTES; i += 1) {
        seq += 1;
        const toolId = `toolu-perf-${seq}`;
        const assistantLine = `{"type":"assistant","uuid":"a-${seq}","parentUuid":"u-${seq - 1}","isSidechain":false,"timestamp":"2026-11-10T10:00:00.000Z","cwd":"/workspace/perf","sessionId":"perf-100mb","version":"2.1.330","gitBranch":"main","message":{"id":"msg-${seq}","role":"assistant","model":"claude-sonnet-4-20250514","content":[{"type":"tool_use","id":"${toolId}","name":"Read","input":{"file_path":"/workspace/perf/file-${seq % 50}.ts"}}],"usage":{"input_tokens":500,"output_tokens":50,"cache_creation_input_tokens":0,"cache_read_input_tokens":2000}}}\n`;
        const userLine = `{"type":"user","uuid":"u-${seq}","parentUuid":"a-${seq}","isSidechain":false,"timestamp":"2026-11-10T10:00:00.050Z","cwd":"/workspace/perf","sessionId":"perf-100mb","version":"2.1.330","gitBranch":"main","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"${toolId}","content":"${padding}","is_error":false}]},"toolUseResult":{"type":"text","file":{"filePath":"/workspace/perf/file-${seq % 50}.ts","content":"${padding}","numLines":1,"startLine":1,"totalLines":1}}}\n`;
        batch += assistantLine + userLine;
      }
      written += Buffer.byteLength(batch);
      if (!out.write(batch)) {
        await new Promise<void>((resolve) => out.once('drain', resolve));
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.on('error', reject);
    });
  } catch (err) {
    out.destroy();
    throw err;
  }

  const info = await stat(filePath);
  return info.size;
}

describe('streaming performance on >=100 MB synthetic session', () => {
  it('streams >=100 MB with first page <= 2s, full stream <= 5s, and bounded heap', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-perf-'));
    const filePath = path.join(dir, 'perf-100mb.jsonl');

    try {
      const fileSizeBytes = await generateSyntheticSession(filePath);
      expect(fileSizeBytes).toBeGreaterThanOrEqual(100 * 1024 * 1024);

      const ref: SessionRef = {
        id: 'perf-100mb',
        adapter: 'claude-code',
        sourcePath: filePath,
        projectPath: '/workspace/perf',
        projectName: 'perf',
        fileSizeBytes,
        mtimeMs: Date.now(),
      };

      const baselineHeap = process.memoryUsage().heapUsed;
      let peakHeap = baselineHeap;
      let stepCount = 0;
      let firstPageMs: number | null = null;

      const t0 = performance.now();
      for await (const _step of claudeCodeAdapter.stream(ref)) {
        stepCount += 1;
        if (stepCount === 100) {
          firstPageMs = performance.now() - t0;
        }
        if ((stepCount & 1023) === 0) {
          const currentHeap = process.memoryUsage().heapUsed;
          if (currentHeap > peakHeap) {
            peakHeap = currentHeap;
          }
        }
      }
      const totalMs = performance.now() - t0;
      const peakHeapDeltaMb = (peakHeap - baselineHeap) / (1024 * 1024);
      const sizeMb = fileSizeBytes / (1024 * 1024);

      const cpu = os.cpus()[0]?.model ?? 'unknown';
      console.log(
        `[PERF] size=${sizeMb.toFixed(1)}MB steps=${stepCount} first100=${(firstPageMs ?? 0).toFixed(1)}ms total=${totalMs.toFixed(1)}ms peakHeapDelta=${peakHeapDeltaMb.toFixed(1)}MB node=${process.version} cpu="${cpu}"`,
      );

      expect(stepCount).toBeGreaterThan(10_000);
      expect(firstPageMs).not.toBeNull();
      expect(firstPageMs ?? Infinity).toBeLessThanOrEqual(2_000);
      expect(totalMs).toBeLessThanOrEqual(5_000);
      expect(peakHeapDeltaMb).toBeLessThan(80);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
