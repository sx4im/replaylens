# Security Policy

ReplayLens parses untrusted local agent logs and generates self-contained offline HTML replays. Security and privacy bugs are top priority.

## Supported Versions

Security fixes are released on the latest `0.x` release line.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities or paste unredacted session transcripts containing credentials or private source code.

[Report a vulnerability privately through GitHub](https://github.com/sx4im/replaylens/security/advisories/new).

Please include the following details.

- Steps to reproduce (use sanitized synthetic JSONL lines only)
- Affected ReplayLens version and Node.js version
- Potential impact (e.g., XSS in offline HTML export, DNS-rebinding bypass, path traversal)

We aim to acknowledge reports within 48 hours and publish a fix promptly.

## Security Model

- **Local-only:** HTTP server binds strictly to `127.0.0.1` and enforces `Host` and `Origin` header validation.
- **Read-only:** ReplayLens never modifies or deletes your source agent logs.
- **Zero telemetry:** Zero outbound network calls in product code.
- **Offline replay.** The viewer allows only its embedded script by SHA-256 hash. It escapes HTML-sensitive characters in JSON and blocks external resources, forms and base URLs.
- **Agent and CI checks.** Use `check --summary-only` for aggregate JSON with fixed keys. Standard reports can contain commands, file paths and other untrusted text. The skill and Claude Code command use summary mode.
- **Export privacy.** Use [summary-only HTML](docs/export-budget.md) to share aggregate metrics without transcript text. [Optional masks](docs/export-budget.md) recognize common paths and credentials. Private data can remain, including in raw JSON. Review replays before sharing. Treat check reports and the local server as sensitive too. Any process with access to your loopback interface can make direct requests.
