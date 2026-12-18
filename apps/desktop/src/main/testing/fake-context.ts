/**
 * Builds a {@link MainContext} for Main-process unit tests: the real plugin registry, a real
 * `JsonSettingsStore` in a temporary directory, an in-memory `LocalSqliteStore`, and `vi.fn()`
 * fakes for the native bridge, network services, window, and host hooks. Test-only.
 *
 * @module
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';
import {
  createDefaultPluginRegistry,
  type EconomySnapshot,
  type PluginPersistedState,
} from '@poetoolkit/core';
import {
  LocalSqliteStore,
  type GameLogEvent,
  type INativeOSBridge,
  type OverlayStatus,
} from '@poetoolkit/native-os';
import { createMainRuntimeState, type MainContext, type MainServices } from '../context.js';
import type { DesktopDebugLoggerHandle } from '../debug-logger.js';
import { JsonSettingsStore } from '../settings-store.js';

/** Options for {@link createTestContext}. */
export interface TestContextOptions {
  /** Persisted plugin states passed to `initializeAll`. */
  plugins?: Record<string, Partial<PluginPersistedState>>;
  /** Whether the dev logger is enabled. Defaults to `false`. */
  debugEnabled?: boolean;
  /** Initial overlay status fields. */
  overlay?: Partial<OverlayStatus>;
  /** Start without a main window. */
  noWindow?: boolean;
}

/** Builds a poe.ninja-style economy snapshot for tests. */
export function economySnapshot(league: string, source: EconomySnapshot['source'] = 'poe.ninja'): EconomySnapshot {
  return { league, updatedAtMs: 1, entriesCount: 3, source };
}

function anyMock() {
  return vi.fn<(...args: any[]) => any>();
}

/**
 * Creates a test context. Call `cleanup()` when done.
 *
 * @param options - Plugins, logging, overlay, and window setup.
 * @returns The context plus handles to every fake.
 */
export async function createTestContext(options: TestContextOptions = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poetoolkit-main-test-'));
  const localDb = new LocalSqliteStore(':memory:');
  const settings = new JsonSettingsStore(tmpDir, null, localDb);
  const registry = createDefaultPluginRegistry();
  await registry.initializeAll(options.plugins ?? {});

  const overlayStatus = {
    platform: 'win32',
    mode: 'companion',
    gameAttached: false,
    gameFocused: false,
    hasUipiAccess: true,
    gameWindowTitle: 'Path of Exile 2',
    driverName: 'test',
    ...options.overlay,
  } as OverlayStatus;

  let gameLogListener: ((event: GameLogEvent) => void) | null = null;
  let overlayListener: ((status: OverlayStatus) => void) | null = null;
  const bridge = {
    platform: 'win32',
    paths: {
      getGameConfigPath: vi.fn(() => null),
      findDefaultClientLogPath: vi.fn(() => null),
      getBuildPlannerDirectory: vi.fn(() => path.join(tmpDir, 'BuildPlanner')),
    },
    overlay: {
      driverName: 'test',
      getStatus: vi.fn(() => overlayStatus),
      setMode: vi.fn((mode: OverlayStatus['mode']) => {
        overlayStatus.mode = mode;
      }),
      focusGameTarget: anyMock(),
      setMousePassthrough: anyMock(),
      onStatusChange: vi.fn((listener: (status: OverlayStatus) => void) => {
        overlayListener = listener;
        return () => {};
      }),
    },
    input: {
      driverName: 'test',
      setBindings: anyMock(),
      captureHoveredItemText: vi.fn(async () => null as string | null),
      sendSingleActionText: vi.fn(async () => ({ ok: true })),
      isSyntheticClipboardActive: vi.fn(() => false),
    },
    gameLog: {
      start: vi.fn(async () => {}),
      stop: anyMock(),
      onEvent: vi.fn((listener: (event: GameLogEvent) => void) => {
        gameLogListener = listener;
        return () => {};
      }),
    },
    browser: {
      detectInstalledBrowsers: vi.fn(() => []),
      openUrl: vi.fn(async () => ({ ok: true })),
    },
    dispose: anyMock(),
  };

  const services = {
    economy: {
      refresh: vi.fn(async (league: string) => economySnapshot(league)),
      exportCache: vi.fn(() => ({ snapshot: economySnapshot('cached'), entries: [] })),
      hydrateCache: vi.fn(() => false),
      getSnapshot: vi.fn(() => economySnapshot('current')),
      lookupItem: vi.fn(() => undefined),
      lookupByName: vi.fn(() => undefined),
    },
    trade: {
      getKnownBaseTypes: vi.fn((): string[] => []),
      loadItemRegistry: vi.fn(async () => 0),
      exportItemRegistryCache: vi.fn(() => [{ type: 'Ring', groupId: 'rings' }]),
      hydrateItemRegistryCache: vi.fn(() => 0),
      loadStatDictionary: vi.fn(async () => 0),
      exportStatDictionaryCache: vi.fn((): unknown[] => []),
      hydrateStatDictionaryCache: vi.fn(() => 0),
      fetchLeagues: vi.fn(async (): Promise<Array<{ id: string }>> => []),
      getRateLimitSnapshot: vi.fn(() => ({})),
      resolveCanonicalBaseType: vi.fn((item: { baseType: string }) => ({ baseType: item.baseType })),
      matchTradeStat: vi.fn(() => null),
      buildQueryPayload: vi.fn(() => ({})),
      search: anyMock(),
    },
    stash: { syncStash: anyMock() },
    wiki: {
      searchArticles: vi.fn(async () => []),
      fetchArticleSummary: vi.fn(async () => null),
    },
    updater: {
      checkForUpdates: vi.fn(async () => ({})),
      getState: vi.fn(() => ({ status: 'idle' })),
      downloadUpdate: vi.fn(async () => {}),
      installAndRestart: vi.fn(async () => {}),
    },
    pob: {
      getRuntimeStatus: vi.fn(() => ({
        ready: false,
        activeVersion: null,
        activeTreeVersion: null,
        activeIsBundled: false,
        workerState: 'stopped' as const,
        updateStatus: 'idle' as const,
        installedVersions: [],
      })),
      runStartupMaintenance: vi.fn(async () => {}),
      syncRuntimeWithPluginState: anyMock(),
      checkRuntimeUpdate: vi.fn(async () => ({})),
      installRuntimeUpdate: vi.fn(async () => ({})),
      rollbackRuntime: vi.fn(async () => ({})),
      listBuilds: vi.fn(() => []),
      getBuild: vi.fn(() => null),
      getActiveBuild: vi.fn(() => null),
      createBuild: vi.fn(async () => ({})),
      saveBuild: vi.fn(async () => ({})),
      cloneBuild: vi.fn(async () => ({})),
      deleteBuild: vi.fn(async () => ({
        builds: [],
        activeBuild: null,
        activeSummary: null,
        deletedPlannerFiles: [],
      })),
      setActiveBuild: vi.fn(async () => ({})),
      importBuild: vi.fn(async () => ({})),
      exportBuild: vi.fn(async () => ({ format: 'code' as const, payload: '' })),
      saveSnapshot: vi.fn(() => ({})),
      listSnapshots: vi.fn(() => []),
      restoreSnapshot: vi.fn(async () => ({})),
      deleteSnapshot: anyMock(),
      calculateBuild: vi.fn(async () => ({})),
      equipItem: vi.fn(async () => ({})),
      updatePassives: vi.fn(async () => ({})),
      evaluateItemDelta: vi.fn(async () => null),
      evaluateNodeDelta: vi.fn(async () => ({})),
      getTreeGraph: vi.fn(async () => ({})),
      getPlannerCatalog: vi.fn(async () => ({ runtimeVersion: '0.26.0', gems: [], uniques: [] })),
      getBuildPlannerDirInfo: vi.fn(() => ({
        resolvedDir: path.join(tmpDir, 'BuildPlanner'),
        defaultDir: path.join(tmpDir, 'BuildPlanner'),
        isCustom: false,
      })),
      exportInGameBuild: vi.fn(async () => ({})),
      syncBuildToInGamePlanner: vi.fn(async () => ({
        ok: true,
        targetDir: path.join(tmpDir, 'BuildPlanner'),
        files: [],
        warnings: [],
      })),
      getArtReport: vi.fn(() => null),
      handleLevelUp: vi.fn(() => true),
      clearLearnedTrackedCharacter: anyMock(),
      getMigrationProgress: vi.fn(() => []),
      saveMigrationProgress: vi.fn((_key: string, ids: string[]) => ids),
      dispose: anyMock(),
    },
  };

  const window = {
    destroyed: false,
    isDestroyed: vi.fn(() => window.destroyed),
    focus: anyMock(),
    minimize: anyMock(),
    getBounds: vi.fn(() => ({ x: 100, y: 100, width: 800, height: 600 })),
    webContents: { send: anyMock(), focus: anyMock() },
  };

  const debug = {
    logger: { log: anyMock() },
    enabled: options.debugEnabled ?? false,
    logFilePath: null,
    close: anyMock(),
  };

  const ctx: MainContext = {
    registry,
    settings,
    localDb,
    nativeBridge: bridge as unknown as INativeOSBridge,
    services: services as unknown as MainServices,
    debug: debug as unknown as DesktopDebugLoggerHandle,
    state: createMainRuntimeState(),
    getMainWindow: () =>
      (options.noWindow ? null : window) as unknown as ReturnType<MainContext['getMainWindow']>,
    log: anyMock(),
    registerHotkeys: anyMock(),
    refreshTrayMenu: anyMock(),
  };

  return {
    ctx,
    bridge,
    services,
    window,
    overlayStatus,
    /** Emits a `Client.txt` event to the subscribed listener. */
    emitGameLog: (event: GameLogEvent) => gameLogListener?.(event),
    /** Emits an overlay status change to the subscribed listener. */
    emitOverlayStatus: (status: OverlayStatus) => overlayListener?.(status),
    /** Push events sent to the renderer, as `[channel, payload]` pairs. */
    sent: () => window.webContents.send.mock.calls as Array<[string, unknown]>,
    tmpDir,
    cleanup: () => {
      localDb.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

/** The value returned by {@link createTestContext}. */
export type TestContext = Awaited<ReturnType<typeof createTestContext>>;
