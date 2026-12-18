/**
 * Main-process controller for the isolated `worker_threads` PoB Lua calculation engine:
 * manages lazy worker startup, a strictly serialized RPC queue (one request inside the worker at
 * a time, timeouts measured from dispatch), worker recycling after a timeout or crash, latest-wins
 * coalescing of superseded requests, clean termination on plugin disable/shutdown, and disposable
 * smoke-probe workers for auto-update verification.
 *
 * @module
 */
import fs from 'node:fs';
import path from 'node:path';
import { Worker, type ResourceLimits } from 'node:worker_threads';
import type {
  PobCalculationSummary,
  PobItemSlotComparison,
  PobNodeDeltaResult,
  PobPlannerCatalog,
  PobTreeArtReport,
  PobTreeGraph,
} from '@poetoolkit/core';
import type { PobWorkerRequest, PobWorkerResponse } from './pob-worker.js';

type PobWorkerPayload = PobWorkerRequest extends infer R
  ? R extends { id: number }
    ? Omit<R, 'id'>
    : never
  : never;

/**
 * SHA-256 of `rainsi-lua@1.10.4`'s prebuilt `wasm/lua-5.2.4.wasm` (dependency pinned exactly in
 * `apps/desktop/package.json`). Its JS glue (in-memory WASI file system; no network, `fs`, or
 * `child_process` use beyond loading this binary) was reviewed for that version. The worker refuses
 * to load a binary with any other digest, so a dependency bump must update this value deliberately.
 */
export const RAINSI_LUA_524_WASM_SHA256 =
  '8f2b0f33629721e3e3b0ded04b9a0537be23f3e6b7a34135326bf297c551b92d';

/** V8 heap limits applied to every PoB worker so a runaway calculation cannot exhaust Main. */
const POB_WORKER_RESOURCE_LIMITS: ResourceLimits = {
  maxOldGenerationSizeMb: 768,
  maxYoungGenerationSizeMb: 64,
};

/** Stable error codes carried by {@link PobEngineError}. */
export type PobEngineErrorCode =
  | 'SUPERSEDED'
  | 'TIMEOUT'
  | 'DISPOSED'
  | 'NOT_RUNNING'
  | 'WORKER_EXITED'
  | 'WORKER_ERROR';

/** Error raised by {@link PobLuaWorkerEngine}; branch on {@link PobEngineError.code}. */
export class PobEngineError extends Error {
  /**
   * @param code - Stable error code.
   * @param message - Human-readable description.
   */
  constructor(
    readonly code: PobEngineErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PobEngineError';
  }
}

/** Returns `true` when `err` is a {@link PobEngineError}, optionally with the given `code`. */
export function isPobEngineError(err: unknown, code?: PobEngineErrorCode): err is PobEngineError {
  return err instanceof PobEngineError && (code === undefined || err.code === code);
}

/** Per-call RPC options. */
export interface PobEngineCallOptions {
  /**
   * Requests sharing a key are coalesced latest-wins: a newer request rejects any older queued
   * (not yet dispatched) request with the same key with a `SUPERSEDED` {@link PobEngineError}.
   */
  supersedeKey?: string;
}

/** Result of an isolated runtime smoke-verification probe. */
export interface PobSmokeProbeResult {
  /** `true` when the staged runtime booted and passed all calculation + tree sanity checks. */
  ok: boolean;
  /** `true` when failure was caused by a local host/WASM/timeout problem rather than the release itself. */
  transient?: boolean;
  /** Human-readable failure reasons when `ok` is `false`. */
  reasons: string[];
  /** Tree version reported by the staged runtime. */
  treeVersion?: string;
  /** Node count exported by the staged runtime. */
  nodeCount?: number;
  /** Smoke calculation summary when available. */
  summary?: PobCalculationSummary;
  /** Passive tree artwork drift report of the staged runtime (never fails the probe). */
  artReport?: PobTreeArtReport;
}

/** Injectable runtime engine surface for Main services and unit tests. */
export interface IPobLuaEngine {
  /** Current worker lifecycle state. */
  getWorkerState(): 'stopped' | 'starting' | 'ready' | 'error';
  /** Runtime version the live worker was started against, or `null` when none is loaded. */
  getLoadedRuntimeVersion?(): string | null;
  /** Initializes (or reloads) the live worker against `runtimeDir`. */
  ensureStarted(runtimeDir: string, runtimeVersion: string): Promise<{ version: string; treeVersion: string }>;
  /** Calculates a full PoB 2 build XML string. */
  calculateBuild(xml: string): Promise<PobCalculationSummary>;
  /** Exports the resolved upstream passive tree graph. */
  getTreeGraph(treeVersion?: string): Promise<PobTreeGraph>;
  /** Exports the upstream gem, unique, and inventory-slot catalog for `.build` JSON conversion. */
  getPlannerCatalog?(): Promise<PobPlannerCatalog>;
  /** Evaluates a candidate clipboard item across one or more equipment slots. */
  evaluateItemDelta(
    params: {
      buildXml: string;
      pobItemText: string;
      candidateSlots: string[];
      itemName: string;
      itemBaseType: string;
      itemRarity: string;
      itemClass: string;
    },
    options?: PobEngineCallOptions,
  ): Promise<{ comparisons: PobItemSlotComparison[]; bestSlot: string }>;
  /** Evaluates allocating or refunding passive node(s) against a build. */
  evaluateNodeDelta(
    params: {
      buildXml: string;
      nodeId: number;
      nodeName: string;
      action: 'allocate' | 'refund';
      pathNodeIds: number[];
    },
    options?: PobEngineCallOptions,
  ): Promise<PobNodeDeltaResult>;
  /** Spawns a disposable isolated worker to smoke-test a staged runtime before activation. */
  runIsolatedSmokeProbe(runtimeDir: string, runtimeVersion: string): Promise<PobSmokeProbeResult>;
  /** Terminates the live worker immediately and rejects any in-flight or queued calls. */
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

/** RPC kinds with individually configurable timeouts. */
export type PobEngineRpcKind =
  | 'init'
  | 'calculateBuild'
  | 'getTreeGraph'
  | 'evaluateItemDelta'
  | 'evaluateNodeDelta';

/** Default per-request timeouts, measured from dispatch to the worker. */
export const DEFAULT_POB_ENGINE_TIMEOUTS_MS: Readonly<Record<PobEngineRpcKind, number>> = {
  init: 30_000,
  calculateBuild: 15_000,
  getTreeGraph: 20_000,
  evaluateItemDelta: 20_000,
  evaluateNodeDelta: 15_000,
};

/** Construction options for {@link PobLuaWorkerEngine} (overrides are mainly for tests). */
export interface PobLuaWorkerEngineOptions {
  /** Worker script path (defaults to {@link resolvePobWorkerPath}). */
  workerPath?: string;
  /** Lua WASM binary path (defaults to {@link resolveLua52WasmPath}). */
  wasmPath?: string;
  /**
   * Expected SHA-256 of the WASM binary (defaults to {@link RAINSI_LUA_524_WASM_SHA256});
   * `null` skips the check (tests with a stand-in worker).
   */
  wasmSha256?: string | null;
  /** Per-request timeout overrides. */
  timeoutsMs?: Partial<Record<PobEngineRpcKind, number>>;
}

interface QueuedRpc {
  payload: PobWorkerPayload;
  timeoutMs: number;
  supersedeKey?: string;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

interface InFlightRpc {
  id: number;
  entry: QueuedRpc;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Production {@link IPobLuaEngine} backed by an isolated Node `worker_threads` worker.
 *
 * Requests are queued in Main and dispatched one at a time, so each timeout measures only the
 * request's own execution. A timed-out or crashed worker is terminated immediately (a WASM Lua call
 * cannot be interrupted) and the engine moves to `'error'`, so the next
 * {@link IPobLuaEngine.ensureStarted} boots a fresh worker instead of queueing behind a hung one.
 */
export class PobLuaWorkerEngine implements IPobLuaEngine {
  private worker: Worker | null = null;
  private workerState: 'stopped' | 'starting' | 'ready' | 'error' = 'stopped';
  private activeDir: string | null = null;
  private activeVersion: string | null = null;
  private activeTreeVersion = '1_0';
  private generation = 0;
  private nextId = 1;
  private readonly queue: QueuedRpc[] = [];
  private inFlight: InFlightRpc | null = null;
  private bootPromise: Promise<{ version: string; treeVersion: string }> | null = null;
  private readonly timeouts: Record<PobEngineRpcKind, number>;

  /**
   * @param debug - Forward Lua `ConPrintf` output to the console.
   * @param options - Worker/WASM path and timeout overrides.
   */
  constructor(
    private readonly debug = false,
    private readonly options: PobLuaWorkerEngineOptions = {},
  ) {
    this.timeouts = { ...DEFAULT_POB_ENGINE_TIMEOUTS_MS, ...options.timeoutsMs };
  }

  private workerPath(): string {
    return this.options.workerPath ?? resolvePobWorkerPath();
  }

  private wasmPath(): string {
    return this.options.wasmPath ?? resolveLua52WasmPath();
  }

  private wasmSha256(): string | undefined {
    return this.options.wasmSha256 === null
      ? undefined
      : (this.options.wasmSha256 ?? RAINSI_LUA_524_WASM_SHA256);
  }

  getWorkerState(): 'stopped' | 'starting' | 'ready' | 'error' {
    return this.workerState;
  }

  getLoadedRuntimeVersion(): string | null {
    return this.worker && this.workerState === 'ready' ? this.activeVersion : null;
  }

  async ensureStarted(
    runtimeDir: string,
    runtimeVersion: string,
  ): Promise<{ version: string; treeVersion: string }> {
    const normalizedDir = path.resolve(runtimeDir);
    const sameRuntime = this.activeDir === normalizedDir && this.activeVersion === runtimeVersion;
    if (this.worker && this.workerState === 'ready' && sameRuntime) {
      return { version: runtimeVersion, treeVersion: this.activeTreeVersion };
    }
    if (this.bootPromise && sameRuntime) {
      return this.bootPromise;
    }

    this.dispose();
    const gen = this.generation;

    // Resolve paths before spawning the worker so a missing WASM/bundle never leaks a thread or
    // leaves `workerState` stuck in `'starting'`.
    let workerPath: string;
    let wasmPath: string;
    try {
      workerPath = this.workerPath();
      wasmPath = this.wasmPath();
    } catch (err) {
      this.workerState = 'error';
      throw err;
    }

    this.workerState = 'starting';
    this.activeDir = normalizedDir;
    this.activeVersion = runtimeVersion;

    const worker = new Worker(workerPath, { resourceLimits: POB_WORKER_RESOURCE_LIMITS });
    this.worker = worker;

    worker.on('message', (msg: PobWorkerResponse) => {
      if (this.worker !== worker) return;
      this.settleInFlight(msg);
    });
    worker.on('error', (err) => {
      if (this.worker !== worker) return;
      this.recycle(
        new PobEngineError('WORKER_ERROR', `PoB Lua worker crashed: ${err instanceof Error ? err.message : String(err)}`),
      );
    });
    worker.on('exit', (code) => {
      if (this.worker !== worker) return;
      this.recycle(new PobEngineError('WORKER_EXITED', `PoB Lua worker exited (code ${code}).`));
    });

    const boot = this.enqueue<{ version: string; treeVersion: string }>(
      {
        type: 'init',
        runtimeDir: normalizedDir,
        runtimeVersion,
        wasmPath,
        wasmSha256: this.wasmSha256(),
        debug: this.debug,
      },
      this.timeouts.init,
    ).then(
      (res) => {
        if (gen === this.generation) {
          this.workerState = 'ready';
          this.activeTreeVersion = res.treeVersion || this.activeTreeVersion;
        }
        return res;
      },
      (err: unknown) => {
        if (gen === this.generation && this.worker === worker) {
          this.recycle(
            err instanceof PobEngineError
              ? err
              : new PobEngineError('WORKER_ERROR', err instanceof Error ? err.message : String(err)),
          );
        }
        throw err;
      },
    );
    const tracked = boot.finally(() => {
      if (gen === this.generation && this.bootPromise === tracked) {
        this.bootPromise = null;
      }
    });
    this.bootPromise = tracked;
    return tracked;
  }

  async calculateBuild(xml: string): Promise<PobCalculationSummary> {
    return this.enqueue<PobCalculationSummary>({ type: 'calculateBuild', xml }, this.timeouts.calculateBuild);
  }

  async getTreeGraph(treeVersion?: string): Promise<PobTreeGraph> {
    return this.enqueue<PobTreeGraph>({ type: 'getTreeGraph', treeVersion }, this.timeouts.getTreeGraph);
  }

  async getPlannerCatalog(): Promise<PobPlannerCatalog> {
    return this.enqueue<PobPlannerCatalog>({ type: 'getPlannerCatalog' }, this.timeouts.getTreeGraph);
  }

  async evaluateItemDelta(
    params: {
      buildXml: string;
      pobItemText: string;
      candidateSlots: string[];
      itemName: string;
      itemBaseType: string;
      itemRarity: string;
      itemClass: string;
    },
    options?: PobEngineCallOptions,
  ): Promise<{ comparisons: PobItemSlotComparison[]; bestSlot: string }> {
    return this.enqueue<{ comparisons: PobItemSlotComparison[]; bestSlot: string }>(
      { type: 'evaluateItemDelta', ...params },
      this.timeouts.evaluateItemDelta,
      options?.supersedeKey,
    );
  }

  async evaluateNodeDelta(
    params: {
      buildXml: string;
      nodeId: number;
      nodeName: string;
      action: 'allocate' | 'refund';
      pathNodeIds: number[];
    },
    options?: PobEngineCallOptions,
  ): Promise<PobNodeDeltaResult> {
    return this.enqueue<PobNodeDeltaResult>(
      { type: 'evaluateNodeDelta', ...params },
      this.timeouts.evaluateNodeDelta,
      options?.supersedeKey,
    );
  }

  async runIsolatedSmokeProbe(
    runtimeDir: string,
    runtimeVersion: string,
  ): Promise<PobSmokeProbeResult> {
    const workerPath = this.workerPath();
    const wasmPath = this.wasmPath();
    const probe = new Worker(workerPath, { resourceLimits: POB_WORKER_RESOURCE_LIMITS });
    let probeFailure: Error | null = null;
    const failureListeners = new Set<(err: Error) => void>();
    const failProbe = (err: Error) => {
      probeFailure ??= err;
      for (const listener of failureListeners) listener(err);
    };
    probe.on('error', (err) => failProbe(err instanceof Error ? err : new Error(String(err))));
    probe.on('exit', (code) => failProbe(new Error(`Smoke probe worker exited (code ${code}).`)));

    const callProbe = <T>(payload: PobWorkerPayload, timeoutMs: number): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        if (probeFailure) {
          reject(probeFailure);
          return;
        }
        const reqId = this.nextId++;
        const cleanup = () => {
          clearTimeout(timer);
          probe.off('message', onMsg);
          failureListeners.delete(onFailure);
        };
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error(`Smoke probe timed out after ${timeoutMs}ms (${payload.type}).`));
        }, timeoutMs);
        const onFailure = (err: Error) => {
          cleanup();
          reject(err);
        };
        const onMsg = (msg: PobWorkerResponse) => {
          if (msg.id !== reqId) return;
          cleanup();
          if (msg.ok) resolve(msg.result as T);
          else reject(new Error(msg.error));
        };
        failureListeners.add(onFailure);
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
          wasmSha256: this.wasmSha256(),
          debug: false,
        },
        30_000,
      );
      return await callProbe<PobSmokeProbeResult>({ type: 'smokeCheck' }, 20_000);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const transient = /timed out|Lua WASM|rainsi-lua|lua-5\.2\.4\.wasm/i.test(message);
      return {
        ok: false,
        transient,
        reasons: [message],
      };
    } finally {
      void probe.terminate();
    }
  }

  dispose(): void {
    this.generation++;
    this.workerState = 'stopped';
    this.bootPromise = null;
    this.rejectAll(new PobEngineError('DISPOSED', 'PoB Lua worker disposed.'));
    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      void w.terminate();
    }
  }

  /** Terminates a hung or crashed worker and fails every pending call; the next boot starts fresh. */
  private recycle(reason: PobEngineError): void {
    this.generation++;
    this.workerState = 'error';
    this.bootPromise = null;
    this.rejectAll(reason);
    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      void w.terminate();
    }
  }

  private enqueue<T>(payload: PobWorkerPayload, timeoutMs: number, supersedeKey?: string): Promise<T> {
    if (!this.worker) {
      return Promise.reject(new PobEngineError('NOT_RUNNING', 'PoB Lua worker is not running.'));
    }
    return new Promise<T>((resolve, reject) => {
      if (supersedeKey) {
        for (let i = this.queue.length - 1; i >= 0; i--) {
          const queued = this.queue[i];
          if (queued.supersedeKey === supersedeKey) {
            this.queue.splice(i, 1);
            queued.reject(
              new PobEngineError('SUPERSEDED', `PoB request superseded by a newer ${payload.type} request.`),
            );
          }
        }
      }
      const entry: QueuedRpc = {
        payload,
        timeoutMs,
        supersedeKey,
        resolve: resolve as (value: unknown) => void,
        reject,
      };
      // `init` must run before anything else queued against this worker.
      if (payload.type === 'init') this.queue.unshift(entry);
      else this.queue.push(entry);
      this.pump();
    });
  }

  private pump(): void {
    if (this.inFlight || !this.worker) return;
    const entry = this.queue.shift();
    if (!entry) return;
    const id = this.nextId++;
    const timer = setTimeout(() => {
      if (this.inFlight?.id !== id) return;
      this.inFlight = null;
      entry.reject(
        new PobEngineError('TIMEOUT', `PoB Lua worker timed out after ${entry.timeoutMs}ms (${entry.payload.type}).`),
      );
      this.recycle(
        new PobEngineError(
          'TIMEOUT',
          `PoB Lua worker was restarted after a ${entry.payload.type} request timed out.`,
        ),
      );
    }, entry.timeoutMs);
    this.inFlight = { id, entry, timer };
    this.worker.postMessage({ ...entry.payload, id });
  }

  private settleInFlight(msg: PobWorkerResponse): void {
    const current = this.inFlight;
    if (!current || current.id !== msg.id) return;
    clearTimeout(current.timer);
    this.inFlight = null;
    if (msg.ok) current.entry.resolve(msg.result);
    else current.entry.reject(new Error(msg.error));
    this.pump();
  }

  private rejectAll(err: Error): void {
    const current = this.inFlight;
    this.inFlight = null;
    if (current) {
      clearTimeout(current.timer);
      current.entry.reject(err);
    }
    const pending = this.queue.splice(0);
    for (const entry of pending) entry.reject(err);
  }
}
