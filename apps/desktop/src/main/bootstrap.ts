/**
 * Main-process startup: builds the {@link MainContext}, registers IPC, creates the window and
 * tray, attaches the overlay, and starts input and background tasks, in the order documented in
 * the architecture guide.
 *
 * @module
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, clipboard, globalShortcut, protocol, screen, session, type BrowserWindow } from 'electron';
import {
  createDefaultPluginRegistry,
  POB_PLUGIN,
  Poe2WikiClient,
  PoeNinjaEconomyService,
  selectPluginConfig,
  Trade2Client,
  Trade2PublicStashProvider,
  type PluginRegistry,
} from '@poetoolkit/core';
import {
  createNativeOSBridge,
  LocalSqliteStore,
  type INativeOSBridge,
} from '@poetoolkit/native-os';
import { resolveAppVersion } from './app-info.js';
import { subscribeBridgeEvents } from './bridge-events.js';
import {
  createMainRuntimeState,
  sendToRenderer,
  type MainContext,
  type MainServices,
} from './context.js';
import { createDesktopDebugLogger, type DesktopDebugLoggerHandle } from './debug-logger.js';
import { runScreenshotCapture, runSmokeTest } from './diagnostics.js';
import { handleHotkeyAction, registerHotkeys } from './hotkeys.js';
import { registerIpcHandlers } from './ipc/index.js';
import { hydrateServicesFromSqlite } from './services/economy.js';
import { electronNetFetch } from './services/net-fetch.js';
import { PobService } from './services/pob.js';
import { createPobAssetHandler, POB_ASSET_SCHEME } from './pob/asset-protocol.js';
import { runZeroFrictionStartupAutomation } from './services/startup.js';
import { loadInitialStashSnapshot } from './services/stash.js';
import { runSettingsMigrations } from './settings-migrations.js';
import { JsonSettingsStore } from './settings-store.js';
import { createTray, type TrayController } from './tray.js';
import { DesktopUpdateManager } from './updater.js';
import { createMainWindow } from './window.js';

/**
 * Long-lived resources the app-lifecycle handlers release on shutdown. {@link bootstrap} fills
 * each one in as soon as it exists, so a partial startup is still cleaned up.
 */
export interface MainResources {
  /** Dev logger handle. */
  debug?: DesktopDebugLoggerHandle;
  /** Native OS bridge. */
  nativeBridge?: INativeOSBridge;
  /** SQLite store. */
  localDb?: LocalSqliteStore;
  /** Plugin registry. */
  registry?: PluginRegistry;
  /** Path of Building (PoE 2) service owning the headless Lua worker and clipboard observer. */
  pob?: PobService;
  /** Tray icon, or `null` when the platform has none. */
  tray?: TrayController | null;
}

/**
 * Releases whatever {@link MainResources} exist: disposes the plugins, the PoB worker, the native
 * bridge, the SQLite store, the dev logger, and the tray icon. Safe to call more than once.
 *
 * @param resources - The resources filled in by {@link bootstrap}.
 */
export function releaseMainResources(resources: MainResources): void {
  resources.pob?.dispose();
  void resources.registry?.disposeAll();
  resources.nativeBridge?.dispose();
  resources.localDb?.close();
  resources.debug?.close();
  resources.tray?.destroy();
}

/** Enforces a strict Content-Security-Policy on the packaged (`file://`) renderer bundle. */
function installPackagedContentSecurityPolicy(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.url.startsWith('file://')) {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: pob-asset:; connect-src 'self' pob-asset:; object-src 'none'; base-uri 'self';",
          ],
        },
      });
      return;
    }
    callback({ responseHeaders: details.responseHeaders });
  });
}

/**
 * Starts the Main process. Call once, after `app.whenReady()`.
 *
 * Order: dev logger and (packaged) CSP; native bridge; SQLite, settings, and one-time settings
 * migrations; plugin registry;
 * network services hydrated from SQLite; IPC handlers, window, tray, and bridge events; overlay
 * attach, input start, and hotkeys; `Client.txt` tailing; then either an isolated capture or
 * smoke-test run, or the background startup tasks.
 *
 * @param resources - Filled in as resources are created, for the shutdown handlers.
 * @returns Resolves once startup has finished (background tasks keep running).
 */
export async function bootstrap(resources: MainResources): Promise<void> {
  const bootStartMs = Date.now();
  const isCaptureMode = Boolean(process.env.POETOOLKIT_CAPTURE_DIR);
  const isSmokeTest = process.env.POETOOLKIT_SMOKE_TEST === '1';
  const tempUserDataDir =
    isCaptureMode || isSmokeTest
      ? fs.mkdtempSync(path.join(os.tmpdir(), 'poetoolkit-isolated-'))
      : null;
  const userDataDir = tempUserDataDir ?? app.getPath('userData');
  const debug = createDesktopDebugLogger(userDataDir);
  resources.debug = debug;
  const log: MainContext['log'] = (level, scope, event, meta) =>
    debug.logger.log(level, scope, event, meta);
  log('info', 'APP', 'bootstrap:start', {
    version: resolveAppVersion(),
    electron: process.versions.electron,
    platform: process.platform,
    isPackaged: app.isPackaged,
    logFile: debug.logFilePath,
  });

  if (app.isPackaged) {
    installPackagedContentSecurityPolicy();
  }

  const nativeBridge = createNativeOSBridge();
  resources.nativeBridge = nativeBridge;

  // Initialize local SQLite database first so settings, stash, drafts, and API caches hydrate in <15ms
  const localDb = new LocalSqliteStore(path.join(userDataDir, 'poetoolkit.sqlite'));
  resources.localDb = localDb;
  const prunedCacheCount = localDb.pruneExpiredApiCache();

  const defaultLog = isCaptureMode
    ? 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt'
    : nativeBridge.paths.findDefaultClientLogPath();
  const settings = new JsonSettingsStore(userDataDir, defaultLog, localDb);
  const migration = runSettingsMigrations(settings.get());
  if (migration) {
    settings.update(migration.patch);
    log('info', 'APP', 'settings:migrated', { applied: migration.applied });
  }

  let mainWindow: BrowserWindow | null = null;
  const windowRef = { getMainWindow: () => mainWindow };

  // Initialize the Plugin Registry from the persisted plugin states
  const registry = createDefaultPluginRegistry(debug.logger);
  resources.registry = registry;
  await registry.initializeAll(settings.get().plugins);
  settings.update({ plugins: registry.exportPersistedStates() });
  const pobService = new PobService(
    userDataDir,
    localDb,
    electronNetFetch,
    () => selectPluginConfig(registry.listSnapshots(), POB_PLUGIN),
    () => registry.isEnabled(POB_PLUGIN.manifest.id),
    {
      onRuntimeStatus: (status) => {
        log('info', 'POB', `runtime:${status.updateStatus}`, {
          activeVersion: status.activeVersion,
          workerState: status.workerState,
          error: status.error,
        });
        sendToRenderer(windowRef, 'event:pobRuntimeStatus', status);
      },
      onItemDelta: (delta) => {
        sendToRenderer(windowRef, 'event:pobItemDelta', delta);
      },
      onActiveBuildChanged: (payload) => {
        sendToRenderer(windowRef, 'event:pobActiveBuildChanged', payload);
      },
      readClipboardText: () => clipboard.readText(),
      getDefaultBuildPlannerDir: () => nativeBridge.paths.getBuildPlannerDirectory(),
      isSyntheticClipboardActive: () => Boolean(nativeBridge.input.isSyntheticClipboardActive?.()),
      // Only in-game copies matter: never read the system clipboard while PoE 2 is not running
      // or not in front (companion mode), so copies in other apps are never inspected.
      shouldObserveClipboard: () => {
        const st = nativeBridge.overlay.getStatus();
        return (
          st.gameFocused ||
          (st.gameAttached && st.mode === 'interactive' && Boolean(windowRef.getMainWindow()?.isFocused()))
        );
      },
      onClearRuntimePin: (failedVersion) => {
        void registry
          .updatePluginConfig(POB_PLUGIN.manifest.id, { pinnedRuntimeVersion: '' })
          .then(() => {
            settings.update({ plugins: registry.exportPersistedStates() });
            sendToRenderer(windowRef, 'event:pluginsChanged', registry.listSnapshots());
            log('warn', 'POB', 'runtime:pin-cleared-after-boot-failure', { failedVersion });
          })
          .catch(() => {
            // Non-fatal; next boot still falls back cleanly
          });
      },
      log,
      debug: debug.enabled,
    },
  );
  resources.pob = pobService;
  // Tree artwork sheets for the passive tree canvas (pob-asset://<runtime>/<tree>/<sheet>.webp).
  if (!protocol.isProtocolHandled(POB_ASSET_SCHEME)) {
    protocol.handle(
      POB_ASSET_SCHEME,
      createPobAssetHandler({
        listRuntimes: () => localDb.listPobRuntimeVersions(),
        isEnabled: () => registry.isEnabled(POB_PLUGIN.manifest.id),
      }),
    );
  }

  registry.onChange((snapshots) => {
    pobService.syncRuntimeWithPluginState();
    sendToRenderer(windowRef, 'event:pluginsChanged', snapshots);
  });

  const services: MainServices = {
    economy: new PoeNinjaEconomyService(electronNetFetch),
    trade: new Trade2Client(electronNetFetch),
    stash: new Trade2PublicStashProvider(electronNetFetch),
    wiki: new Poe2WikiClient(electronNetFetch),
    updater: new DesktopUpdateManager(
      userDataDir,
      electronNetFetch,
      () => settings.get().updates.githubRepo,
      (state) => {
        log('info', 'UPDATER', `status:${state.status}`, {
          currentVersion: state.currentVersion,
          latestVersion: state.latestVersion,
          downloadPercent: state.downloadPercent,
          error: state.error,
        });
        sendToRenderer(windowRef, 'event:updateStatus', state);
      },
    ),
    pob: pobService,
  };

  const ctx: MainContext = {
    registry,
    settings,
    localDb,
    nativeBridge,
    services,
    debug,
    state: createMainRuntimeState(),
    getMainWindow: windowRef.getMainWindow,
    log,
    registerHotkeys: () => registerHotkeys(ctx),
    refreshTrayMenu: () => resources.tray?.refresh(),
  };

  const initialLeague = settings.get().league;
  const hydration = hydrateServicesFromSqlite(ctx, initialLeague);
  ctx.state.stashSnapshot = loadInitialStashSnapshot(ctx, userDataDir, initialLeague);
  log('info', 'SQLITE', 'hydrated', {
    league: initialLeague,
    prunedExpiredApiCache: prunedCacheCount,
    itemsFresh: hydration.itemsFresh,
    statsFresh: hydration.statsFresh,
    stashItems: ctx.state.stashSnapshot?.items.length ?? 0,
    pluginsLoaded: registry.listSnapshots().length,
    durationMs: Date.now() - bootStartMs,
  });

  registerIpcHandlers(ctx);
  const win = createMainWindow(ctx);
  mainWindow = win;
  resources.tray = createTray(ctx, (action) => void handleHotkeyAction(ctx, action));
  subscribeBridgeEvents(ctx);

  if (!isCaptureMode) {
    await nativeBridge.overlay.attach(win, 'Path of Exile 2', {
      getCursorScreenPoint: () => screen.getCursorScreenPoint(),
      onDebugEvent: debug.enabled ? (event, meta) => log('info', 'OVERLAY', event, meta) : undefined,
    });
  }
  await nativeBridge.input.start({
    globalShortcut,
    isGameFocused: () => nativeBridge.overlay.getStatus().gameFocused,
    isCompanionMode: () => nativeBridge.overlay.getStatus().mode === 'companion',
    onDebugEvent: debug.enabled ? (event, meta) => log('info', 'INPUT', event, meta) : undefined,
  });
  registerHotkeys(ctx);
  log('info', 'APP', 'bootstrap:ready', {
    overlayDriver: nativeBridge.overlay.driverName,
    inputDriver: nativeBridge.input.driverName,
    clientLogPath: settings.get().clientLogPath || null,
    durationMs: Date.now() - bootStartMs,
  });

  win.once('ready-to-show', () => {
    setTimeout(() => {
      if (win.isDestroyed()) return;
      const status = nativeBridge.overlay.getStatus();
      if (!status.gameAttached) {
        nativeBridge.overlay.setMode('companion');
      }
    }, 350);
  });

  const configuredLog = settings.get().clientLogPath;
  if (configuredLog && !isCaptureMode) {
    void nativeBridge.gameLog.start(configuredLog);
  }

  const cleanupIsolatedRun = () => {
    pobService.dispose();
    nativeBridge.dispose();
    localDb.close();
    debug.close();
    if (tempUserDataDir) {
      try {
        fs.rmSync(tempUserDataDir, { recursive: true, force: true });
      } catch {
        // Ignore temp cleanup failure
      }
    }
  };

  if (process.env.POETOOLKIT_CAPTURE_DIR) {
    runScreenshotCapture(ctx, win, process.env.POETOOLKIT_CAPTURE_DIR, cleanupIsolatedRun);
    return;
  }

  if (isSmokeTest) {
    runSmokeTest(ctx, win, cleanupIsolatedRun);
    return;
  }

  runZeroFrictionStartupAutomation(ctx, hydration);
}
