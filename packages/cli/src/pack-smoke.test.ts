import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORE_VERSION } from '@replaylens/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const cliDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(cliDir, '../..');
const fixturesDir = path.resolve(repoRoot, 'packages/core/src/adapters/claude-code/fixtures');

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
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early with code ${code}. stderr=${errBuf}`));
    });
  });
}

describe('packed tarball npx smoke test', () => {
  let workDir = '';
  let child: ChildProcess | null = null;

  beforeAll(() => {
    // Ensure bundles exist even on a fresh checkout where test runs before build.
    const webIndex = path.join(repoRoot, 'packages/web/dist/index.html');
    const cliBin = path.join(cliDir, 'dist/bin.js');
    const cliIndex = path.join(cliDir, 'dist/index.js');
    const cliTypes = path.join(cliDir, 'dist/index.d.ts');
    const cliWebIndex = path.join(cliDir, 'web-dist/index.html');
    const cliExamples = path.join(cliDir, 'examples/sample-session.jsonl');
    if (!existsSync(webIndex)) {
      execFileSync('pnpm', ['run', 'build'], { cwd: repoRoot, stdio: 'pipe' });
    } else if (
      !existsSync(cliBin) ||
      !existsSync(cliIndex) ||
      !existsSync(cliTypes) ||
      !existsSync(cliWebIndex) ||
      !existsSync(cliExamples) ||
      !existsSync(path.join(cliDir, 'RELEASE_NOTES.md'))
    ) {
      execFileSync('pnpm', ['--filter', 'replaylens', 'build'], { cwd: repoRoot, stdio: 'pipe' });
    }
  }, 60_000);

  afterAll(async () => {
    if (child && !child.killed) {
      child.kill('SIGTERM');
    }
    if (workDir) {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it('packs replaylens tarball with README/LICENSE/examples, runs via npx, and serves --dir and --demo', async () => {
    workDir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-pack-'));
    const packDir = path.join(workDir, 'pack');
    const consumerDir = path.join(workDir, 'consumer');

    execFileSync('mkdir', ['-p', packDir, consumerDir]);
    execFileSync('pnpm', ['pack', '--pack-destination', packDir], {
      cwd: cliDir,
      stdio: 'pipe',
    });

    const tarballs = (await readdir(packDir)).filter((f) => f.endsWith('.tgz'));
    expect(tarballs).toHaveLength(1);
    const tgzPath = path.join(packDir, tarballs[0] ?? '');

    // Install from local tarball with zero registry network calls
    execFileSync('npm', ['init', '-y'], { cwd: consumerDir, stdio: 'pipe' });
    execFileSync('npm', ['install', '--offline', '--no-audit', '--no-fund', tgzPath], {
      cwd: consumerDir,
      stdio: 'pipe',
    });

    // Verify packaged metadata, bundled demo session, and self-contained .d.ts declarations
    const installedPkgDir = path.join(consumerDir, 'node_modules/replaylens');
    const readme = await readFile(path.join(installedPkgDir, 'README.md'), 'utf8');
    const notes = await readFile(path.join(installedPkgDir, 'RELEASE_NOTES.md'), 'utf8');
    expect(notes).toContain(`## [${CORE_VERSION}]`);
    expect(notes.match(/^## /gm)).toHaveLength(1);
    expect(readme).toContain(notes.trim());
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
    expect(indexDts).toContain('createReplayLensServer');

    // Verify `npx --no-install replaylens --version`
    const versionOut = execFileSync('npx', ['--no-install', 'replaylens', '--version'], {
      cwd: consumerDir,
      encoding: 'utf8',
    }).trim();
    expect(versionOut).toBe(CORE_VERSION);

    // 1. Spawn packed binary via npx against fixture logs
    child = spawn(
      'npx',
      ['--no-install', 'replaylens', '--no-open', '--port', '0', '--dir', fixturesDir],
      { cwd: consumerDir, stdio: ['ignore', 'pipe', 'pipe'] },
    );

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

    child.kill('SIGTERM');
    await new Promise<void>((resolve) => child?.once('exit', () => resolve()));
    child = null;

    // 2. Spawn packed binary via `npx replaylens --demo`
    child = spawn('npx', ['--no-install', 'replaylens', '--demo', '--no-open', '--port', '0'], {
      cwd: consumerDir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const demoPort = await waitForListeningPort(child);
    const demoRes = await httpGet(demoPort, '/api/sessions');
    expect(demoRes.status).toBe(200);
    const demoParsed = JSON.parse(demoRes.body) as { sessions: Array<{ id: string }> };
    expect(demoParsed.sessions.some((s) => s.id === 'sample-session')).toBe(true);

    child.kill('SIGTERM');
    await new Promise<void>((resolve) => child?.once('exit', () => resolve()));
    child = null;

    // 3. Verify `npx --no-install replaylens check --latest --json` against fixtures
    const checkOut = execFileSync(
      'npx',
      ['--no-install', 'replaylens', 'check', '--dir', fixturesDir, '--latest', '--json'],
      { cwd: consumerDir, encoding: 'utf8' },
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

    // 4. Verify programmatic `import('replaylens')` from the offline-installed tarball
    const consumerScript = path.join(consumerDir, 'smoke.mjs');
    await writeFile(
      consumerScript,
      [
        "import { discoverSessions, inspectSession, analyzeSession, exportSessionHtml, createReplayLensServer } from 'replaylens';",
        `const dir = ${JSON.stringify(fixturesDir)};`,
        'const refs = await discoverSessions({ dir });',
        "const small = refs.find((r) => r.id === 'small-session');",
        "if (!small) throw new Error('small-session not discovered');",
        'const inspected = await inspectSession(small);',
        'const analysis = await analyzeSession(small);',
        'const exported = await exportSessionHtml(small, { redactPaths: true });',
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
