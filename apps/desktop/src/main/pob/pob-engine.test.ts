import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { isPobEngineError, PobLuaWorkerEngine } from './pob-engine.js';

/**
 * Scripted stand-in for `pob-worker.js`: answers instantly, except `calculateBuild` with
 * `xml === 'hang'` (busy-loops like a stuck WASM Lua call), `'slow'` (busy for 150 ms), and
 * `'crash'` (worker exits).
 */
const FAKE_WORKER = `
const { parentPort } = require('node:worker_threads');
parentPort.on('message', (req) => {
  if (req.type === 'init') {
    parentPort.postMessage({ id: req.id, ok: true, result: { version: req.runtimeVersion, treeVersion: '1_0' } });
    return;
  }
  if (req.type === 'calculateBuild' && req.xml === 'hang') { const end = Date.now() + 60000; while (Date.now() < end) {} }
  if (req.type === 'calculateBuild' && req.xml === 'slow') { const end = Date.now() + 150; while (Date.now() < end) {} }
  if (req.type === 'calculateBuild' && req.xml === 'crash') { process.exit(3); }
  if (req.type === 'calculateBuild' && req.xml === 'fail') {
    parentPort.postMessage({ id: req.id, ok: false, error: 'Lua error' });
    return;
  }
  parentPort.postMessage({ id: req.id, ok: true, result: { echo: req.xml ?? req.nodeId } });
});
`;

let dir: string;
let workerPath: string;
const engines: PobLuaWorkerEngine[] = [];

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pob-engine-'));
  workerPath = path.join(dir, 'fake-worker.cjs');
  fs.writeFileSync(workerPath, FAKE_WORKER);
});

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
});

function makeEngine(timeoutsMs: Record<string, number> = {}): PobLuaWorkerEngine {
  const engine = new PobLuaWorkerEngine(false, { workerPath, wasmPath: 'unused.wasm', wasmSha256: null, timeoutsMs });
  engines.push(engine);
  return engine;
}

describe('PobLuaWorkerEngine', () => {
  it('boots once per runtime and serves queued requests in order', async () => {
    const engine = makeEngine();
    expect(engine.getLoadedRuntimeVersion()).toBeNull();
    const [a, b] = await Promise.all([engine.ensureStarted(dir, '1.0.0'), engine.ensureStarted(dir, '1.0.0')]);
    expect(a).toEqual(b);
    expect(engine.getWorkerState()).toBe('ready');
    expect(engine.getLoadedRuntimeVersion()).toBe('1.0.0');
    expect(await engine.ensureStarted(dir, '1.0.0')).toEqual({ version: '1.0.0', treeVersion: '1_0' });

    const results = await Promise.all(['x', 'y', 'z'].map((xml) => engine.calculateBuild(xml)));
    expect(results).toEqual([{ echo: 'x' }, { echo: 'y' }, { echo: 'z' }]);
    await expect(engine.calculateBuild('fail')).rejects.toThrow('Lua error');
  });

  it('coalesces superseded requests latest-wins', async () => {
    const engine = makeEngine();
    await engine.ensureStarted(dir, '1.0.0');
    const busy = engine.calculateBuild('slow');
    const params = (nodeId: number) => ({
      buildXml: '',
      nodeId,
      nodeName: '',
      action: 'allocate' as const,
      pathNodeIds: [nodeId],
    });
    const first = engine.evaluateNodeDelta(params(1), { supersedeKey: 'hover' });
    const second = engine.evaluateNodeDelta(params(2), { supersedeKey: 'hover' });
    const latest = engine.evaluateNodeDelta(params(3), { supersedeKey: 'hover' });
    const firstErr = await first.catch((e: unknown) => e);
    const secondErr = await second.catch((e: unknown) => e);
    expect(isPobEngineError(firstErr, 'SUPERSEDED')).toBe(true);
    expect(isPobEngineError(secondErr, 'SUPERSEDED')).toBe(true);
    expect(await latest).toEqual({ echo: 3 });
    expect(await busy).toEqual({ echo: 'slow' });
  });

  it('recycles a hung worker on timeout so the next boot starts fresh', async () => {
    const engine = makeEngine({ calculateBuild: 300 });
    await engine.ensureStarted(dir, '1.0.0');
    const hung = engine.calculateBuild('hang');
    const queued = engine.calculateBuild('after');
    const hungErr = await hung.catch((e: unknown) => e);
    const queuedErr = await queued.catch((e: unknown) => e);
    expect(isPobEngineError(hungErr, 'TIMEOUT')).toBe(true);
    expect(isPobEngineError(queuedErr, 'TIMEOUT')).toBe(true);
    expect(engine.getWorkerState()).toBe('error');
    expect(engine.getLoadedRuntimeVersion()).toBeNull();
    await expect(engine.calculateBuild('x')).rejects.toSatisfy((e: unknown) => isPobEngineError(e, 'NOT_RUNNING'));

    await engine.ensureStarted(dir, '1.0.0');
    expect(engine.getWorkerState()).toBe('ready');
    expect(await engine.calculateBuild('ok')).toEqual({ echo: 'ok' });
  });

  it('reports a crashed worker and rejects its in-flight call', async () => {
    const engine = makeEngine();
    await engine.ensureStarted(dir, '1.0.0');
    const err = await engine.calculateBuild('crash').catch((e: unknown) => e);
    expect(isPobEngineError(err, 'WORKER_EXITED')).toBe(true);
    expect(engine.getWorkerState()).toBe('error');
  });

  it('dispose rejects pending calls and a disposed boot does not flip the state to error', async () => {
    const engine = makeEngine();
    const boot = engine.ensureStarted(dir, '1.0.0');
    engine.dispose();
    const bootErr = await boot.catch((e: unknown) => e);
    expect(isPobEngineError(bootErr, 'DISPOSED')).toBe(true);
    expect(engine.getWorkerState()).toBe('stopped');

    await engine.ensureStarted(dir, '1.0.0');
    const pending = engine.calculateBuild('slow');
    engine.dispose();
    expect(isPobEngineError(await pending.catch((e: unknown) => e), 'DISPOSED')).toBe(true);
    expect(engine.getWorkerState()).toBe('stopped');
  });

  it('switching runtime versions replaces the worker', async () => {
    const engine = makeEngine();
    await engine.ensureStarted(dir, '1.0.0');
    const v2 = await engine.ensureStarted(dir, '2.0.0');
    expect(v2.version).toBe('2.0.0');
    expect(engine.getLoadedRuntimeVersion()).toBe('2.0.0');
  });
});
