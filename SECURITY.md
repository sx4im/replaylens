# Security Policy

ReplayLens parses untrusted local agent logs and generates self-contained offline HTML replays. Security and privacy bugs are top priority.

## Supported Versions

Security fixes are released on the latest `0.x` release line.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities or paste unredacted session transcripts containing credentials or private source code.

Report vulnerabilities privately via GitHub Security Advisories:
https://github.com/sx4im/replaylens/security/advisories/new

Include:

- Steps to reproduce (use sanitized synthetic JSONL lines only)
- Affected ReplayLens version and Node.js version
- Potential impact (e.g., XSS in offline HTML export, DNS-rebinding bypass, path traversal)

We aim to acknowledge reports within 48 hours and publish a fix promptly.

## Security Model

- **Local-only:** HTTP server binds strictly to `127.0.0.1` and enforces `Host` and `Origin` header validation.
- **Read-only:** ReplayLens never modifies or deletes your source agent logs.
- **Zero telemetry:** Zero outbound network calls in product code.
- **Offline HTML export:** Enforces `Content-Security-Policy: default-src 'none'` and escapes `<`, `>`, `&`, U+2028, and U+2029 in embedded JSON.
