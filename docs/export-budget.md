# Offline replay size and privacy

A replay is one self-contained HTML file. Open it without the local server to review the timeline, findings and available file snapshots. Use the export size reported by the CLI or `byteLength` from the Node API when an attachment limit matters.

```bash
replaylens export ./session.jsonl --out replay.html --redact-paths --redact-secrets
```

**Review the file before sharing.** Path masking covers recognized project and home directories. Secret masking recognizes common AWS access key IDs, GitHub tokens, OpenAI and Anthropic key patterns and Bearer tokens. Neither covers every credential, path or private code fragment. Raw JSON can contain data beyond the visible text. A truncated replay can still be sensitive.

Both flags are opt-in on the command line. The inspector's redacted download requests both filters. Its full download skips both. The [Node API](plugins.md#node-api) defaults to path masking only. The CLI and Node writer reject JSON and JSONL destinations, symlinks and links to the input. An existing regular output file can be replaced.

OpenCode `--sanitize` may remove the project directory while keeping a full path in a failed tool’s output. If the directory is hidden, path masking also hides error details and structured responses in the offline replay. Recreate any affected 0.3.0 replays with 0.3.1 or later before sharing.

## Limits

| CLI option           | Default                 | Minimum                           | Applies to                                                                           |
| -------------------- | ----------------------- | --------------------------------- | ------------------------------------------------------------------------------------ |
| `--max-output-bytes` | 16 KiB (16,384 bytes)   | 256 bytes                         | Individual text, output and selected file content fields, before a truncation marker |
| `--max-export-mb`    | 5 MiB (5,242,880 bytes) | 1 MiB on the CLI, 128 KiB in Node | Target for the whole UTF-8 HTML file                                                 |

The CLI accepts positive whole numbers and warns when the result exceeds the target. The total is a **best-effort budget**. Preserving step identities, findings, metadata and malformed or unknown records can require more space than the requested limit. Size limits do not bound peak memory during generation.

## What ReplayLens removes

The exporter masks requested fields before shortening content. It accounts for the viewer and escaped JSON when checking the remaining budget. It stops when the payload fits.

1. Shorten large text and file fields at UTF-8 boundaries. A marker gives the retained and original byte counts.
2. Replace raw JSON for recognized steps with an omission notice. Preserve the original evidence for unknown steps, subject to the selected masks.
3. Tighten text limits and shorten diff hunks.
4. Compact large tool inputs and file content. If still necessary, remove embedded snapshots and further reduce output.

The offline banner and `bundle.exportMeta` describe trimming and masking. `budgetEnforced` means the exporter performed additional compaction. It does not guarantee the final file fits. Increase the limits and export again from the source if a step needs more detail.
