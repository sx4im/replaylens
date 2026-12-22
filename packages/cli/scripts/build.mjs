import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const cliRoot = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(cliRoot, '../..');
const distDir = path.join(cliRoot, 'dist');
const coreDistDir = path.join(repoRoot, 'packages/core/dist');
const webSrcDist = path.join(repoRoot, 'packages/web/dist');
const webDestDist = path.join(cliRoot, 'web-dist');
const examplesSrc = path.join(repoRoot, 'examples/sample-session.jsonl');
const examplesDestDir = path.join(cliRoot, 'examples');

const REPO_RAW_BASE = 'https://raw.githubusercontent.com/sx4im/replaylens/main/';
const REPO_BLOB_BASE = 'https://github.com/sx4im/replaylens/blob/main/';

function copyDtsTree(srcDir, destDir) {
  mkdirSync(destDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDtsTree(srcPath, destPath);
    } else if (entry.isFile() && entry.name.endsWith('.d.ts')) {
      // The packed CLI does not ship workspace sources or declaration maps.
      const dts = readFileSync(srcPath, 'utf8').replace(/^\/\/# sourceMappingURL=.*$/m, '');
      writeFileSync(destPath, dts);
    }
  }
}

function rewriteCoreTypeImports(dir, coreIndexPath) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '_core') continue;
      rewriteCoreTypeImports(fullPath, coreIndexPath);
    } else if (entry.isFile() && entry.name.endsWith('.d.ts')) {
      const text = readFileSync(fullPath, 'utf8');
      if (!text.includes('@replaylens/core')) continue;
      let rel = path.relative(path.dirname(fullPath), coreIndexPath).split(path.sep).join('/');
      if (!rel.startsWith('.')) {
        rel = `./${rel}`;
      }
      const rewritten = text.replace(/(['"])@replaylens\/core\1/g, `$1${rel}$1`);
      writeFileSync(fullPath, rewritten, 'utf8');
    }
  }
}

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

// Emit self-contained .d.ts declarations alongside dist/index.js with zero runtime deps
if (!existsSync(path.join(coreDistDir, 'index.d.ts'))) {
  throw new Error(
    `Built core declarations not found at ${coreDistDir}. Run "pnpm --filter @replaylens/core build" first.`,
  );
}

const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
execFileSync(process.execPath, [tsc, '-p', path.join(cliRoot, 'tsconfig.build.json')], {
  cwd: cliRoot,
  stdio: 'inherit',
});

const bundledCoreTypesDir = path.join(distDir, '_core');
copyDtsTree(coreDistDir, bundledCoreTypesDir);
rewriteCoreTypeImports(distDir, path.join(bundledCoreTypesDir, 'index.js'));

const indexDtsPath = path.join(distDir, 'index.d.ts');
if (!existsSync(indexDtsPath)) {
  throw new Error(`Expected declaration entry point at ${indexDtsPath}`);
}
if (readFileSync(indexDtsPath, 'utf8').includes('@replaylens/core')) {
  throw new Error('dist/index.d.ts still references private @replaylens/core workspace package');
}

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

// GitHub Releases and the npm README share the versioned changelog entry.
const { version } = JSON.parse(readFileSync(path.join(cliRoot, 'package.json'), 'utf8'));
const changelog = readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
const notes = changelog.split(/(?=^## )/m).find((entry) => entry.startsWith(`## [${version}] `));
if (!notes) throw new Error(`Missing CHANGELOG.md entry for ${version}`);
writeFileSync(path.join(cliRoot, 'CHANGELOG.md'), changelog);
writeFileSync(path.join(cliRoot, 'RELEASE_NOTES.md'), notes.trimEnd() + '\n');
const skill = 'skills/replaylens/SKILL.md';
mkdirSync(path.dirname(path.join(cliRoot, skill)), { recursive: true });
copyFileSync(path.join(repoRoot, skill), path.join(cliRoot, skill));

// Copy LICENSE and rewritten README.md so npmjs.com renders images/docs cleanly
const rootLicense = path.join(repoRoot, 'LICENSE');
if (existsSync(rootLicense)) {
  copyFileSync(rootLicense, path.join(cliRoot, 'LICENSE'));
}

const rootReadme = path.join(repoRoot, 'README.md');
if (existsSync(rootReadme)) {
  const readmeText = readFileSync(rootReadme, 'utf8')
    .replace('<!-- release-notes -->', () => notes.trimEnd())
    .replace(/\]\((docs\/assets\/[^)]+)\)/g, `](${REPO_RAW_BASE}$1)`)
    .replace(/src="(docs\/assets\/[^"]+)"/g, `src="${REPO_RAW_BASE}$1"`)
    .replace(/\]\(((?:docs\/|examples\/|[A-Z_]+\.md|LICENSE)[^)]*)\)/g, `](${REPO_BLOB_BASE}$1)`);
  writeFileSync(path.join(cliRoot, 'README.md'), readmeText, 'utf8');
}
