/**
 * The explicit host context of the Electron Main process.
 *
 * Every Main-process module (IPC handler groups, services, hotkeys, tray, startup tasks) receives
 * one {@link MainContext} instead of reading module-level globals. `bootstrap.ts` builds it once
 * every long-lived object exists, so its members are never `null`.
 *
 * @module
 */
import type { BrowserWindow } from 'electron';
import type {
  DebugLogLevel,
  DebugLogScope,
  Poe2WikiClient,
  PoeNinjaEconomyService,
  PluginRegistry,
  StashSyncSnapshot,
  Trade2Client,
  Trade2PublicStashProvider,
} from '@poetoolkit/core';
import type {
  INativeOSBridge,
  LeagueDetectionResult,
  LocalSqliteStore,
} from '@poetoolkit/native-os';
import { DEFAULT_LEAGUES } from './constants.js';
import type { DesktopDebugLoggerHandle } from './debug-logger.js';
import type { CharacterLevelState } from './ipc-contract.js';
import type { JsonSettingsStore } from './settings-store.js';
import type { PobService } from './services/pob.js';
import type { DesktopUpdateManager } from './updater.js';

export type { CharacterLevelState };

/** Network services Main constructs on Electron `net.fetch`. */
export interface MainServices {
  /** poe.ninja exchange and unique rates. */
  economy: PoeNinjaEconomyService;
  /** GGG Trade2 search, static item/stat registries, and league list. */
  trade: Trade2Client;
  /** GGG public stash tab sync. */
  stash: Trade2PublicStashProvider;
  /** poe2wiki.net search and article summaries. */
  wiki: Poe2WikiClient;
  /** GitHub Releases update checks, downloads, and installs. */
  updater: DesktopUpdateManager;
  /** Headless Path of Building (PoE 2) calculator, build store, updater, and clipboard observer. */
  pob: PobService;
}

/** Mutable runtime state shared by the Main-process modules and sent in `app:getInitialState`. */
export interface MainRuntimeState {
  /** Explicitly started local trackers, cleared when Community Addons is disabled. */
  addonSession?: import('@poetoolkit/core').Session | null;
  /** Zone from the last `zone-entered` `Client.txt` event, or `null` before the first one. */
  currentZone: string | null;
  /** Character level from the last `level-up` `Client.txt` event, or `null` before the first one. */
  characterLevel: CharacterLevelState | null;
  /** League IDs offered in the league picker (live, cached, or {@link DEFAULT_LEAGUES}). */
  availableLeagues: string[];
  /** Result of the last league auto-detection. */
  leagueDetection: LeagueDetectionResult;
  /** Public stash snapshot currently shown to the renderer, or `null` when none is loaded. */
  stashSnapshot: StashSyncSnapshot | null;
}

/**
 * Creates the initial {@link MainRuntimeState}: no zone, the default leagues, the current
 * challenge league as the detected league, and no stash snapshot.
 *
 * @returns A fresh state object.
 */
export function createMainRuntimeState(): MainRuntimeState {
  return {
    currentZone: null,
    characterLevel: null,
    availableLeagues: [...DEFAULT_LEAGUES],
    leagueDetection: {
      league: DEFAULT_LEAGUES[0],
      source: 'active-challenge-default',
      detail: 'Defaulted to current PoE 2 challenge league',
    },
    stashSnapshot: null,
  };
}

/**
 * Everything a Main-process module may use, passed explicitly to each `register…Handlers`
 * function, service, and controller.
 */
export interface MainContext {
  /** The plugin registry, already initialized from `settings.plugins`. */
  readonly registry: PluginRegistry;
  /** Settings store (SQLite `kv_state` with a `settings.json` mirror). */
  readonly settings: JsonSettingsStore;
  /** The `node:sqlite` store for API caches, stash snapshots, and UI drafts. */
  readonly localDb: LocalSqliteStore;
  /** OS adapters (overlay, input, browser, paths, `Client.txt`) from `createNativeOSBridge`. */
  readonly nativeBridge: INativeOSBridge;
  /** Network services. */
  readonly services: MainServices;
  /** Dev logger handle; `enabled` is `false` in packaged builds unless debugging was requested. */
  readonly debug: DesktopDebugLoggerHandle;
  /** Mutable runtime state. */
  readonly state: MainRuntimeState;
  /**
   * Returns the overlay window.
   *
   * @returns The window, or `null` before it has been created.
   */
  getMainWindow(): BrowserWindow | null;
  /**
   * Writes a structured dev-log line (a no-op when debug logging is disabled).
   *
   * @param level - Severity.
   * @param scope - Subsystem tag.
   * @param event - Event name.
   * @param meta - Optional metadata; secrets are redacted by the logger.
   */
  log(level: DebugLogLevel, scope: DebugLogScope, event: string, meta?: Record<string, unknown>): void;
  /** Re-registers plugin and host hotkeys from the current settings and plugin states. */
  registerHotkeys(): void;
  /** Rebuilds the tray menu from the current plugin states (a no-op when there is no tray). */
  refreshTrayMenu(): void;
}

/**
 * Sends a push event to the renderer if the overlay window exists and is not destroyed.
 *
 * @param ctx - Anything that can return the main window.
 * @param channel - Event channel, for example `event:stashSynced`.
 * @param payload - Event payload.
 */
export function sendToRenderer(
  ctx: Pick<MainContext, 'getMainWindow'>,
  channel: string,
  payload: unknown,
): void {
  const win = ctx.getMainWindow();
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, payload);
  }
}
