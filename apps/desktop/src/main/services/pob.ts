/**
 * Main-process Path of Building (PoE 2) orchestration service:
 *
 * - Owns the isolated headless Lua 5.2.4 worker ({@link IPobLuaEngine}) and the upstream
 *   GitHub auto-updater ({@link PobRuntimeUpdater}).
 * - Persists builds, snapshots, and cached tree graphs in `LocalSqliteStore`.
 * - Handles full bidirectional import/export (share codes, XML, `pobb.in`), item equips,
 *   passive tree edits, live calculations, and node/item upgrade deltas.
 * - Runs a strictly ToS-compliant, non-blocking clipboard observer for native `Ctrl+C` /
 *   `Ctrl+Alt+C` item copies while ignoring synthetic captures.
 *
 * @module
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  applyPobPassiveTreeEdit,
  buildPobTreeArtReport,
  createBlankPobBuild,
  decodePobShareCode,
  encodePobShareCode,
  equipItemOnBuildDocument,
  exportPobBuildStagesToInGameJson,
  exportPobBuildToInGameJson,
  importInGameBuildJsonToPob,
  normalizeClipboardItemForPob,
  parsePobbInUrl,
  parsePobXml,
  POB_INGAME_BUILD_MAX_BYTES,
  POB_XML_MAX_BYTES,
  PobBuildDocumentSchema,
  prepareClipboardItemForPob,
  sanitizeInGameBuildFilename,
  sanitizePobNodeIds,
  sanitizePobPassiveTreeEdit,
  serializePobXml,
  type DebugLogLevel,
  type DebugLogScope,
  type FetchLike,
  type InGameBuildCodecContext,
  type InGameBuildExportResult,
  type PobAttributeChoice,
  type PobBuildDocument,
  type PobBuildSnapshotRecord,
  type PobCalculationSummary,
  type PobItemDeltaResult,
  type PobNodeDeltaResult,
  type PobPassiveTreeEdit,
  type PobPlannerCatalog,
  type PobPluginConfig,
  type PobRuntimeStatus,
  type PobRuntimeVersionRecord,
  type PobSavedBuildMeta,
  type PobTreeArtReport,
  type PobTreeGraph,
  type PobZlibCodec,
} from '@poetoolkit/core';
import {
  deleteInGameBuildFile,
  resolveBuildPlannerDirectory,
  writeInGameBuildFileAtomic,
  type LocalSqliteStore,
  type StoredPobBuildRecord,
} from '@poetoolkit/native-os';
import type {
  PobActiveBuildChangedPayload,
  PobBuildExportResult,
  PobBuildMutationResult,
  PobBuildPlannerDirInfo,
  PobDeleteBuildResult,
  PobSyncedBuildPlannerFile,
  PobSyncToBuildPlannerRequest,
  PobSyncToBuildPlannerResult,
} from '../ipc-contract.js';
import { isPobEngineError, PobLuaWorkerEngine, type IPobLuaEngine } from '../pob/pob-engine.js';
import { fetchPobbInShareCode, uploadToPobbIn } from '../pob/pob-pobbin.js';
import { PobRuntimeUpdater } from '../pob/pob-updater.js';

export type { PobActiveBuildChangedPayload, PobBuildExportResult, PobBuildMutationResult };

/** Minimum time between successful automatic update checks (conditional requests keep them cheap). */
const POB_UPDATE_CHECK_TTL_MS = 6 * 60 * 60 * 1000;
/** How often the periodic timer wakes up to see whether a check is due, plus random jitter. */
const POB_PERIODIC_CHECK_MS = 60 * 60 * 1000;
const POB_PERIODIC_CHECK_JITTER_MS = 10 * 60 * 1000;
const POB_LAST_CHECK_KEY = 'pob:runtime:lastCheck';
/** `kv_state` key of the character name learned from level-ups (see `handleLevelUp`). */
const TRACKED_CHARACTER_KEY = 'plugin:pob:trackedCharacter';
const POB_TREE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Bump when the exported {@link PobTreeGraph} shape changes (4: filter cross-ascendancy visual connectors). */
const POB_TREE_GRAPH_FORMAT = 4;
/** Bump when the exported {@link PobPlannerCatalog} shape changes. */
const POB_PLANNER_CATALOG_FORMAT = 1;
const POB_AUTO_SYNC_DEBOUNCE_MS = 800;
const CLIPBOARD_POLL_MS = 250;

const NODE_ZLIB_CODEC: PobZlibCodec = {
  deflate: (data: Uint8Array) => new Uint8Array(zlib.deflateSync(Buffer.from(data))),
  inflate: (data: Uint8Array, maxOutputBytes?: number) =>
    new Uint8Array(
      zlib.inflateSync(Buffer.from(data), { maxOutputLength: maxOutputBytes ?? POB_XML_MAX_BYTES }),
    ),
};

/** `supersedeKey`s for latest-wins engine requests (see `PobEngineCallOptions`). */
const NODE_DELTA_SUPERSEDE_KEY = 'node-delta';
const CLIPBOARD_DELTA_SUPERSEDE_KEY = 'item-delta:clipboard';

/** How a saved build is recalculated by {@link PobService.saveBuild}. */
export type PobRecalculateMode = boolean | 'background';

/** Optional host callbacks and test hooks injected into {@link PobService}. */
export interface PobServiceCallbacks {
  /** Called whenever runtime or auto-updater state changes. */
  onRuntimeStatus: (status: PobRuntimeStatus) => void;
  /** Called when a clipboard item upgrade delta finishes calculating. */
  onItemDelta: (delta: PobItemDeltaResult) => void;
  /** Called when the active build or build list mutates. */
  onActiveBuildChanged: (payload: PobActiveBuildChangedPayload) => void;
  /** Reads plain text from the OS clipboard (defaults to empty string when omitted). */
  readClipboardText?: () => string | Promise<string>;
  /** Returns the platform default PoE 2 `BuildPlanner` folder (from `nativeBridge.paths`). */
  getDefaultBuildPlannerDir?: () => string;
  /** Returns `true` while PoEToolkit itself is driving synthetic clipboard capture. */
  isSyntheticClipboardActive?: () => boolean;
  /** Returns `true` when clipboard auto-compare should inspect user copies. */
  shouldObserveClipboard?: () => boolean;
  /** Structured dev logger callback. */
  log?: (level: DebugLogLevel, scope: DebugLogScope, event: string, meta?: Record<string, unknown>) => void;
  /** Injectable Lua worker engine (used by unit tests). */
  engine?: IPobLuaEngine;
  /** Optional override for bundled offline fallback path (used by tests). */
  bundledFallbackOverride?: { zipPath: string; metaPath?: string } | null;
  /** Called when boot fallback switches away from a broken pinned runtime so the stale pin can be cleared. */
  onClearRuntimePin?: (failedVersion: string) => void;
  /** Enables verbose worker diagnostics. */
  debug?: boolean;
}

/**
 * Coordinates the headless upstream `PathOfBuilding-PoE2` Lua worker, auto-updater, SQLite
 * build store, import/export codec, and non-blocking clipboard upgrade delta observer.
 */
export class PobService {
  private readonly engine: IPobLuaEngine;
  private readonly updater: PobRuntimeUpdater;
  private clipboardTimer: ReturnType<typeof setInterval> | null = null;
  private lastClipboardHash = '';
  private clipboardSeeded = false;
  private clipboardPollInFlight = false;
  private clipboardEvalInFlight = false;
  private pendingClipboardText: string | null = null;
  private disposed = false;
  private startupMaintenanceRan = false;
  /** Per-build background recalculation state (latest-wins, one calculation per build at a time). */
  private readonly recalcState = new Map<string, { running: boolean; dirty: boolean }>();
  /** Timer of the next periodic update check (see `schedulePeriodicChecks`). */
  private checkTimer: ReturnType<typeof setTimeout> | null = null;
  /** Debounce timer for automatic `.build` sync into PoE 2's `BuildPlanner` folder. */
  private autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
  /** Build ID currently queued for debounced `.build` auto-sync. */
  private autoSyncBuildId: string | null = null;

  constructor(
    private readonly userDataDir: string,
    private readonly localDb: LocalSqliteStore,
    private readonly fetcher: FetchLike,
    private readonly getConfig: () => PobPluginConfig,
    private readonly isPluginEnabled: () => boolean,
    private readonly callbacks: PobServiceCallbacks,
  ) {
    this.engine = callbacks.engine ?? new PobLuaWorkerEngine(Boolean(callbacks.debug));
    this.updater = new PobRuntimeUpdater(
      this.userDataDir,
      this.localDb,
      this.fetcher,
      this.engine,
      () => this.getConfig().upstreamRepo,
      (status) => this.callbacks.onRuntimeStatus(status),
      callbacks.bundledFallbackOverride,
    );
  }

  /** Returns the current upstream PoB runtime and updater status snapshot. */
  getRuntimeStatus(): PobRuntimeStatus {
    return this.updater.getStatus();
  }

  /**
   * Ensures an extracted upstream PoB runtime exists on disk and starts the headless Lua worker
   * against it.
   */
  async ensureEngineReady(): Promise<PobRuntimeVersionRecord> {
    this.assertUsable();
    const active = await this.updater.ensureActiveRuntimeInstalled();
    if (!active) {
      throw new Error(
        'No PathOfBuilding-PoE2 runtime is installed. Check for updates in Settings → Path of Building.',
      );
    }
    // The plugin may have been disabled (or the app shut down) while the runtime was extracted.
    this.assertUsable();

    const loadedVersion = this.engine.getLoadedRuntimeVersion?.();
    const needsStart =
      this.engine.getWorkerState() !== 'ready' ||
      (loadedVersion !== undefined && loadedVersion !== active.version);
    if (!needsStart) return active;
    try {
      await this.startWorker(active);
      return active;
    } catch (err) {
      // A runtime that cannot boot (e.g. an upstream change the bridge does not handle) is
      // remembered as rejected and the last verified runtime takes over, so PoB keeps working.
      const fallback = await this.fallBackAfterBootFailure(active, err);
      if (!fallback) throw err;
      await this.startWorker(fallback);
      return fallback;
    }
  }

  private async startWorker(runtime: PobRuntimeVersionRecord): Promise<void> {
    this.callbacks.log?.('info', 'POB', 'worker:starting', {
      version: runtime.version,
      treeVersion: runtime.treeVersion,
      isBundled: runtime.isBundled,
    });
    this.callbacks.onRuntimeStatus(this.updater.getStatus());
    await this.engine.ensureStarted(runtime.installPath, runtime.version);
    this.callbacks.onRuntimeStatus(this.updater.getStatus());
    this.callbacks.log?.('info', 'POB', 'worker:ready', {
      version: runtime.version,
      treeVersion: runtime.treeVersion,
    });
  }

  private async fallBackAfterBootFailure(
    failed: PobRuntimeVersionRecord,
    err: unknown,
  ): Promise<PobRuntimeVersionRecord | null> {
    if (this.disposed || !this.isPluginEnabled()) return null;
    if (isPobEngineError(err, 'DISPOSED') || isPobEngineError(err, 'NOT_RUNNING')) return null;
    const message = err instanceof Error ? err.message : String(err);
    // Environment problems (WASM binary missing or modified) would fail for every runtime.
    if (/Lua WASM|rainsi-lua|lua-5\.2\.4\.wasm/i.test(message)) return null;
    const fallback = await this.updater.fallbackAfterBootFailure(failed.version, message);
    this.callbacks.log?.('warn', 'POB', 'runtime:boot-failed', {
      failedVersion: failed.version,
      fallbackVersion: fallback?.version ?? null,
      error: message,
    });
    if (fallback) {
      this.localDb.clearApiCache('pob-tree');
      if (this.getConfig().pinnedRuntimeVersion.trim().toLowerCase() === failed.version.toLowerCase()) {
        this.callbacks.onClearRuntimePin?.(failed.version);
      }
    }
    return fallback;
  }

  private isPinned(): boolean {
    return this.getConfig().pinnedRuntimeVersion.trim() !== '';
  }

  /**
   * Runs one throttled background update check (and, when enabled and not pinned, an automatic
   * install). Skips silently while the plugin is disabled, checks are off, or the last check is
   * still fresh (or a GitHub rate limit has not reset yet).
   */
  async runScheduledUpdateCheck(): Promise<void> {
    if (this.disposed || !this.isPluginEnabled()) return;
    if (!this.getConfig().autoCheckRuntimeUpdates || this.localDb.getCachedApi(POB_LAST_CHECK_KEY)) return;
    const status = await this.checkRuntimeUpdate();
    const latestCfg = this.getConfig();
    if (
      latestCfg.autoInstallRuntimeUpdates &&
      !this.isPinned() &&
      status.updateStatus === 'update-available' &&
      !status.rejectedRelease &&
      !this.disposed &&
      this.isPluginEnabled()
    ) {
      await this.installRuntimeUpdate({ automatic: true });
    }
  }

  /** Re-runs {@link PobService.runScheduledUpdateCheck} about hourly while the app stays open. */
  private schedulePeriodicChecks(): void {
    if (this.checkTimer || this.disposed || !this.isPluginEnabled()) return;
    const jitter = Math.floor(Math.random() * POB_PERIODIC_CHECK_JITTER_MS);
    this.checkTimer = setTimeout(() => {
      this.checkTimer = null;
      void this.runScheduledUpdateCheck()
        .catch((err: unknown) => {
          this.callbacks.log?.('warn', 'POB', 'runtime:periodic-check:error', {
            error: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => this.schedulePeriodicChecks());
    }, POB_PERIODIC_CHECK_MS + jitter);
    this.checkTimer.unref?.();
  }

  private stopPeriodicChecks(): void {
    if (this.checkTimer) {
      clearTimeout(this.checkTimer);
      this.checkTimer = null;
    }
  }

  /**
   * Runs non-blocking startup maintenance: ensures the offline fallback archive is extracted,
   * synchronizes the clipboard observer, runs the throttled GitHub Releases check when enabled,
   * and schedules periodic re-checks while the app stays open.
   */
  async runStartupMaintenance(): Promise<void> {
    if (this.disposed || !this.isPluginEnabled()) return;
    this.startupMaintenanceRan = true;

    try {
      await this.updater.sweepStaleWorkDirs();
      if (await this.updater.refreshBundledFallback({ allowActivateNewer: !this.isPinned() })) {
        // The bundled runtime on disk changed (app update): reload the worker and tree graphs.
        this.engine.dispose();
        this.localDb.clearApiCache('pob-tree');
      }
      await this.updater.ensureActiveRuntimeInstalled();
      this.callbacks.onRuntimeStatus(this.updater.getStatus());
    } catch (err) {
      this.callbacks.log?.('warn', 'POB', 'fallback:extract:error', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    if (this.disposed || !this.isPluginEnabled()) return;

    this.syncClipboardObserver();

    try {
      await this.runScheduledUpdateCheck();
    } catch (err) {
      this.callbacks.log?.('warn', 'POB', 'runtime:startup-check:error', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    if (!this.disposed && this.isPluginEnabled()) {
      this.schedulePeriodicChecks();
    }
  }

  private assertUsable(): void {
    if (this.disposed) {
      throw new Error('Path of Building service has shut down.');
    }
    if (!this.isPluginEnabled()) {
      throw new Error('Path of Building plugin is disabled.');
    }
  }

  /**
   * Reacts immediately to enabling, disabling, or reconfiguring the `pob` plugin: disabling stops
   * the clipboard observer, periodic update checks, and Lua worker immediately; enabling syncs
   * the clipboard observer and ensures startup maintenance / periodic checks are active.
   */
  syncRuntimeWithPluginState(): void {
    const enabled = this.isPluginEnabled();
    if (!enabled) {
      const hadWorker = this.engine.getWorkerState() !== 'stopped';
      this.stopClipboardObserver();
      this.stopPeriodicChecks();
      if (this.autoSyncTimer) {
        clearTimeout(this.autoSyncTimer);
        this.autoSyncTimer = null;
        this.autoSyncBuildId = null;
      }
      this.engine.dispose();
      if (hadWorker) {
        this.callbacks.log?.('info', 'POB', 'plugin:disabled:disposed-worker');
      }
      this.callbacks.onRuntimeStatus(this.updater.getStatus());
      return;
    }
    if (!this.startupMaintenanceRan) {
      void this.runStartupMaintenance();
      return;
    }
    this.syncClipboardObserver();
    this.schedulePeriodicChecks();
  }

  /** Starts or stops the clipboard observer to match the current plugin config and enablement. */
  syncClipboardObserver(): void {
    if (this.disposed || !this.isPluginEnabled() || !this.getConfig().autoCompareClipboardItems) {
      this.stopClipboardObserver();
      return;
    }
    if (this.clipboardTimer) return;

    // Only read the clipboard right now when observation is currently allowed (PoE 2 focused);
    // otherwise seed lazily on the first focused poll tick so non-game clipboard text is never read.
    this.lastClipboardHash = '';
    this.clipboardSeeded = false;
    if (!this.callbacks.shouldObserveClipboard || this.callbacks.shouldObserveClipboard()) {
      void this.pollClipboardOnce();
    }

    this.clipboardTimer = setInterval(() => {
      void this.pollClipboardOnce();
    }, CLIPBOARD_POLL_MS);
  }

  /** Checks GitHub Releases for a newer tagged `PathOfBuilding-PoE2` release. */
  async checkRuntimeUpdate(): Promise<PobRuntimeStatus> {
    const status = await this.updater.checkForUpdates();
    if (status.updateStatus === 'error') {
      // Retry sooner than the normal throttle, but respect a GitHub rate-limit reset time.
      if (status.nextCheckAfterMs && status.nextCheckAfterMs > Date.now()) {
        this.localDb.setCachedApi(
          POB_LAST_CHECK_KEY,
          'pob',
          { checkedAtMs: Date.now(), status: status.updateStatus },
          status.nextCheckAfterMs - Date.now(),
        );
      }
      return status;
    }
    this.localDb.setCachedApi(
      POB_LAST_CHECK_KEY,
      'pob',
      { checkedAtMs: Date.now(), status: status.updateStatus },
      POB_UPDATE_CHECK_TTL_MS,
    );
    return status;
  }

  /** Downloads, smoke-verifies, and atomically activates the latest upstream PoB release. */
  async installRuntimeUpdate(options: { automatic?: boolean } = {}): Promise<PobRuntimeStatus> {
    const prevVersion = this.updater.getStatus().activeVersion;
    const status = await this.updater.installLatestUpdate({
      canStartWorker: () => !this.disposed && this.isPluginEnabled(),
      automatic: options.automatic,
    });
    if (status.activeVersion && status.activeVersion !== prevVersion) {
      this.localDb.clearApiCache('pob-tree');
    }
    return status;
  }

  /** Switches the active PoB runtime back to another installed version and reloads the worker. */
  async rollbackRuntime(version: string): Promise<PobRuntimeStatus> {
    const prevVersion = this.updater.getStatus().activeVersion;
    const status = await this.updater.rollbackToVersion(version, {
      canStartWorker: () => !this.disposed && this.isPluginEnabled(),
    });
    if (status.activeVersion !== prevVersion) {
      this.localDb.clearApiCache('pob-tree');
    }
    return status;
  }

  // ======================== BUILD CRUD & SNAPSHOTS ========================

  /** Lists metadata for all saved PoB 2 builds. */
  listBuilds(): PobSavedBuildMeta[] {
    return this.localDb.listPobBuilds();
  }

  /** Loads one saved PoB 2 build by ID, or `null` when not found. */
  getBuild(id: string): StoredPobBuildRecord | null {
    return this.localDb.getPobBuild(id);
  }

  /** Loads the active PoB 2 build, or `null` when no builds exist yet. */
  getActiveBuild(): StoredPobBuildRecord | null {
    return this.localDb.getActivePobBuild();
  }

  /** Creates a fresh blank PoB 2 build, persists it to SQLite, and calculates its baseline stats. */
  async createBuild(params: {
    name?: string;
    className?: string;
    ascendancyName?: string;
    classId?: number;
    level?: number;
    treeVersion?: string;
    startNodeId?: number;
    activate?: boolean;
  }): Promise<PobBuildMutationResult> {
    const activeRuntime = await this.updater.ensureActiveRuntimeInstalled();
    const treeVersion = params.treeVersion || activeRuntime?.treeVersion || '1_0';
    const doc = createBlankPobBuild({
      id: `pob_${crypto.randomUUID().slice(0, 12)}`,
      name: params.name,
      className: params.className,
      ascendancyName: params.ascendancyName,
      classId: params.classId,
      level: params.level,
      treeVersion,
      startNodeId: params.startNodeId,
    });
    return this.saveBuild(doc, { setActive: params.activate ?? true, recalculate: true });
  }

  /**
   * Validates, serializes, and persists a build document, optionally recalculating its stats.
   *
   * The save itself is synchronous (before the first `await`), so concurrent mutations always
   * read the latest persisted build. With `recalculate: 'background'` the call returns right after
   * saving (`summaryPending: true`) and the fresh summary is broadcast via `onActiveBuildChanged`.
   */
  async saveBuild(
    inputDoc: PobBuildDocument,
    options?: { setActive?: boolean; recalculate?: PobRecalculateMode },
  ): Promise<PobBuildMutationResult> {
    const parsed = PobBuildDocumentSchema.parse({
      ...inputDoc,
      updatedAtMs: Date.now(),
      createdAtMs: inputDoc.createdAtMs || Date.now(),
    });
    const xml = serializePobXml(parsed);
    if (Buffer.byteLength(xml, 'utf8') > POB_XML_MAX_BYTES) {
      throw new Error(`Serialized build XML exceeds ${Math.round(POB_XML_MAX_BYTES / 1048576)} MB limit.`);
    }
    this.localDb.savePobBuild(parsed, xml, { isActive: options?.setActive });

    if (this.getConfig().autoSyncBuildPlanner && this.isPluginEnabled() && !this.disposed) {
      this.scheduleAutoSyncBuildPlanner(parsed.id);
    }

    const recalculate = options?.recalculate ?? true;
    if (recalculate === 'background') {
      const builds = this.localDb.listPobBuilds();
      this.emitActiveBuildSnapshot(builds);
      this.scheduleRecalculation(parsed.id);
      return {
        doc: parsed,
        summary: this.localDb.getPobBuild(parsed.id)?.summary ?? null,
        builds,
        summaryPending: true,
      };
    }

    let summary: PobCalculationSummary | null = null;
    const warnings: string[] = [];
    if (recalculate) {
      try {
        await this.ensureEngineReady();
        summary = await this.engine.calculateBuild(xml);
        this.persistSummaryIfCurrent(parsed.id, xml, summary);
      } catch (err) {
        warnings.push(err instanceof Error ? err.message : 'Build calculation deferred.');
      }
    } else {
      summary = this.localDb.getPobBuild(parsed.id)?.summary ?? null;
    }

    const builds = this.localDb.listPobBuilds();
    this.emitActiveBuildSnapshot(builds);
    return { doc: parsed, summary, builds, warnings: warnings.length > 0 ? warnings : undefined };
  }

  /**
   * Stores `summary` only if the build still has the exact XML it was calculated from, so a slow
   * calculation can never overwrite the summary of a newer edit.
   *
   * @returns `true` when the summary was stored.
   */
  private persistSummaryIfCurrent(buildId: string, calculatedXml: string, summary: PobCalculationSummary): boolean {
    const latest = this.localDb.getPobBuild(buildId);
    if (!latest || latest.xmlText !== calculatedXml) return false;
    this.localDb.updatePobBuildSummary(buildId, summary);
    return true;
  }

  /**
   * Recalculates a build in the background, latest-wins: edits arriving while a calculation runs
   * mark the build dirty, and one more calculation runs on the newest XML afterwards.
   */
  private scheduleRecalculation(buildId: string): void {
    const existing = this.recalcState.get(buildId);
    if (existing?.running) {
      existing.dirty = true;
      return;
    }
    const state = { running: true, dirty: false };
    this.recalcState.set(buildId, state);
    void (async () => {
      let consecutiveErrors = 0;
      try {
        do {
          state.dirty = false;
          const rec = this.localDb.getPobBuild(buildId);
          if (!rec || this.disposed || !this.isPluginEnabled()) break;
          try {
            await this.ensureEngineReady();
            const summary = await this.engine.calculateBuild(rec.xmlText);
            consecutiveErrors = 0;
            if (this.persistSummaryIfCurrent(buildId, rec.xmlText, summary)) {
              this.emitActiveBuildSnapshot(this.localDb.listPobBuilds());
            } else {
              state.dirty = true;
            }
          } catch (err) {
            consecutiveErrors++;
            this.callbacks.log?.('warn', 'POB', 'build:recalculate:error', {
              error: err instanceof Error ? err.message : String(err),
            });
            // If a newer edit arrived while this run failed, allow one retry for the fresher XML;
            // otherwise notify the renderer so `summaryPending` clears instead of hanging forever.
            if (!state.dirty || consecutiveErrors >= 2) {
              this.emitActiveBuildSnapshot(this.localDb.listPobBuilds());
              break;
            }
          }
        } while (state.dirty && !this.disposed);
      } finally {
        state.running = false;
        if (this.recalcState.get(buildId) === state) this.recalcState.delete(buildId);
      }
    })();
  }

  /** Duplicates an existing saved build under a new ID and name. */
  async cloneBuild(id: string, newName?: string): Promise<PobBuildMutationResult> {
    const existing = this.localDb.getPobBuild(id);
    if (!existing) {
      throw new Error(`Build "${id}" was not found.`);
    }
    const now = Date.now();
    const cloned: PobBuildDocument = {
      ...existing.doc,
      id: `pob_${crypto.randomUUID().slice(0, 12)}`,
      name: (newName?.trim() || `${existing.doc.name} (Copy)`).slice(0, 120),
      createdAtMs: now,
      updatedAtMs: now,
    };
    return this.saveBuild(cloned, { setActive: true, recalculate: true });
  }

  private syncedFilesKey(buildId: string): string {
    return `plugin:pob:syncedFiles:${buildId}`;
  }

  private migrationProgressKey(planKey: string): string {
    return `plugin:pob:migration:${this.sha256(planKey).slice(0, 24)}`;
  }

  private recordSyncedPlannerFiles(buildId: string, filenames: string[]): void {
    if (filenames.length === 0) return;
    const key = this.syncedFilesKey(buildId);
    const existing = this.localDb.getJson<string[]>(key) ?? [];
    const seen = new Set<string>(existing.filter((f): f is string => typeof f === 'string' && f.trim().length > 0));
    for (const name of filenames) {
      if (name.trim()) seen.add(sanitizeInGameBuildFilename(name));
    }
    this.localDb.setJson(key, [...seen].slice(-64));
  }

  private collectBuildPlannerFilenames(
    rec: StoredPobBuildRecord,
    snapshots: PobBuildSnapshotRecord[],
  ): Set<string> {
    const out = new Set<string>();
    const tracked = this.localDb.getJson<string[]>(this.syncedFilesKey(rec.doc.id));
    if (Array.isArray(tracked)) {
      for (const name of tracked) {
        if (typeof name === 'string' && name.trim()) {
          out.add(sanitizeInGameBuildFilename(name));
        }
      }
    }
    if (rec.doc.name.trim()) {
      out.add(sanitizeInGameBuildFilename(rec.doc.name));
      for (let i = 0; i < rec.doc.treeSpecs.length; i++) {
        const spec = rec.doc.treeSpecs[i];
        const stageTitle = spec.title?.trim() || `Stage ${i + 1}`;
        out.add(sanitizeInGameBuildFilename(`${rec.doc.name} - ${stageTitle}`));
      }
      for (const snap of snapshots) {
        if (snap.label?.trim()) {
          out.add(sanitizeInGameBuildFilename(`${rec.doc.name} - ${snap.label}`));
        }
      }
    }
    return out;
  }

  /**
   * Deletes a saved build, all of its progression snapshots, and any unclaimed synced `.build`
   * files owned by this build inside PoE 2's `BuildPlanner` folder.
   */
  async deleteBuild(id: string): Promise<PobDeleteBuildResult> {
    if (this.autoSyncBuildId === id && this.autoSyncTimer) {
      clearTimeout(this.autoSyncTimer);
      this.autoSyncTimer = null;
      this.autoSyncBuildId = null;
    }

    const existing = this.localDb.getPobBuild(id);
    const existingSnapshots = existing ? this.localDb.listPobBuildSnapshots(id) : [];
    const candidates = existing
      ? this.collectBuildPlannerFilenames(existing, existingSnapshots)
      : new Set<string>();

    this.localDb.deletePobBuild(id);
    this.localDb.deleteKey(this.syncedFilesKey(id));

    const builds = this.localDb.listPobBuilds();

    // Never remove a .build file if another remaining saved build still claims that same filename.
    const claimedLower = new Set<string>();
    for (const meta of builds) {
      const otherRec = this.localDb.getPobBuild(meta.id);
      if (!otherRec) continue;
      const otherSnaps = this.localDb.listPobBuildSnapshots(meta.id);
      for (const fn of this.collectBuildPlannerFilenames(otherRec, otherSnaps)) {
        claimedLower.add(fn.toLowerCase());
      }
    }

    const deletedPlannerFiles: string[] = [];
    if (candidates.size > 0) {
      const { resolvedDir } = this.getBuildPlannerDirInfo();
      for (const filename of candidates) {
        if (claimedLower.has(filename.toLowerCase())) continue;
        try {
          const removed = await deleteInGameBuildFile(resolvedDir, filename);
          if (removed) deletedPlannerFiles.push(filename);
        } catch (err) {
          this.callbacks.log?.('warn', 'POB', 'build-planner:delete:error', {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    this.callbacks.log?.('info', 'POB', 'build:deleted', {
      deletedPlannerFiles: deletedPlannerFiles.length,
    });

    const active = this.localDb.getActivePobBuild();
    this.emitActiveBuildSnapshot(builds);
    return {
      builds,
      activeBuild: active?.doc ?? null,
      activeSummary: active?.summary ?? null,
      deletedPlannerFiles,
    };
  }

  /** Loads persisted completed migration step IDs for a given migration plan key. */
  getMigrationProgress(planKey: string): string[] {
    const raw = this.localDb.getJson<unknown>(this.migrationProgressKey(planKey));
    if (!Array.isArray(raw)) return [];
    return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, 500);
  }

  /** Persists completed migration step IDs for a given migration plan key. */
  saveMigrationProgress(planKey: string, completedStepIds: string[]): string[] {
    const normalized = Array.from(
      new Set(
        completedStepIds
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .map((v) => v.trim().slice(0, 120)),
      ),
    ).slice(0, 500);
    const key = this.migrationProgressKey(planKey);
    if (normalized.length === 0) {
      this.localDb.deleteKey(key);
    } else {
      this.localDb.setJson(key, normalized);
    }
    return normalized;
  }

  /** Sets a saved build as the active build used for clipboard deltas and HUD guidance. */
  async setActiveBuild(id: string): Promise<PobBuildMutationResult> {
    if (!this.localDb.setActivePobBuild(id)) {
      throw new Error(`Build "${id}" was not found.`);
    }
    const rec = this.localDb.getPobBuild(id);
    if (!rec) {
      throw new Error(`Build "${id}" could not be loaded; its saved data is unreadable.`);
    }
    // Reset any auto-learned character name when switching builds so alt characters are recognized.
    this.localDb.deleteKey(TRACKED_CHARACTER_KEY);
    let summary = rec.summary;
    const warnings: string[] = [];
    if (!summary) {
      try {
        await this.ensureEngineReady();
        summary = await this.engine.calculateBuild(rec.xmlText);
        this.persistSummaryIfCurrent(rec.doc.id, rec.xmlText, summary);
      } catch (err) {
        warnings.push(err instanceof Error ? err.message : 'Unable to calculate active build.');
      }
    }
    const builds = this.localDb.listPobBuilds();
    this.emitActiveBuildSnapshot(builds);
    return {
      doc: rec.doc,
      summary,
      builds,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  /**
   * Imports a PoB 2 build from a share code, raw `<PathOfBuilding2>` XML, `pobb.in` share URL,
   * or PoE 2 native `.build` JSON document, persists it to SQLite, and runs a full upstream Lua calculation.
   */
  async importBuild(params: {
    mode: 'code' | 'xml' | 'pobbin' | 'ingame-json';
    input: string;
    name?: string;
    activate?: boolean;
  }): Promise<PobBuildMutationResult> {
    const trimmed = params.input.trim();
    if (!trimmed) {
      throw new Error('Paste a PoB 2 share code, XML document, pobb.in link, or .build JSON to import.');
    }

    const isInGameJson = params.mode === 'ingame-json' || (params.mode === 'code' && trimmed.startsWith('{'));
    if (isInGameJson) {
      if (Buffer.byteLength(trimmed, 'utf8') > POB_INGAME_BUILD_MAX_BYTES) {
        throw new Error(`In-game .build file is too large (limit ${Math.round(POB_INGAME_BUILD_MAX_BYTES / 1048576)} MB).`);
      }
      const ctx = await this.loadInGameCodecContext();
      const imported = importInGameBuildJsonToPob(trimmed, ctx, {
        id: `pob_${crypto.randomUUID().slice(0, 12)}`,
        name: params.name?.trim() || undefined,
        defaultTreeVersion: this.updater.getStatus().activeTreeVersion ?? '1_0',
      });
      this.callbacks.log?.('info', 'POB', 'build:imported', {
        mode: 'ingame-json',
        className: imported.doc.className,
        ascendancyName: imported.doc.ascendancyName,
        level: imported.doc.level,
        items: imported.doc.items.length,
        skills: imported.doc.skillGroups.length,
        warnings: imported.warnings.length,
      });
      const saved = await this.saveBuild(imported.doc, { setActive: params.activate ?? true, recalculate: true });
      const mergedWarnings = [...imported.warnings, ...(saved.warnings ?? [])];
      return {
        ...saved,
        warnings: mergedWarnings.length > 0 ? mergedWarnings : undefined,
      };
    }

    if (trimmed.length > POB_XML_MAX_BYTES) {
      throw new Error(`Build import is too large (limit ${Math.round(POB_XML_MAX_BYTES / 1048576)} MB).`);
    }

    let xmlText: string;
    let sourceUrl: string | undefined;

    const detectedPobbIn = parsePobbInUrl(trimmed);
    if (params.mode === 'pobbin' || detectedPobbIn) {
      const fetched = await fetchPobbInShareCode(trimmed, this.fetcher, this.localDb);
      sourceUrl = fetched.canonicalUrl;
      if (Buffer.byteLength(fetched.shareCode, 'utf8') > POB_XML_MAX_BYTES) {
        throw new Error(`Build import is too large (limit ${Math.round(POB_XML_MAX_BYTES / 1048576)} MB).`);
      }
      xmlText = fetched.shareCode.startsWith('<')
        ? fetched.shareCode
        : decodePobShareCode(fetched.shareCode, NODE_ZLIB_CODEC);
    } else if (params.mode === 'xml' || trimmed.startsWith('<')) {
      xmlText = trimmed;
    } else {
      xmlText = decodePobShareCode(trimmed, NODE_ZLIB_CODEC);
    }

    const doc = parsePobXml(xmlText, {
      id: `pob_${crypto.randomUUID().slice(0, 12)}`,
      name: params.name?.trim() || undefined,
      sourceUrl,
    });

    this.callbacks.log?.('info', 'POB', 'build:imported', {
      mode: detectedPobbIn ? 'pobbin' : params.mode,
      className: doc.className,
      ascendancyName: doc.ascendancyName,
      level: doc.level,
      items: doc.items.length,
      skills: doc.skillGroups.length,
    });

    return this.saveBuild(doc, { setActive: params.activate ?? true, recalculate: true });
  }

  /** Exports a saved PoB 2 build as a share code, formatted `<PathOfBuilding2>` XML, `pobb.in` URL, or `.build` JSON. */
  async exportBuild(params: {
    buildId: string;
    format: 'code' | 'xml' | 'pobbin' | 'ingame-json';
    specIndex?: number;
  }): Promise<PobBuildExportResult> {
    if (params.format === 'ingame-json') {
      const exported = await this.exportInGameBuild({
        buildId: params.buildId,
        specIndex: params.specIndex,
      });
      return {
        format: 'ingame-json',
        payload: exported.json,
        suggestedFilename: exported.suggestedFilename,
        warnings: exported.warnings.length > 0 ? exported.warnings : undefined,
      };
    }
    const rec = this.localDb.getPobBuild(params.buildId);
    if (!rec) {
      throw new Error(`Build "${params.buildId}" was not found.`);
    }
    const xml = serializePobXml(rec.doc);
    if (params.format === 'xml') {
      return { format: 'xml', payload: xml };
    }
    const shareCode = encodePobShareCode(xml, NODE_ZLIB_CODEC);
    if (params.format === 'code') {
      return { format: 'code', payload: shareCode };
    }
    const uploaded = await uploadToPobbIn(shareCode, this.fetcher);
    return { format: 'pobbin', payload: uploaded.url, url: uploaded.url };
  }

  /** Returns the effective and default PoE 2 `BuildPlanner` directories. */
  getBuildPlannerDirInfo(): PobBuildPlannerDirInfo {
    const defaultDir = path.resolve(
      this.callbacks.getDefaultBuildPlannerDir?.() ??
        path.join(this.userDataDir, 'BuildPlanner'),
    );
    const override = this.getConfig().buildPlannerDirOverride.trim();
    const resolvedDir = resolveBuildPlannerDirectory(
      { getBuildPlannerDirectory: () => defaultDir },
      override,
    );
    return {
      resolvedDir,
      defaultDir,
      isCustom: Boolean(override),
    };
  }

  /** Exports one build stage or progression snapshot to PoE 2's native `.build` JSON format. */
  async exportInGameBuild(params: {
    buildId: string;
    specIndex?: number;
    snapshotId?: string;
    includeStageInName?: boolean;
    author?: string;
  }): Promise<InGameBuildExportResult> {
    const rec = this.localDb.getPobBuild(params.buildId);
    if (!rec) {
      throw new Error(`Build "${params.buildId}" was not found.`);
    }

    let targetDoc = rec.doc;
    let nameOverride: string | undefined;
    let includeStage = params.includeStageInName;

    if (params.snapshotId) {
      const snap = this.localDb
        .listPobBuildSnapshots(rec.doc.id)
        .find((s) => s.id === params.snapshotId);
      if (!snap) {
        throw new Error(`Snapshot "${params.snapshotId}" was not found.`);
      }
      targetDoc = parsePobXml(snap.xmlText, {
        id: rec.doc.id,
        name: rec.doc.name,
        sourceUrl: rec.doc.sourceUrl,
      });
      nameOverride = `${rec.doc.name} - ${snap.label}`;
      includeStage = false;
    }

    const specIdx = params.specIndex ?? targetDoc.activeSpecIndex;
    const clampedSpec = targetDoc.treeSpecs[Math.max(0, Math.min(specIdx, Math.max(0, targetDoc.treeSpecs.length - 1)))];
    const ctx = await this.loadInGameCodecContext(clampedSpec?.treeVersion);

    return exportPobBuildToInGameJson(targetDoc, ctx, {
      specIndex: params.specIndex,
      includeStageInName: includeStage,
      nameOverride,
      author: params.author,
    });
  }

  /**
   * Atomically writes one stage, all stages (`allSpecs: true`), or a progression snapshot of a
   * build directly into PoE 2's watched `BuildPlanner` folder as `.build` JSON file(s).
   */
  async syncBuildToInGamePlanner(
    params: PobSyncToBuildPlannerRequest,
  ): Promise<PobSyncToBuildPlannerResult> {
    const rec = this.localDb.getPobBuild(params.buildId);
    if (!rec) {
      throw new Error(`Build "${params.buildId}" was not found.`);
    }

    const { resolvedDir } = this.getBuildPlannerDirInfo();
    const writtenFiles: PobSyncedBuildPlannerFile[] = [];
    const allWarnings: string[] = [];

    if (params.snapshotId) {
      const exported = await this.exportInGameBuild({
        buildId: rec.doc.id,
        snapshotId: params.snapshotId,
        author: params.author,
      });
      const written = await writeInGameBuildFileAtomic(
        resolvedDir,
        exported.suggestedFilename,
        exported.json,
      );
      writtenFiles.push({
        filename: written.filename,
        filePath: written.filePath,
        stageTitle: exported.build.name,
        specIndex: -1,
        bytesWritten: written.bytesWritten,
        counts: exported.counts,
      });
      allWarnings.push(...exported.warnings);
    } else if (params.allSpecs) {
      const treeVersions = new Set(rec.doc.treeSpecs.map((s) => s.treeVersion).filter(Boolean));
      const primaryTreeVersion =
        treeVersions.size === 1
          ? [...treeVersions][0]
          : (rec.doc.treeSpecs[rec.doc.activeSpecIndex]?.treeVersion ?? undefined);
      const ctx = await this.loadInGameCodecContext(primaryTreeVersion);
      const stageExports = exportPobBuildStagesToInGameJson(rec.doc, ctx, {
        author: params.author,
      });

      for (const stage of stageExports) {
        const written = await writeInGameBuildFileAtomic(
          resolvedDir,
          stage.suggestedFilename,
          stage.json,
        );
        writtenFiles.push({
          filename: written.filename,
          filePath: written.filePath,
          stageTitle: stage.stageTitle,
          specIndex: stage.specIndex,
          bytesWritten: written.bytesWritten,
          counts: stage.counts,
        });
        for (const w of stage.warnings) {
          const tagged = stageExports.length > 1 ? `[${stage.stageTitle}] ${w}` : w;
          if (!allWarnings.includes(tagged)) allWarnings.push(tagged);
        }
      }
    } else {
      const includeStageInName =
        params.specIndex !== undefined && rec.doc.treeSpecs.length > 1;
      const exported = await this.exportInGameBuild({
        buildId: rec.doc.id,
        specIndex: params.specIndex,
        includeStageInName,
        author: params.author,
      });
      const written = await writeInGameBuildFileAtomic(
        resolvedDir,
        exported.suggestedFilename,
        exported.json,
      );
      writtenFiles.push({
        filename: written.filename,
        filePath: written.filePath,
        stageTitle: exported.stageTitle,
        specIndex: exported.specIndex,
        bytesWritten: written.bytesWritten,
        counts: exported.counts,
      });
      allWarnings.push(...exported.warnings);
    }

    this.recordSyncedPlannerFiles(
      rec.doc.id,
      writtenFiles.map((f) => f.filename),
    );

    // Never log local filesystem paths (AGENTS.md logging and privacy invariant).
    this.callbacks.log?.('info', 'POB', 'build-planner:synced', {
      fileCount: writtenFiles.length,
      allSpecs: Boolean(params.allSpecs),
      warnings: allWarnings.length,
    });

    return {
      ok: true,
      targetDir: resolvedDir,
      files: writtenFiles,
      warnings: allWarnings,
    };
  }

  /**
   * Returns the upstream gem, unique, and inventory-slot catalog for `.build` JSON conversion,
   * served from SQLite `api_cache` when available and exported from Lua on cache miss.
   */
  async getPlannerCatalog(): Promise<PobPlannerCatalog> {
    const active = await this.updater.ensureActiveRuntimeInstalled();
    if (!active) {
      throw new Error('No PathOfBuilding-PoE2 runtime is installed.');
    }
    const cacheKey = `pob:catalog:v${POB_PLANNER_CATALOG_FORMAT}:${active.version}:${active.manifestSha256.slice(0, 12)}`;
    const cached = this.localDb.getCachedApi<PobPlannerCatalog>(cacheKey);
    if (cached && Array.isArray(cached.gems) && cached.gems.length > 0) {
      return cached;
    }

    await this.ensureEngineReady();
    if (!this.engine.getPlannerCatalog) {
      return { runtimeVersion: active.version, gems: [], uniques: [] };
    }
    const running = this.updater.getActiveRuntimeRecord() ?? active;
    const runningKey = `pob:catalog:v${POB_PLANNER_CATALOG_FORMAT}:${running.version}:${running.manifestSha256.slice(0, 12)}`;
    const catalog = await this.engine.getPlannerCatalog();
    if (catalog.gems.length > 0) {
      this.localDb.setCachedApi(runningKey, 'pob-tree', catalog, POB_TREE_CACHE_TTL_MS);
    }
    return catalog;
  }

  private async loadInGameCodecContext(treeVersion?: string): Promise<InGameBuildCodecContext> {
    const [treeGraph, catalog] = await Promise.all([
      this.getTreeGraph(treeVersion).catch(() => null),
      this.getPlannerCatalog().catch(() => null),
    ]);
    return { treeGraph, catalog };
  }

  private scheduleAutoSyncBuildPlanner(buildId: string): void {
    if (this.autoSyncTimer) {
      clearTimeout(this.autoSyncTimer);
    }
    this.autoSyncBuildId = buildId;
    this.autoSyncTimer = setTimeout(() => {
      this.autoSyncTimer = null;
      this.autoSyncBuildId = null;
      if (this.disposed || !this.isPluginEnabled() || !this.getConfig().autoSyncBuildPlanner) {
        return;
      }
      // Sync all stages (produces `<BuildName>.build` for 1-stage builds and `<BuildName> - <Stage>.build` for multi-stage builds)
      void this.syncBuildToInGamePlanner({ buildId, allSpecs: true }).catch((err: unknown) => {
        this.callbacks.log?.('warn', 'POB', 'build-planner:auto-sync:error', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }, POB_AUTO_SYNC_DEBOUNCE_MS);
    this.autoSyncTimer.unref?.();
  }

  /** Freezes the current build state into `pob_build_snapshots`. */
  saveSnapshot(buildId: string, label?: string): PobBuildSnapshotRecord {
    const rec = this.localDb.getPobBuild(buildId);
    if (!rec) {
      throw new Error(`Build "${buildId}" was not found.`);
    }
    const snapshot: PobBuildSnapshotRecord = {
      id: `snap_${crypto.randomUUID().slice(0, 12)}`,
      buildId: rec.doc.id,
      label: (label?.trim() || `Level ${rec.doc.level} Snapshot`).slice(0, 80),
      level: rec.doc.level,
      xmlText: serializePobXml(rec.doc),
      summary: rec.summary ?? null,
      createdAtMs: Date.now(),
    };
    this.localDb.savePobBuildSnapshot(snapshot);
    return snapshot;
  }

  /** Lists progression snapshots for a saved build, newest first. */
  listSnapshots(buildId: string): PobBuildSnapshotRecord[] {
    return this.localDb.listPobBuildSnapshots(buildId);
  }

  /** Restores a frozen snapshot back onto the parent build and recalculates it. */
  async restoreSnapshot(buildId: string, snapshotId: string): Promise<PobBuildMutationResult> {
    const existing = this.localDb.getPobBuild(buildId);
    if (!existing) {
      throw new Error(`Build "${buildId}" was not found.`);
    }
    const snap = this.localDb.listPobBuildSnapshots(buildId).find((s) => s.id === snapshotId);
    if (!snap) {
      throw new Error(`Snapshot "${snapshotId}" was not found.`);
    }
    const restored = parsePobXml(snap.xmlText, {
      id: existing.doc.id,
      name: existing.doc.name,
      sourceUrl: existing.doc.sourceUrl,
    });
    restored.createdAtMs = existing.doc.createdAtMs;
    return this.saveBuild(restored, { setActive: existing.isActive, recalculate: true });
  }

  /** Deletes one build progression snapshot by ID. */
  deleteSnapshot(snapshotId: string): void {
    this.localDb.deletePobBuildSnapshot(snapshotId);
  }

  // ======================== CALCULATIONS & BUILD EDITS ========================

  /** Runs an upstream Lua calculation for a saved build (defaults to the active build). */
  async calculateBuild(buildId?: string): Promise<{ buildId: string; summary: PobCalculationSummary }> {
    const rec = buildId ? this.localDb.getPobBuild(buildId) : this.localDb.getActivePobBuild();
    if (!rec) {
      throw new Error('No PoB build found to calculate.');
    }
    await this.ensureEngineReady();
    const summary = await this.engine.calculateBuild(rec.xmlText);
    this.persistSummaryIfCurrent(rec.doc.id, rec.xmlText, summary);
    const builds = this.localDb.listPobBuilds();
    this.emitActiveBuildSnapshot(builds);
    return { buildId: rec.doc.id, summary };
  }

  /** Equips a copied in-game item (or raw PoB item text) into a build slot and recalculates. */
  async equipItem(params: {
    buildId?: string;
    slot: string;
    rawOrPobItemText: string;
    name?: string;
    baseType?: string;
    rarity?: string;
    itemClass?: string;
  }): Promise<PobBuildMutationResult> {
    const rec = params.buildId
      ? this.localDb.getPobBuild(params.buildId)
      : this.localDb.getActivePobBuild();
    if (!rec) {
      throw new Error('No active PoB build found. Create or import a build first.');
    }
    const cleanedText = normalizeClipboardItemForPob(params.rawOrPobItemText);
    const { doc } = equipItemOnBuildDocument(rec.doc, {
      slot: params.slot,
      pobItemText: cleanedText || params.rawOrPobItemText,
      name: params.name,
      baseType: params.baseType,
      rarity: params.rarity,
      itemClass: params.itemClass,
    });
    return this.saveBuild(doc, { setActive: rec.isActive, recalculate: true });
  }

  /**
   * Updates passive tree allocations, planned queue, weapon-set nodes, or character metadata.
   *
   * Prefer `edit` for interactive tree changes: it is applied to the build as currently persisted,
   * so rapid consecutive edits compose instead of overwriting each other. The build is saved and the
   * call returns immediately; its recalculation runs in the background (`summaryPending: true`).
   */
  async updatePassives(params: {
    buildId?: string;
    specIndex?: number;
    edit?: PobPassiveTreeEdit;
    allocatedNodes?: number[];
    plannedNodes?: number[];
    weaponSet1Nodes?: number[];
    weaponSet2Nodes?: number[];
    attributeChoices?: Record<string, PobAttributeChoice>;
    classId?: number;
    ascendClassId?: number;
    className?: string;
    ascendancyName?: string;
    level?: number;
  }): Promise<PobBuildMutationResult> {
    const rec = params.buildId
      ? this.localDb.getPobBuild(params.buildId)
      : this.localDb.getActivePobBuild();
    if (!rec) {
      throw new Error('No active PoB build found.');
    }

    const specIdx = params.specIndex ?? rec.doc.activeSpecIndex;
    const specs =
      rec.doc.treeSpecs.length > 0
        ? rec.doc.treeSpecs.map((s) => ({ ...s }))
        : [
            {
              title: 'Default',
              treeVersion: this.updater.getStatus().activeTreeVersion ?? '1_0',
              classId: 0,
              ascendClassId: 0,
              nodes: [],
              plannedNodes: [],
              weaponSet1Nodes: [],
              weaponSet2Nodes: [],
              sockets: {},
              attributeChoices: {},
            },
          ];

    const targetIdx = Math.max(0, Math.min(Number.isInteger(specIdx) ? specIdx : 0, specs.length - 1));
    const currentSpec = specs[targetIdx];
    const nextNodes =
      params.allocatedNodes !== undefined ? sanitizePobNodeIds(params.allocatedNodes) : currentSpec.nodes;
    const allocatedSet = new Set(nextNodes);
    const nextPlanned =
      params.plannedNodes !== undefined
        ? sanitizePobNodeIds(params.plannedNodes)
        : currentSpec.plannedNodes.filter((n) => !allocatedSet.has(n));

    let nextSpec = {
      ...currentSpec,
      nodes: nextNodes,
      plannedNodes: nextPlanned,
      weaponSet1Nodes:
        params.weaponSet1Nodes !== undefined
          ? sanitizePobNodeIds(params.weaponSet1Nodes)
          : currentSpec.weaponSet1Nodes,
      weaponSet2Nodes:
        params.weaponSet2Nodes !== undefined
          ? sanitizePobNodeIds(params.weaponSet2Nodes)
          : currentSpec.weaponSet2Nodes,
      attributeChoices: params.attributeChoices ?? currentSpec.attributeChoices,
      classId: params.classId ?? currentSpec.classId,
      ascendClassId: params.ascendClassId ?? currentSpec.ascendClassId,
    };
    const edit = params.edit !== undefined ? sanitizePobPassiveTreeEdit(params.edit) : null;
    if (edit) {
      nextSpec = applyPobPassiveTreeEdit(nextSpec, edit);
    }
    // Clear any stale <URL> from an imported build when passives are modified.
    if (
      params.allocatedNodes !== undefined ||
      params.weaponSet1Nodes !== undefined ||
      params.weaponSet2Nodes !== undefined ||
      edit !== null
    ) {
      nextSpec = { ...nextSpec, url: undefined };
    }
    specs[targetIdx] = nextSpec;

    const nextDoc: PobBuildDocument = {
      ...rec.doc,
      activeSpecIndex: targetIdx,
      className: params.className ?? rec.doc.className,
      ascendancyName: params.ascendancyName ?? rec.doc.ascendancyName,
      level: params.level ?? rec.doc.level,
      treeSpecs: specs,
    };

    return this.saveBuild(nextDoc, { setActive: rec.isActive, recalculate: 'background' });
  }

  /**
   * Evaluates a copied in-game PoE 2 item against the active (or specified) PoB build and returns
   * exact DPS, EHP, Spirit, attribute, and resistance deltas per candidate slot.
   */
  async evaluateItemDelta(params: {
    buildId?: string;
    rawItemText: string;
    slot?: string;
    /** Latest-wins key: a newer request with the same key replaces this one while still queued. */
    supersedeKey?: string;
  }): Promise<PobItemDeltaResult | null> {
    const rec = params.buildId
      ? this.localDb.getPobBuild(params.buildId)
      : this.localDb.getActivePobBuild();
    if (!rec) return null;

    const prepared = prepareClipboardItemForPob(params.rawItemText);
    if (!prepared) return null;

    const candidateSlots = params.slot ? [params.slot] : prepared.candidateSlots;
    await this.ensureEngineReady();

    const { comparisons, bestSlot } = await this.engine.evaluateItemDelta(
      {
        buildXml: rec.xmlText,
        pobItemText: prepared.pobItemText,
        candidateSlots,
        itemName: prepared.parsed.name,
        itemBaseType: prepared.parsed.baseType,
        itemRarity: prepared.parsed.rarity,
        itemClass: prepared.parsed.itemClass,
      },
      params.supersedeKey ? { supersedeKey: params.supersedeKey } : undefined,
    );

    if (comparisons.length === 0) return null;

    return {
      buildId: rec.doc.id,
      buildName: rec.doc.name,
      itemName: prepared.parsed.name,
      itemBaseType: prepared.parsed.baseType,
      itemRarity: prepared.parsed.rarity,
      itemClass: prepared.parsed.itemClass,
      itemRawText: params.rawItemText,
      pobItemText: prepared.pobItemText,
      candidateSlots,
      comparisons,
      bestSlot,
      computedAtMs: Date.now(),
    };
  }

  /**
   * Evaluates the exact stat delta of allocating or refunding passive tree node(s) on a build.
   *
   * These are hover previews: requests are coalesced latest-wins, so moving across the tree never
   * queues a backlog of stale calculations (superseded calls reject with a `SUPERSEDED` engine error).
   */
  async evaluateNodeDelta(params: {
    buildId?: string;
    nodeId: number;
    nodeName: string;
    action: 'allocate' | 'refund';
    pathNodeIds: number[];
  }): Promise<PobNodeDeltaResult> {
    const rec = params.buildId
      ? this.localDb.getPobBuild(params.buildId)
      : this.localDb.getActivePobBuild();
    if (!rec) {
      throw new Error('No active PoB build found.');
    }
    await this.ensureEngineReady();
    return this.engine.evaluateNodeDelta(
      {
        buildXml: rec.xmlText,
        nodeId: params.nodeId,
        nodeName: params.nodeName,
        action: params.action,
        pathNodeIds: sanitizePobNodeIds(params.pathNodeIds),
      },
      { supersedeKey: NODE_DELTA_SUPERSEDE_KEY },
    );
  }

  /**
   * Returns the resolved upstream PoE 2 passive skill tree graph, serving from the SQLite
   * `api_cache` when available and exporting from the headless Lua worker on first miss.
   */
  async getTreeGraph(treeVersion?: string): Promise<PobTreeGraph> {
    const active = await this.updater.ensureActiveRuntimeInstalled();
    if (!active) {
      throw new Error('No PathOfBuilding-PoE2 runtime is installed.');
    }
    const targetVersion = treeVersion || active.treeVersion || '1_0';
    // Keyed by export format and runtime file set, so graphs cached before a format change or a
    // bundle refresh (same version, new files) are rebuilt.
    const cacheKey = `pob:tree:v${POB_TREE_GRAPH_FORMAT}:${active.version}:${active.manifestSha256.slice(0, 12)}:${targetVersion}`;
    const cached = this.localDb.getCachedApi<PobTreeGraph>(cacheKey);
    if (cached && Array.isArray(cached.nodes) && cached.nodes.length > 0) {
      return cached;
    }

    await this.ensureEngineReady();
    // Re-read the active runtime AFTER boot in case boot-fallback switched to another version.
    const running = this.updater.getActiveRuntimeRecord() ?? active;
    const runningVersion = treeVersion || running.treeVersion || '1_0';
    const runningCacheKey = `pob:tree:v${POB_TREE_GRAPH_FORMAT}:${running.version}:${running.manifestSha256.slice(0, 12)}:${runningVersion}`;
    const graph = await this.engine.getTreeGraph(runningVersion);
    if (graph.nodes.length > 0) {
      this.localDb.setCachedApi(runningCacheKey, 'pob-tree', graph, POB_TREE_CACHE_TTL_MS);
      await this.reportTreeArtwork(running.installPath, graph);
    }
    return graph;
  }

  /**
   * Builds, stores, and logs the artwork drift report of a freshly exported tree, so a change in
   * upstream's artwork format surfaces as stable issue codes (see `docs/guide/pob-upkeep.md`)
   * instead of silently degraded drawing.
   */
  private async reportTreeArtwork(installPath: string, graph: PobTreeGraph): Promise<void> {
    try {
      let presentSheets: string[] = [];
      if (/^\d+_\d+$/.test(graph.version)) {
        presentSheets = (
          await fs.promises.readdir(path.join(installPath, 'src', 'TreeData', graph.version)).catch(() => [])
        ).filter((name) => name.toLowerCase().endsWith('.webp'));
      }
      const report = buildPobTreeArtReport(graph, { presentSheets });
      this.updater.recordArtReport(report);
      this.callbacks.log?.(report.status === 'ok' ? 'info' : 'warn', 'POB', 'assets:report', {
        runtimeVersion: report.runtimeVersion,
        treeVersion: report.treeVersion,
        status: report.status,
        counts: report.counts,
        issues: report.issues.map((i) => `${i.code}:${i.severity}:${i.count}`),
      });
    } catch (err) {
      this.callbacks.log?.('warn', 'POB', 'assets:report:error', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Returns the full artwork drift report of the active runtime's tree (for Settings and agents).
   *
   * @param treeVersion - Tree version (defaults to the active runtime's latest tree).
   * @returns The report, or `null` when the tree has not been exported yet.
   */
  getArtReport(treeVersion?: string): PobTreeArtReport | null {
    const active = this.updater.getActiveRuntimeRecord();
    if (!active) return null;
    return this.updater.getArtReport(active.version, treeVersion || active.treeVersion);
  }

  /**
   * Decides whether a `Client.txt` level-up belongs to the player (party members' level-ups are
   * logged too) and records it in dev logs.
   *
   * Uses the configured `trackedCharacterName`; otherwise a name learned from the first level-up
   * whose class or ascendancy matches the active build; with no build to compare, the level-up is
   * accepted but nothing is learned.
   *
   * @param event - Parsed level-up line.
   * @returns `true` when it is the player's own character.
   */
  handleLevelUp(event: { characterName: string; className: string; level: number }): boolean | undefined {
    if (this.disposed || !this.isPluginEnabled()) return undefined;
    const isOwnCharacter = this.isOwnCharacter(event);
    this.callbacks.log?.('info', 'POB', 'gamelog:level-up', {
      className: event.className,
      level: event.level,
      isOwnCharacter,
    });
    return isOwnCharacter;
  }

  /** Clears any auto-learned character name so the next matching level-up can re-learn it. */
  clearLearnedTrackedCharacter(): void {
    this.localDb.deleteKey(TRACKED_CHARACTER_KEY);
  }

  /** Character name learned from a level-up matching the active build (see {@link PobService.handleLevelUp}). */
  getTrackedCharacterName(): string | null {
    const configured = this.getConfig().trackedCharacterName.trim();
    return configured || this.localDb.getJson<string>(TRACKED_CHARACTER_KEY);
  }

  private isOwnCharacter(event: { characterName: string; className: string }): boolean {
    const name = event.characterName.trim();
    const tracked = this.getTrackedCharacterName();
    if (tracked) return tracked.toLowerCase() === name.toLowerCase();
    const build = this.localDb.getActivePobBuild();
    if (!build) return true;
    const cls = event.className.trim().toLowerCase();
    const matches = [build.doc.className, build.doc.ascendancyName].some(
      (n) => Boolean(n) && n !== 'None' && n.toLowerCase() === cls,
    );
    if (matches && name) this.localDb.setJson(TRACKED_CHARACTER_KEY, name);
    return matches;
  }

  /** Stops the clipboard observer and terminates the headless Lua worker. */
  dispose(): void {
    this.disposed = true;
    this.stopClipboardObserver();
    if (this.checkTimer) {
      clearTimeout(this.checkTimer);
      this.checkTimer = null;
    }
    if (this.autoSyncTimer) {
      clearTimeout(this.autoSyncTimer);
      this.autoSyncTimer = null;
      this.autoSyncBuildId = null;
    }
    this.recalcState.clear();
    this.engine.dispose();
  }

  // ======================== CLIPBOARD OBSERVER ========================

  private stopClipboardObserver(): void {
    if (this.clipboardTimer) {
      clearInterval(this.clipboardTimer);
      this.clipboardTimer = null;
    }
    this.pendingClipboardText = null;
  }

  private async safeReadClipboard(): Promise<string> {
    try {
      return (await this.callbacks.readClipboardText?.()) ?? '';
    } catch {
      return '';
    }
  }

  private sha256(text: string): string {
    return crypto.createHash('sha256').update(text).digest('hex');
  }

  private async pollClipboardOnce(): Promise<void> {
    if (
      this.clipboardPollInFlight ||
      this.disposed ||
      !this.isPluginEnabled() ||
      !this.getConfig().autoCompareClipboardItems
    ) {
      return;
    }
    if (this.callbacks.isSyntheticClipboardActive?.()) return;
    if (this.callbacks.shouldObserveClipboard && !this.callbacks.shouldObserveClipboard()) return;

    this.clipboardPollInFlight = true;
    let text: string;
    try {
      text = await this.safeReadClipboard();
    } finally {
      this.clipboardPollInFlight = false;
    }

    if (this.disposed || !this.isPluginEnabled() || !this.getConfig().autoCompareClipboardItems) {
      return;
    }
    if (!this.clipboardSeeded) {
      this.lastClipboardHash = text ? this.sha256(text) : '';
      this.clipboardSeeded = true;
      return;
    }
    if (!text || text.length < 24 || text.length > 16_384) return;

    const hash = this.sha256(text);
    if (hash === this.lastClipboardHash) return;
    this.lastClipboardHash = hash;

    // Fast filter before parsing: PoE 2 item tooltips always contain "Item Class:" or "Rarity:"
    if (!text.includes('Item Class:') && !text.includes('Rarity:')) return;
    if (!this.localDb.getActivePobBuild()) return;

    if (this.clipboardEvalInFlight) {
      this.pendingClipboardText = text;
      return;
    }

    void this.runClipboardDelta(text);
  }

  private async runClipboardDelta(rawText: string): Promise<void> {
    this.clipboardEvalInFlight = true;
    try {
      const result = await this.evaluateItemDelta({
        rawItemText: rawText,
        supersedeKey: CLIPBOARD_DELTA_SUPERSEDE_KEY,
      });
      if (result && !this.disposed && this.isPluginEnabled()) {
        this.callbacks.log?.('info', 'POB', 'clipboard:delta:computed', {
          itemClass: result.itemClass,
          bestSlot: result.bestSlot,
          slots: result.candidateSlots.length,
        });
        this.callbacks.onItemDelta(result);
      }
    } catch (err) {
      this.callbacks.log?.('warn', 'POB', 'clipboard:delta:error', {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.clipboardEvalInFlight = false;
      const queued = this.pendingClipboardText;
      this.pendingClipboardText = null;
      if (queued && !this.disposed && this.isPluginEnabled()) {
        void this.runClipboardDelta(queued);
      }
    }
  }

  private emitActiveBuildSnapshot(builds: PobSavedBuildMeta[]): void {
    const active = this.localDb.getActivePobBuild();
    this.callbacks.onActiveBuildChanged({
      build: active?.doc ?? null,
      summary: active?.summary ?? null,
      builds,
    });
  }
}
