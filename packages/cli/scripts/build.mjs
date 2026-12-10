import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const cliRoot = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(cliRoot, '../..');
const distDir = path.join(cliRoot, 'dist');
const webSrcDist = path.join(repoRoot, 'packages/web/dist');
const webDestDist = path.join(cliRoot, 'web-dist');
const examplesSrc = path.join(repoRoot, 'examples/sample-session.jsonl');
const examplesDestDir = path.join(cliRoot, 'examples');

const REPO_RAW_BASE = 'https://raw.githubusercontent.com/sx4im/replaylens/main/';
const REPO_BLOB_BASE = 'https://github.com/sx4im/replaylens/blob/main/';

rmSync(distDir, { recursive: true, force: true });

await build({
  entryPoints: [path.join(cliRoot, 'src/bin.ts'), path.join(cliRoot, 'src/index.ts')],
  outdir: distDir,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: false,
  splitting: false,
  logLevel: 'silent',
});

chmodSync(path.join(distDir, 'bin.js'), 0o755);

// Copy built web UI into packages/cli/web-dist so single npm package serves the UI
if (!existsSync(path.join(webSrcDist, 'index.html'))) {
  throw new Error(
    `Built web bundle not found at ${webSrcDist}. Run "pnpm --filter @replaylens/web build" first.`,
  );
}

rmSync(webDestDist, { recursive: true, force: true });
cpSync(webSrcDist, webDestDist, { recursive: true });

// Bundle sanitized sample session so `npx replaylens --demo` works anywhere
if (existsSync(examplesSrc)) {
  rmSync(examplesDestDir, { recursive: true, force: true });
  mkdirSync(examplesDestDir, { recursive: true });
  copyFileSync(examplesSrc, path.join(examplesDestDir, 'sample-session.jsonl'));
}

// Copy LICENSE and rewritten README.md so npmjs.com renders images/docs cleanly
const rootLicense = path.join(repoRoot, 'LICENSE');
if (existsSync(rootLicense)) {
  copyFileSync(rootLicense, path.join(cliRoot, 'LICENSE'));
}

const rootReadme = path.join(repoRoot, 'README.md');
if (existsSync(rootReadme)) {
  const readmeText = readFileSync(rootReadme, 'utf8')
    .replace(/\]\((docs\/assets\/[^)]+)\)/g, `](${REPO_RAW_BASE}$1)`)
    .replace(/src="(docs\/assets\/[^"]+)"/g, `src="${REPO_RAW_BASE}$1"`)
    .replace(
      /\]\(((?:docs|examples|CONTRIBUTING\.md|CHANGELOG\.md|SECURITY\.md|LICENSE)[^)]*)\)/g,
      `](${REPO_BLOB_BASE}$1)`,
    );
  writeFileSync(path.join(cliRoot, 'README.md'), readmeText, 'utf8');
}
