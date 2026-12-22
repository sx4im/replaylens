# OpenCode session exports

ReplayLens imports one UTF-8 JSON document from OpenCode. On Linux, macOS and Windows the export lives wherever you save it. ReplayLens does not scan for JSON files, open OpenCode's database, run recorded commands or read the files named in a session.

## Export and inspect one session

Use [ReplayLens 0.3.1 or later](../README.md#install). Find the session ID with `opencode session list`. Replace `ses_example` below with that ID. With [OpenCode 1.19.6](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/cli/cmd/export.ts), pipe the JSON directly into a check or save it for interactive replay.

```sh
opencode export ses_example | replaylens check - --json
opencode export ses_example > session.json
replaylens session.json
```

The [current OpenCode CLI guide](https://opencode.ai/docs/cli/commands/#session) lists `opencode session export ses_example`. Use that spelling if your installed version lists `export` under `opencode session --help`. The `--sanitize` option replaces some fields with placeholders. This limits read, command and diff evidence. A sanitized export can still contain absolute paths in tool and model errors. With path masking enabled, ReplayLens 0.3.1 hides error details and structured responses when OpenCode has replaced the project directory with a placeholder. Full replays and the live inspector retain the original data. For aggregate metrics without error text or transcript data, use `replaylens export session.json --summary-only -o summary.html` in 0.4.0 or later. Review any full or masked replay before sharing it.

The JSON document is loaded in memory. Keep files and piped input at or below 128 MiB. Piping avoids saving another copy of a transcript to disk. A malformed or unrelated document fails before inspection. Unknown messages or parts inside a valid session remain visible with their original data.

## What the adapter reads

The [session schema](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/schema/src/v1/session.ts) defines an `info` object and a `messages` array. The session ID comes from `info.id`, the project from `info.directory`, and an optional parent from `info.parentID`. Each message has its own `info` and ordered `parts`. ReplayLens preserves this order even if timestamps overlap. Times are Unix milliseconds. A part's start time takes precedence over the message creation time.

| Recorded evidence                                                                                             | ReplayLens behavior                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User or assistant `text`, assistant `reasoning`                                                               | Show messages and thinking in order.                                                                                                                                                                                                      |
| `step-start` and `step-finish`                                                                                | Use the boundaries for accounting without duplicating the conversation.                                                                                                                                                                   |
| `tool`                                                                                                        | Keep the call ID, input, status, output or error and duration together. A nonzero `bash` exit code is a failure even when the tool itself completed. Pending and running tools supply no completed edits.                                 |
| `read`                                                                                                        | Use the [structured display](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/tool/read.ts) for line ranges and full text. Numbered output, directory listings and clipped text do not establish a complete file. |
| `edit` and `write`                                                                                            | Use recorded paths and replacement strings or written content. Edits without a matching base stay partial. Failed operations never modify the replay.                                                                                     |
| [`apply_patch`](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/tool/apply_patch.ts) | Show one step per added, changed, moved or deleted file. Only the first step carries the full call, duration, output and any usage. OpenCode's separate `patch` record is a system event.                                                 |

The replay uses the recorded tool input. Automatic formatting, trailing newlines omitted from a read and later changes outside the session can affect the actual file on disk.

## Accounting

OpenCode's [processor](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/session/processor.ts) records usage on each `step-finish` and mirrors the latest counts on the assistant message. ReplayLens counts each finish once, falling back to assistant usage only when finish data is unavailable. Session totals in `info` add no further charges.

OpenCode [separates cached input and reasoning](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/session/session.ts). ReplayLens keeps `tokens.input`, `tokens.cache.read` and `tokens.cache.write` separate and adds `tokens.reasoning` to `tokens.output`. Estimates use ReplayLens pricing or the supplied pricing table. A model without a known rate keeps a null cost.
