/**
 * Main-process controller for the isolated `worker_threads` PoB Lua calculation engine:
 * manages lazy worker startup, serialized RPC timeouts, crash recovery, clean termination
 * on plugin disable/shutdown, and disposable smoke-probe workers for auto-update verification.
 *
 * @module
 */
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type {
  PobCalculationSummary,
  PobItemSlotComparison,
  PobNodeDeltaResult,
  PobTreeGraph,
} from '@poetoolkit/core';
import type { PobWorkerRequest, PobWorkerResponse } from './pob-worker.js';

type PobWorkerPayload = PobWorkerRequest extends infer R
  ? R extends { id: number }
    ? Omit<R, 'id'>
    : never
  : never;

/** Result of an isolated runtime smoke-verification probe. */
export interface PobSmokeProbeResult {
  /** `true` when the staged runtime booted and passed all calculation + tree sanity checks. */
  ok: boolean;
  /** Human-readable failure reasons when `ok` is `false`. */
  reasons: string[];
  /** Tree version reported by the staged runtime. */
  treeVersion?: string;
  /** Node count exported by the staged runtime. */
  nodeCount?: number;
  /** Smoke calculation summary when available. */
  summary?: PobCalculationSummary;
}

/** Injectable runtime engine surface for Main services and unit tests. */
export interface IPobLuaEngine {
  /** Current worker lifecycle state. */
  getWorkerState(): 'stopped' | 'starting' | 'ready' | 'error';
  /** Initializes (or reloads) the live worker against `runtimeDir`. */
  ensureStarted(runtimeDir: string, runtimeVersion: string): Promise<{ version: string; treeVersion: string }>;
  /** Calculates a full PoB 2 build XML string. */
  calculateBuild(xml: string): Promise<PobCalculationSummary>;
  /** Exports the resolved upstream passive tree graph. */
  getTreeGraph(treeVersion?: string): Promise<PobTreeGraph>;
  /** Evaluates a candidate clipboard item across one or more equipment slots. */
  evaluateItemDelta(params: {
    buildXml: string;
    pobItemText: string;
    candidateSlots: string[];
    itemName: string;
    itemBaseType: string;
    itemRarity: string;
    itemClass: string;
  }): Promise<{ comparisons: PobItemSlotComparison[]; bestSlot: string }>;
  /** Evaluates allocating or refunding passive node(s) against a build. */
  evaluateNodeDelta(params: {
    buildXml: string;
    nodeId: number;
    nodeName: string;
    action: 'allocate' | 'refund';
    pathNodeIds: number[];
  }): Promise<PobNodeDeltaResult>;
  /** Spawns a disposable isolated worker to smoke-test a staged runtime before activation. */
  runIsolatedSmokeProbe(runtimeDir: string, runtimeVersion: string): Promise<PobSmokeProbeResult>;
  /** Terminates the live worker immediately and rejects any in-flight calls. */
  dispose(): void;
}

/** Resolves the path to the bundled `lua-5.2.4.wasm` binary in dev, tests, or packaged builds. */
export function resolveLua52WasmPath(): string {
  const candidates = [
    // Packaged app (asarUnpack)
    path.resolve(
      process.resourcesPath ?? '',
      'app.asar.unpacked',
      'node_modules',
      'rainsi-lua',
      'wasm',
      'lua-5.2.4.wasm',
    ),
    // Development & workspace root
    path.resolve(__dirname, '../../node_modules/rainsi-lua/wasm/lua-5.2.4.wasm'),
    path.resolve(__dirname, '../../../../node_modules/rainsi-lua/wasm/lua-5.2.4.wasm'),
    path.resolve(process.cwd(), 'node_modules/rainsi-lua/wasm/lua-5.2.4.wasm'),
    path.resolve(process.cwd(), '../../node_modules/rainsi-lua/wasm/lua-5.2.4.wasm'),
  ];
  for (const cand of candidates) {
    if (cand && fs.existsSync(cand)) return cand;
  }
  throw new Error('Unable to locate rainsi-lua lua-5.2.4.wasm runtime binary.');
}

/** Resolves the compiled `pob-worker.js` script next to `out/main/index.js`. */
export function resolvePobWorkerPath(): string {
  const candidates = [
    path.resolve(__dirname, 'pob-worker.js'),
    path.resolve(__dirname, '../pob-worker.js'),
    path.resolve(process.cwd(), 'apps/desktop/out/main/pob-worker.js'),
    path.resolve(process.cwd(), 'out/main/pob-worker.js'),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  return path.resolve(__dirname, 'pob-worker.js');
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Production {@link IPobLuaEngine} backed by an isolated Node `worker_threads` worker.
 */
export class PobLuaWorkerEngine implements IPobLuaEngine {
  private worker: Worker | null = null;
  private workerState: 'stopped' | 'starting' | 'ready' | 'error' = 'stopped';
  private activeDir: string | null = null;
  private activeVersion: string | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingRpc>();
  private bootPromise: Promise<{ version: string; treeVersion: string }> | null = null;

  constructor(private readonly debug = false) {}

  getWorkerState(): 'stopped' | 'starting' | 'ready' | 'error' {
    return this.workerState;
  }

  async ensureStarted(
    runtimeDir: string,
    runtimeVersion: string,
  ): Promise<{ version: string; treeVersion: string }> {
    const normalizedDir = path.resolve(runtimeDir);
    if (
      this.worker &&
      this.workerState === 'ready' &&
      this.activeDir === normalizedDir &&
      this.activeVersion === runtimeVersion
    ) {
      return { version: runtimeVersion, treeVersion: '1_0' };
    }

    if (
      this.bootPromise &&
      this.activeDir === normalizedDir &&
      this.activeVersion === runtimeVersion
    ) {
      return this.bootPromise;
    }

    this.dispose();
    this.workerState = 'starting';
    this.activeDir = normalizedDir;
    this.activeVersion = runtimeVersion;

    const workerPath = resolvePobWorkerPath();
    const wasmPath = resolveLua52WasmPath();

    const worker = new Worker(workerPath);
    this.worker = worker;

    worker.on('message', (msg: PobWorkerResponse) => {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(msg.id);
      if (msg.ok) entry.resolve(msg.result);
      else entry.reject(new Error(msg.error));
    });

    worker.on('error', (err) => {
      this.workerState = 'error';
      this.rejectAllPending(err instanceof Error ? err : new Error(String(err)));
    });

    worker.on('exit', (code) => {
      if (this.worker === worker) {
        this.worker = null;
        if (this.workerState !== 'stopped') {
          this.workerState = code === 0 ? 'stopped' : 'error';
        }
        this.rejectAllPending(new Error(`PoB Lua worker exited (code ${code}).`));
      }
    });

    this.bootPromise = this.sendRpc<{ version: string; treeVersion: string }>(
      {
        type: 'init',
        runtimeDir: normalizedDir,
        runtimeVersion,
        wasmPath,
        debug: this.debug,
      },
      30_000,
    )
      .then((res) => {
        this.workerState = 'ready';
        return res;
      })
      .catch((err) => {
        this.workerState = 'error';
        throw err;
      })
      .finally(() => {
        this.bootPromise = null;
      });

    return this.bootPromise;
  }

  async calculateBuild(xml: string): Promise<PobCalculationSummary> {
    return this.sendRpc<PobCalculationSummary>({ type: 'calculateBuild', xml }, 15_000);
  }

  async getTreeGraph(treeVersion?: string): Promise<PobTreeGraph> {
    return this.sendRpc<PobTreeGraph>({ type: 'getTreeGraph', treeVersion }, 20_000);
  }

  async evaluateItemDelta(params: {
    buildXml: string;
    pobItemText: string;
    candidateSlots: string[];
    itemName: string;
    itemBaseType: string;
    itemRarity: string;
    itemClass: string;
  }): Promise<{ comparisons: PobItemSlotComparison[]; bestSlot: string }> {
    return this.sendRpc<{ comparisons: PobItemSlotComparison[]; bestSlot: string }>(
      { type: 'evaluateItemDelta', ...params },
      20_000,
    );
  }

  async evaluateNodeDelta(params: {
    buildXml: string;
    nodeId: number;
    nodeName: string;
    action: 'allocate' | 'refund';
    pathNodeIds: number[];
  }): Promise<PobNodeDeltaResult> {
    return this.sendRpc<PobNodeDeltaResult>({ type: 'evaluateNodeDelta', ...params }, 15_000);
  }

  async runIsolatedSmokeProbe(
    runtimeDir: string,
    runtimeVersion: string,
  ): Promise<PobSmokeProbeResult> {
    const workerPath = resolvePobWorkerPath();
    const wasmPath = resolveLua52WasmPath();
    const probe = new Worker(workerPath);

    const callProbe = <T>(payload: PobWorkerPayload, timeoutMs: number): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const reqId = this.nextId++;
        const timer = setTimeout(() => {
          reject(new Error(`Smoke probe timed out after ${timeoutMs}ms (${payload.type}).`));
        }, timeoutMs);
        const onMsg = (msg: PobWorkerResponse) => {
          if (msg.id !== reqId) return;
          clearTimeout(timer);
          probe.off('message', onMsg);
          if (msg.ok) resolve(msg.result as T);
          else reject(new Error(msg.error));
        };
        probe.on('message', onMsg);
        probe.postMessage({ ...payload, id: reqId });
      });

    try {
      await callProbe(
        {
          type: 'init',
          runtimeDir: path.resolve(runtimeDir),
          runtimeVersion,
          wasmPath,
          debug: false,
        },
        30_000,
      );
      return await callProbe<PobSmokeProbeResult>({ type: 'smokeCheck' }, 20_000);
    } catch (err) {
      return {
        ok: false,
        reasons: [err instanceof Error ? err.message : String(err)],
      };
    } finally {
      void probe.terminate();
    }
  }

  dispose(): void {
    this.workerState = 'stopped';
    this.bootPromise = null;
    this.rejectAllPending(new Error('PoB Lua worker disposed.'));
    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      void w.terminate();
    }
  }

  private sendRpc<T>(payload: PobWorkerPayload, timeoutMs: number): Promise<T> {
    const worker = this.worker;
    if (!worker) {
      return Promise.reject(new Error('PoB Lua worker is not running.'));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`PoB Lua worker timed out after ${timeoutMs}ms (${payload.type}).`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });
      worker.postMessage({ ...payload, id });
    });
  }

  private rejectAllPending(err: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }
}
