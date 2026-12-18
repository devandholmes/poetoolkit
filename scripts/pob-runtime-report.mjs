#!/usr/bin/env node
/**
 * Headless check of a bundled PathOfBuilding-PoE2 runtime snapshot, for CI and maintainers:
 *
 * 1. Extracts the snapshot (default `resources/pob-fallback.zip`) to a temp folder.
 * 2. Boots the built PoB Lua worker (`apps/desktop/out/main/pob-worker.js`) against it and runs the
 *    same smoke calculation the in-app updater runs before activating a release.
 * 3. Exports every tree version and builds the passive tree artwork drift report
 *    (`buildPobTreeArtReport` from `@poetoolkit/core`), whose stable issue codes map to sections of
 *    `docs/guide/pob-upkeep.md`.
 *
 * Writes JSON (`--out`) and Markdown (`--md`, used as the CI pull request body). Exit code 0 when
 * the smoke check passes and the latest tree's artwork resolves (`ok` or `degraded`), 1 otherwise.
 *
 * Usage:
 *   npm run build   # core, native-os, and desktop (for out/main/pob-worker.js)
 *   node scripts/pob-runtime-report.mjs [--zip resources/pob-fallback.zip] [--out report.json] [--md report.md]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { iterateZipEntries } from './sync-pob-fallback.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function arg(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

async function loadCore() {
  try {
    return await import('../packages/core/dist/index.js');
  } catch (err) {
    throw new Error(`Build @poetoolkit/core first (npm run build): ${err instanceof Error ? err.message : err}`);
  }
}

function extractZip(zipPath, destDir) {
  const zip = fs.readFileSync(zipPath);
  let files = 0;
  for (const entry of iterateZipEntries(zip)) {
    const rel = entry.name.replace(/\\/g, '/');
    if (!rel || rel.endsWith('/') || rel.split('/').includes('..') || path.isAbsolute(rel)) continue;
    const target = path.resolve(destDir, rel);
    if (!target.startsWith(`${path.resolve(destDir)}${path.sep}`)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, entry.readContent());
    files++;
  }
  return files;
}

function startWorker(workerPath) {
  const worker = new Worker(workerPath, { resourceLimits: { maxOldGenerationSizeMb: 768 } });
  let nextId = 1;
  const pending = new Set();
  const failAll = (err) => {
    for (const reject of pending) reject(err);
    pending.clear();
  };
  worker.on('error', (err) => failAll(err instanceof Error ? err : new Error(String(err))));
  worker.on('exit', (code) => {
    if (pending.size > 0) failAll(new Error(`PoB worker exited unexpectedly (code ${code})`));
  });
  const call = (payload, timeoutMs) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const cleanup = () => {
        clearTimeout(timer);
        worker.off('message', onMessage);
        pending.delete(onFail);
      };
      const onFail = (err) => {
        cleanup();
        reject(err);
      };
      const timer = setTimeout(() => onFail(new Error(`${payload.type} timed out after ${timeoutMs} ms`)), timeoutMs);
      const onMessage = (msg) => {
        if (msg.id !== id) return;
        cleanup();
        if (msg.ok) resolve(msg.result);
        else reject(new Error(msg.error));
      };
      pending.add(onFail);
      worker.on('message', onMessage);
      worker.postMessage({ ...payload, id });
    });
  return { worker, call };
}

async function main() {
  const zipPath = path.resolve(ROOT, arg('--zip', 'resources/pob-fallback.zip'));
  const outJson = arg('--out', null);
  const outMd = arg('--md', null);
  const workerPath = path.resolve(ROOT, 'apps/desktop/out/main/pob-worker.js');
  const wasmPath = path.resolve(ROOT, 'node_modules/rainsi-lua/wasm/lua-5.2.4.wasm');
  if (!fs.existsSync(workerPath)) throw new Error('Build the desktop app first (npm run build): out/main/pob-worker.js is missing.');
  if (!fs.existsSync(zipPath)) throw new Error(`${path.relative(ROOT, zipPath)} is missing: generate it with npm run pob:bundle.`);

  const core = await loadCore();
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pob-runtime-report-'));
  const { worker, call } = startWorker(workerPath);
  try {
    const fileCount = extractZip(zipPath, runtimeDir);
    const meta = JSON.parse(fs.readFileSync(path.join(runtimeDir, 'metadata.json'), 'utf8'));
    const wasmSha256 = '8f2b0f33629721e3e3b0ded04b9a0537be23f3e6b7a34135326bf297c551b92d';
    const t0 = Date.now();
    await call({ type: 'init', runtimeDir, runtimeVersion: meta.version, wasmPath, wasmSha256, debug: false }, 120_000);
    const bootMs = Date.now() - t0;
    const smoke = await call({ type: 'smokeCheck' }, 120_000);

    const reports = [];
    for (const treeVersion of meta.treeVersions ?? [meta.latestTreeVersion]) {
      const graph = await call({ type: 'getTreeGraph', treeVersion }, 120_000);
      const dir = path.join(runtimeDir, 'src', 'TreeData', treeVersion);
      const presentSheets = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.webp')) : [];
      reports.push(core.buildPobTreeArtReport(graph, { presentSheets }));
    }
    const latest = reports.find((r) => r.treeVersion === meta.latestTreeVersion) ?? reports[reports.length - 1];
    const passed = Boolean(smoke.ok) && latest && latest.status !== 'unsupported';
    const summaryStatus = !passed ? 'broken' : reports.some((r) => r.status === 'degraded') || latest.status !== 'ok' ? 'degraded' : 'ok';

    const result = {
      version: meta.version,
      tagName: meta.tagName,
      latestTreeVersion: meta.latestTreeVersion,
      summaryStatus,
      fileCount,
      bootMs,
      smoke: {
        ok: smoke.ok,
        reasons: smoke.reasons,
        nodeCount: smoke.nodeCount,
        combinedDps: smoke.summary?.combinedDps,
        life: smoke.summary?.life,
        ehp: smoke.summary?.ehp,
      },
      reports,
    };
    const markdown = [
      `## PathOfBuilding-PoE2 ${meta.tagName} runtime check: **${summaryStatus}**`,
      '',
      `- Smoke calculation: ${smoke.ok ? 'passed' : `**failed** (${smoke.reasons.join('; ')})`} — ${smoke.nodeCount} tree nodes, DPS ${Math.round(smoke.summary?.combinedDps ?? 0)}, Life ${Math.round(smoke.summary?.life ?? 0)}`,
      `- Files: ${fileCount}; worker boot ${bootMs} ms; latest tree \`${meta.latestTreeVersion}\``,
      '',
      '### Passive tree artwork',
      '',
      core.formatPobTreeArtReportMarkdown(reports),
      '',
      summaryStatus === 'ok'
        ? 'No upkeep needed: merge to refresh the bundled snapshot.'
        : 'Follow `docs/guide/pob-upkeep.md` for each issue code above before merging.',
    ].join('\n');

    if (outJson) fs.writeFileSync(path.resolve(ROOT, outJson), `${JSON.stringify(result, null, 2)}\n`);
    if (outMd) fs.writeFileSync(path.resolve(ROOT, outMd), `${markdown}\n`);
    console.log(markdown);
    console.log(`\nsummaryStatus=${summaryStatus}`);
    process.exitCode = passed ? 0 : 1;
  } finally {
    await worker.terminate();
    fs.rmSync(runtimeDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`[pob-report] ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
