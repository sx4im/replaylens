import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORE_VERSION } from '@replaylens/core';
import crossSpawn from 'cross-spawn';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const cliDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(cliDir, '../..');
const fixturesDir = path.resolve(repoRoot, 'packages/core/src/adapters/claude-code/fixtures');

// Windows installs npm, npx and sometimes pnpm as .cmd shims.
function run(command: string, args: string[], cwd: string): string {
  const result = crossSpawn.sync(command, args, { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} failed (${result.status}): ${result.stdout}\n${result.stderr}`);
  }
  return result.stdout;
}

function httpGet(port: number, reqPath: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

function waitForListeningPort(proc: ChildProcess): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let outBuf = '';
    let errBuf = '';
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for server startup. stdout=${outBuf} stderr=${errBuf}`));
    }, 15_000);

    proc.stdout?.on('data', (chunk: Buffer) => {
      outBuf += chunk.toString('utf8');
      const m = /http:\/\/127\.0\.0\.1:(\d+)/.exec(outBuf);
      if (m?.[1]) {
        clearTimeout(timer);
        resolve(Number.parseInt(m[1], 10));
      }
    });
    proc.stderr?.on('data', (chunk: Buffer) => {
      errBuf += chunk.toString('utf8');
    });
    proc.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early with code ${code}. stderr=${errBuf}`));
    });
  });
}

describe('packed tarball npx smoke test', () => {
  let workDir = '';
  let child: ChildProcess | null = null;

  async function stopServer() {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      await exited;
    }
    child = null;
  }

  beforeAll(() => {
    // Ensure bundles exist even on a fresh checkout where test runs before build.
    const webIndex = path.join(repoRoot, 'packages/web/dist/index.html');
    const cliBin = path.join(cliDir, 'dist/bin.js');
    const cliIndex = path.join(cliDir, 'dist/index.js');
    const cliTypes = path.join(cliDir, 'dist/index.d.ts');
    const cliWebIndex = path.join(cliDir, 'web-dist/index.html');
    const cliExamples = path.join(cliDir, 'examples/sample-session.jsonl');
    if (!existsSync(webIndex)) {
      run('pnpm', ['run', 'build'], repoRoot);
    } else if (
      !existsSync(cliBin) ||
      !existsSync(cliIndex) ||
      !existsSync(cliTypes) ||
      !existsSync(cliWebIndex) ||
      !existsSync(cliExamples) ||
      !existsSync(path.join(cliDir, 'RELEASE_NOTES.md'))
    ) {
      run('pnpm', ['--filter', 'replaylens', 'build'], repoRoot);
    }
  }, 60_000);

  afterAll(async () => {
    await stopServer();
    if (workDir) {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it('keeps the CLI, workspace and plugin versions in sync with core', async () => {
    for (const file of [
      'package.json',
      'packages/cli/package.json',
      'packages/core/package.json',
      'packages/web/package.json',
      '.claude-plugin/plugin.json',
      '.claude-plugin/marketplace.json',
    ]) {
      const manifest = JSON.parse(await readFile(path.join(repoRoot, file), 'utf8')) as {
        version?: string;
        metadata?: { version: string };
      };
      expect(manifest.version ?? manifest.metadata?.version, file).toBe(CORE_VERSION);
    }
  });

  it('keeps the three-agent installer and the CLI download in sync', async () => {
    const install =
      'npx --yes skills add sx4im/replaylens --skill replaylens -g -y --agent opencode claude-code codex';
    for (const file of ['README.md', 'docs/plugins.md']) {
      expect(await readFile(path.join(repoRoot, file), 'utf8'), file).toContain(install);
    }

    for (const file of ['skills/replaylens/SKILL.md', 'commands/check.md']) {
      const instructions = await readFile(path.join(repoRoot, file), 'utf8');
      expect(instructions, file).not.toMatch(/--allow-remote|--package=|https?:\/\//);
      expect(instructions, file).toContain(`npx --yes --ignore-scripts replaylens@${CORE_VERSION}`);
      expect(instructions, file).toContain('replaylens check --demo --json --summary-only');
      for (const [command] of instructions.matchAll(/replaylens (?:check|export)[^`\n]*/g)) {
        expect(command, file).toContain('--summary-only');
      }
    }
  });

  it('packs replaylens tarball with README/LICENSE/examples, runs via npx, and serves --dir and --demo', async () => {
    workDir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-pack-'));
    const packDir = path.join(workDir, 'pack');
    const consumerDir = path.join(workDir, 'consumer');

    await mkdir(packDir);
    await mkdir(consumerDir);
    run('pnpm', ['pack', '--pack-destination', packDir], cliDir);

    const tarballs = (await readdir(packDir)).filter((f) => f.endsWith('.tgz'));
    expect(tarballs).toHaveLength(1);
    const tgzPath = path.join(packDir, tarballs[0] ?? '');

    // Install from local tarball with zero registry network calls
    await writeFile(path.join(consumerDir, 'package.json'), '{"private":true,"type":"module"}');
    run('npm', ['install', '--offline', '--no-audit', '--no-fund', tgzPath], consumerDir);

    // Verify packaged metadata, bundled demo session, and self-contained .d.ts declarations
    const installedPkgDir = path.join(consumerDir, 'node_modules/replaylens');
    const readme = await readFile(path.join(installedPkgDir, 'README.md'), 'utf8');
    const notes = await readFile(path.join(installedPkgDir, 'RELEASE_NOTES.md'), 'utf8');
    expect(notes).toContain(`## [${CORE_VERSION}]`);
    expect(notes.match(/^## /gm)).toHaveLength(1);
    expect(readme).toContain(notes.trim());
    expect(readme).not.toMatch(/\]\((?:[A-Z_]+\.md|docs\/|examples\/)|src="docs\//);
    for (const file of ['CHANGELOG.md', 'skills/replaylens/SKILL.md']) {
      expect(await readFile(path.join(installedPkgDir, file), 'utf8')).toBe(
        await readFile(path.join(repoRoot, file), 'utf8'),
      );
    }
    expect(existsSync(path.join(installedPkgDir, 'LICENSE'))).toBe(true);
    expect(existsSync(path.join(installedPkgDir, 'examples/sample-session.jsonl'))).toBe(true);
    expect(existsSync(path.join(installedPkgDir, 'dist/index.js'))).toBe(true);
    expect(existsSync(path.join(installedPkgDir, 'dist/index.d.ts'))).toBe(true);
    const indexDts = await readFile(path.join(installedPkgDir, 'dist/index.d.ts'), 'utf8');
    expect(indexDts).not.toContain('@replaylens/core');
    expect(indexDts).toContain('discoverSessions');
    expect(indexDts).toContain('inspectSession');
    expect(indexDts).toContain('analyzeSession');
    expect(indexDts).toContain('exportSessionHtml');
    expect(indexDts).toContain('exportSummaryHtml');
    expect(indexDts).toContain('createReplayLensServer');

    // Type-check a real ESM consumer without any workspace aliases or skipLibCheck.
    const consumerTypes = path.join(consumerDir, 'smoke.mts');
    await writeFile(
      consumerTypes,
      [
        "import { analyzeSession, discoverSessions, exportSummaryHtml, type SessionRef, type SummaryHtmlResult } from 'replaylens';",
        'const sessions: SessionRef[] = await discoverSessions();',
        "if (sessions[0]) await analyzeSession(sessions[0], { failOn: 'warning' });",
        'if (sessions[0]) { const summary: SummaryHtmlResult = await exportSummaryHtml(sessions[0]); }',
      ].join('\n'),
    );
    const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
    execFileSync(
      process.execPath,
      [
        tsc,
        '--strict',
        '--noEmit',
        '--module',
        'NodeNext',
        '--target',
        'ES2022',
        '--typeRoots',
        path.join(repoRoot, 'node_modules/@types'),
        '--types',
        'node',
        consumerTypes,
      ],
      { cwd: consumerDir, stdio: 'inherit' },
    );

    const versionOut = run('npx', ['--offline', 'replaylens', '--version'], consumerDir).trim();
    expect(versionOut).toBe(CORE_VERSION);

    // Own the server process directly. Terminating npx can leave its children running.
    const bin = path.join(installedPkgDir, 'dist/bin.js');
    child = spawn(process.execPath, [bin, '--no-open', '--port', '0', '--dir', fixturesDir], {
      cwd: consumerDir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const boundPort = await waitForListeningPort(child);

    // Web root serves built SPA
    const rootRes = await httpGet(boundPort, '/');
    expect(rootRes.status).toBe(200);
    expect(rootRes.body).toContain('<div id="root"></div>');

    // Theme init static script serves 200
    const themeRes = await httpGet(boundPort, '/theme-init.js');
    expect(themeRes.status).toBe(200);
    expect(themeRes.body).toContain('replaylens:theme');

    // Client SPA route falls back to index.html
    const spaRes = await httpGet(boundPort, '/sessions/small-session');
    expect(spaRes.status).toBe(200);
    expect(spaRes.body).toContain('<div id="root"></div>');

    // API lists sessions from fixture dir
    const apiRes = await httpGet(boundPort, '/api/sessions');
    expect(apiRes.status).toBe(200);
    const parsed = JSON.parse(apiRes.body) as { sessions: Array<{ id: string }> };
    expect(parsed.sessions.some((s) => s.id === 'small-session')).toBe(true);

    await stopServer();

    child = spawn(process.execPath, [bin, '--demo', '--no-open', '--port', '0'], {
      cwd: consumerDir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const demoPort = await waitForListeningPort(child);
    const demoRes = await httpGet(demoPort, '/api/sessions');
    expect(demoRes.status).toBe(200);
    const demoParsed = JSON.parse(demoRes.body) as { sessions: Array<{ id: string }> };
    expect(demoParsed.sessions.some((s) => s.id === 'sample-session')).toBe(true);

    await stopServer();

    // Verify the npx entry point offline against fixtures.
    const checkOut = run(
      'npx',
      ['--offline', 'replaylens', 'check', '--dir', fixturesDir, '--latest', '--json'],
      consumerDir,
    );
    const checkParsed = JSON.parse(checkOut) as {
      version: string;
      session: { id: string };
      summary: { steps: number };
      gate: { passed: boolean };
    };
    expect(checkParsed.version).toBe(CORE_VERSION);
    expect(checkParsed.summary.steps).toBeGreaterThan(0);
    expect(checkParsed.gate.passed).toBe(true);

    // Verify programmatic `import('replaylens')` from the offline-installed tarball.
    const consumerScript = path.join(consumerDir, 'smoke.mjs');
    await writeFile(
      consumerScript,
      [
        "import { discoverSessions, inspectSession, analyzeSession, exportSessionHtml, exportSummaryHtml, createReplayLensServer } from 'replaylens';",
        `const dir = ${JSON.stringify(fixturesDir)};`,
        'const refs = await discoverSessions({ dir });',
        "const small = refs.find((r) => r.id === 'small-session');",
        "if (!small) throw new Error('small-session not discovered');",
        'const inspected = await inspectSession(small);',
        'const analysis = await analyzeSession(small);',
        'const exported = await exportSessionHtml(small, { redactPaths: true });',
        'const summary = await exportSummaryHtml(small);',
        "if (summary.html.includes(small.id) || !summary.html.includes('Session summary')) throw new Error('Invalid summary');",
        'const srv = await createReplayLensServer({ port: 0, dir });',
        'const res = await fetch(`${srv.url}/api/health`);',
        'const health = await res.json();',
        'await srv.close();',
        'console.log(JSON.stringify({',
        '  discoveredCount: refs.length,',
        '  steps: inspected.steps.length,',
        '  findings: analysis.summary.totalFindings,',
        '  passed: analysis.passed,',
        '  htmlBytes: exported.byteLength,',
        '  healthOk: health.ok,',
        '}));',
      ].join('\n'),
      'utf8',
    );
    const apiOut = execFileSync(process.execPath, [consumerScript], {
      cwd: consumerDir,
      encoding: 'utf8',
    });
    const apiParsed = JSON.parse(apiOut) as {
      discoveredCount: number;
      steps: number;
      findings: number;
      passed: boolean;
      htmlBytes: number;
      healthOk: boolean;
    };
    expect(apiParsed.discoveredCount).toBeGreaterThanOrEqual(3);
    expect(apiParsed.steps).toBe(8);
    expect(apiParsed.passed).toBe(true);
    expect(apiParsed.htmlBytes).toBeGreaterThan(1000);
    expect(apiParsed.healthOk).toBe(true);
  }, 60_000);
});
