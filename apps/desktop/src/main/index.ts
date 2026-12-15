import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  screen,
  session,
  shell,
  Tray,
} from 'electron';
import {
  buildLinksForItem,
  createDefaultPluginRegistry,
  DEFAULT_APP_SETTINGS,
  DEFAULT_PANEL_LAYOUTS,
  DEFAULT_STARTER_REGEX_PRESETS,
  estimateItemSellPrice,
  mergePublicTabOrder,
  mergeStashTabOrder,
  parseAccountNameFromPoeHtml,
  parseAccountNameFromPoeProfileUrl,
  parseImportedStashSnapshotJson,
  parsePoE2Item,
  POETOOLKIT_USER_AGENT,
  POETOOLKIT_VERSION,
  Poe2WikiClient,
  PoeNinjaEconomyService,
  searchCodex,
  searchPoE2BaseItems,
  Trade2Client,
  Trade2PublicStashProvider,
  type AppSettings,
  type CodexCategory,
  type DebugLogLevel,
  type DebugLogScope,
  type EconomyPriceEntry,
  type EconomySnapshot,
  type FetchLike,
  type OverlayPanelId,
  type PanelLayoutConfig,
  type ParsedItem,
  type PluginPersistedState,
  type PluginRegistry,
  type RegexSearchPluginConfig,
  type SavedRegexPreset,
  type StashRailCalibration,
  type StashSearchConfig,
  type StashSyncSnapshot,
  type TradeStatEntry,
  type WikiArticleSummary,
  type WikiSearchHit,
} from '@poetoolkit/core';
import {
  createNativeOSBridge,
  detectActivePoE2League,
  detectLocalPoE2AccountName,
  getOverlayWindowOptions,
  LocalSqliteStore,
  type GameLogEvent,
  type HotkeyRegistration,
  type INativeOSBridge,
  type LeagueDetectionResult,
  type LogicalHotkeyAction,
  type OverlayMode,
} from '@poetoolkit/native-os';
import { JsonSettingsStore } from './settings-store.js';
import { DesktopUpdateManager } from './updater.js';
import { createDesktopDebugLogger, type DesktopDebugLoggerHandle } from './debug-logger.js';
import type {
  AccountDetectionResult,
  AnchorPoint,
  HotkeyTriggeredEvent,
  InitialAppState,
  LeagueSyncPayload,
  ParsedItemResponse,
  PluginMutationResult,
  StashAccountDetectedPayload,
  TradeSearchRequest,
  TradeSearchWithEstimateResult,
} from './ipc-contract.js';

const DEFAULT_LEAGUES = [
  'Conquerors of Wraeclast',
  'HC Conquerors of Wraeclast',
  'Standard',
  'Hardcore',
];

// Cache TTLs protecting GGG & poe.ninja APIs from redundant network requests
const ECONOMY_CACHE_TTL_MS = 15 * 60_000;
const LEAGUES_CACHE_TTL_MS = 30 * 60_000;
const TRADE_STATIC_TTL_MS = 24 * 60 * 60_000;
const STASH_AUTO_SYNC_TTL_MS = 10 * 60_000;
const WIKI_SEARCH_TTL_MS = 2 * 60 * 60_000;
const WIKI_SUMMARY_TTL_MS = 6 * 60 * 60_000;
const UPDATE_CHECK_TTL_MS = 4 * 60 * 60_000;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let nativeBridge: INativeOSBridge | null = null;
let localDb: LocalSqliteStore | null = null;
let settingsStore: JsonSettingsStore | null = null;
let economyService: PoeNinjaEconomyService | null = null;
let tradeClient: Trade2Client | null = null;
let stashProvider: Trade2PublicStashProvider | null = null;
let stashSnapshot: StashSyncSnapshot | null = null;
let pluginRegistry: PluginRegistry | null = null;
let debugHandle: DesktopDebugLoggerHandle | null = null;

function resolveAppVersion(): string {
  // During `npm run dev` Electron reports Electron's own version unless packaged; prefer POETOOLKIT_VERSION
  return app.isPackaged ? app.getVersion() : POETOOLKIT_VERSION;
}

/**
 * Resolves our custom multi-platform poetoolkit icon across both dev (`npm run dev`)
 * and packaged Installed/Portable executables (`asarUnpack/assets/*`).
 */
function resolveRuntimeIcon(variant: 'window' | 'tray'): Electron.NativeImage | undefined {
  const appPath = app.getAppPath();
  const unpackedBase = appPath.replace(/app\.asar$/i, 'app.asar.unpacked');
  const candidates =
    variant === 'tray'
      ? [
          path.join(unpackedBase, 'assets', 'tray-icon.png'),
          path.join(appPath, 'assets', 'tray-icon.png'),
          path.resolve(__dirname, '../../../../build/icons/64x64.png'),
          path.resolve(__dirname, '../../../../build/icon.png'),
        ]
      : [
          ...(process.platform === 'win32'
            ? [
                path.join(unpackedBase, 'assets', 'icon.ico'),
                path.join(appPath, 'assets', 'icon.ico'),
                path.resolve(__dirname, '../../../../build/icon.ico'),
              ]
            : []),
          path.join(unpackedBase, 'assets', 'app-icon.png'),
          path.join(appPath, 'assets', 'app-icon.png'),
          path.resolve(__dirname, '../../../../build/icons/256x256.png'),
          path.resolve(__dirname, '../../../../build/icon.png'),
        ];

  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const img = nativeImage.createFromPath(filePath);
        if (!img.isEmpty()) return img;
      }
    } catch {
      // Try next candidate
    }
  }
  return undefined;
}

function syncRegexPluginConfigIntoSettings(nextCfg: RegexSearchPluginConfig): AppSettings {
  const current = settingsStore!.get();
  return settingsStore!.update({
    vendorAutomation: {
      ...current.vendorAutomation,
      autoShowTownPresetBar: nextCfg.autoShowTownPresetBar,
      autoOpenOnVendorDialogue: nextCfg.autoOpenOnVendorDialogue,
    },
    stashSearch: {
      ...current.stashSearch,
      showOverlayArrows: nextCfg.showStashOverlayArrows,
      autoClearOnZoneLeave: nextCfg.autoClearStashOnZoneLeave,
      autoSyncOnStartup: nextCfg.autoSyncPublicStashOnStartup,
    },
    plugins: pluginRegistry!.exportPersistedStates(),
  });
}

function logDev(
  level: DebugLogLevel,
  scope: DebugLogScope,
  event: string,
  meta?: Record<string, unknown>,
): void {
  debugHandle?.logger.log(level, scope, event, meta);
}

/**
 * Registers an IPC handler with automatic execution timing & error logging in dev/debug mode.
 * When debug logging is disabled (packaged builds), registers the raw handler with zero overhead.
 */
function handleIpc<TArgs extends unknown[], TResult>(
  channel: string,
  handler: (ev: Electron.IpcMainInvokeEvent, ...args: TArgs) => Promise<TResult>,
  summarizeArgs?: (...args: TArgs) => Record<string, unknown> | undefined,
): void {
  if (!debugHandle?.enabled) {
    ipcMain.handle(channel, handler as Parameters<typeof ipcMain.handle>[1]);
    return;
  }

  ipcMain.handle(channel, async (ev, ...rawArgs) => {
    const args = rawArgs as TArgs;
    const startMs = Date.now();
    const argMeta = summarizeArgs ? summarizeArgs(...args) : undefined;
    try {
      const result = await handler(ev, ...args);
      // Skip noisy passthrough/draft heartbeat logs unless erroring (overlay adapter already logs them cleanly)
      if (channel !== 'overlay:setMousePassthrough' && channel !== 'storage:saveUiDraft') {
        logDev('debug', 'IPC', channel, {
          ...argMeta,
          durationMs: Date.now() - startMs,
        });
      }
      return result;
    } catch (err) {
      logDev('error', 'IPC', `${channel}:error`, {
        ...argMeta,
        durationMs: Date.now() - startMs,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  });
}
let wikiClient: Poe2WikiClient | null = null;
let updateManager: DesktopUpdateManager | null = null;
let currentZone: string | null = null;
let availableLeagues: string[] = [...DEFAULT_LEAGUES];
let leagueDetection: LeagueDetectionResult = {
  league: DEFAULT_LEAGUES[0],
  source: 'active-challenge-default',
  detail: 'Defaulted to current PoE 2 challenge league',
};

const electronNetFetch: FetchLike = async (url, init) => {
  const response = await net.fetch(url, {
    method: init?.method ?? 'GET',
    headers: init?.headers,
    body: init?.body,
  });
  return {
    ok: response.ok,
    status: response.status,
    headers: {
      get: (name: string) => response.headers.get(name),
    },
    json: () => response.json(),
    text: () => response.text(),
  };
};

/**
 * Hydrates the active stash snapshot from SQLite, seamlessly migrating any legacy
 * `poetoolkit-stash-snapshot.json` file left over from pre-SQLite installs.
 */
function loadInitialStashSnapshot(userDataDir: string, league: string): StashSyncSnapshot | null {
  if (!localDb) return null;
  const fromDb = localDb.getLatestStashSnapshot(league) ?? localDb.getLatestStashSnapshot();
  if (fromDb) return fromDb;

  const legacyPath = path.join(userDataDir, 'poetoolkit-stash-snapshot.json');
  try {
    if (fs.existsSync(legacyPath)) {
      const parsed = JSON.parse(fs.readFileSync(legacyPath, 'utf8')) as StashSyncSnapshot;
      if (parsed && Array.isArray(parsed.items) && Array.isArray(parsed.tabs)) {
        localDb.saveStashSnapshot(parsed);
        fs.unlinkSync(legacyPath);
        return parsed;
      }
    }
  } catch {
    // Non-fatal legacy migration failure
  }
  return null;
}

/**
 * Hydrates `poe.ninja`, GGG `/data/items`, and GGG `/data/stats` from SQLite in <15ms
 * so the app is immediately ready offline and avoids duplicate API requests on restart.
 */
function hydrateServicesFromSqlite(league: string): {
  economyFresh: boolean;
  itemsFresh: boolean;
  statsFresh: boolean;
} {
  let economyFresh = false;
  let itemsFresh = false;
  let statsFresh = false;

  if (!localDb) return { economyFresh, itemsFresh, statsFresh };

  const cachedEconomy = localDb.getCachedApi<{
    snapshot: EconomySnapshot;
    entries: EconomyPriceEntry[];
  }>(`economy:${league.toLowerCase()}`);
  if (cachedEconomy && economyService?.hydrateCache(cachedEconomy)) {
    economyFresh = true;
  }

  const cachedItems = localDb.getCachedApi<Array<{ type: string; groupId: string }>>('trade2:items');
  if (cachedItems && tradeClient && tradeClient.hydrateItemRegistryCache(cachedItems) > 0) {
    itemsFresh = true;
  }

  const cachedStats = localDb.getCachedApi<TradeStatEntry[]>('trade2:stats');
  if (cachedStats && tradeClient && tradeClient.hydrateStatDictionaryCache(cachedStats) > 0) {
    statsFresh = true;
  }

  const cachedLeagues = localDb.getCachedApi<string[]>('trade2:leagues');
  if (cachedLeagues && cachedLeagues.length > 0) {
    availableLeagues = cachedLeagues;
  }

  return { economyFresh, itemsFresh, statsFresh };
}

function saveAndEmitDetectedAccount(
  accountName: string,
  source: 'config-ini' | 'poe-session',
): AppSettings {
  const current = settingsStore!.get();
  const next = settingsStore!.update({
    stashSearch: {
      ...current.stashSearch,
      accountName,
    },
  });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('event:stashAccountDetected', {
      accountName,
      source,
      settings: next,
    } satisfies StashAccountDetectedPayload);
  }
  return next;
}

/**
 * Attempts non-interactive PoE 2 AccountName detection from:
 * 1. Local `poe2_production_Config.ini` (`[LOGIN] account_name=`) — Standalone client
 * 2. Already-authenticated Electron `pathofexile.com` session (`/my-account`) — Steam & Standalone
 */
async function detectPoeAccountSilent(): Promise<AccountDetectionResult> {
  const fromIni = detectLocalPoE2AccountName(nativeBridge?.paths.getGameConfigPath());
  if (fromIni) {
    saveAndEmitDetectedAccount(fromIni, 'config-ini');
    return {
      accountName: fromIni,
      source: 'config-ini',
      detail: 'Detected from poe2_production_Config.ini',
    };
  }

  try {
    const res = await net.fetch('https://www.pathofexile.com/my-account', {
      redirect: 'follow',
      headers: {
        Accept: 'text/html',
        'User-Agent': POETOOLKIT_USER_AGENT,
      },
    });
    const fromUrl = parseAccountNameFromPoeProfileUrl(res.url);
    if (fromUrl) {
      saveAndEmitDetectedAccount(fromUrl, 'poe-session');
      return {
        accountName: fromUrl,
        source: 'poe-session',
        detail: 'Detected from your signed-in pathofexile.com session',
      };
    }
    if (res.ok) {
      const html = await res.text();
      const fromHtml = parseAccountNameFromPoeHtml(html);
      if (fromHtml) {
        saveAndEmitDetectedAccount(fromHtml, 'poe-session');
        return {
          accountName: fromHtml,
          source: 'poe-session',
          detail: 'Detected from your signed-in pathofexile.com session',
        };
      }
    }
  } catch {
    // Offline or Cloudflare challenge -> user can sign in via visible window
  }

  return {
    accountName: null,
    source: 'login-required',
    detail: 'Sign in once via Steam or GGG on pathofexile.com to auto-detect your AccountName#1234.',
  };
}

/**
 * Opens a visible official `pathofexile.com` window (for Trade2 auth or AccountName detection).
 * Automatically captures the signed-in `AccountName#1234` once login finishes (zero anti-bot bypassing).
 */
async function openPoeAuthWindow(options: {
  url: string;
  title: string;
  autoCloseOnAccountDetect: boolean;
}): Promise<void> {
  const authWin = new BrowserWindow({
    width: 1080,
    height: 760,
    title: options.title,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  let detected = false;
  const inspectAuthWindow = async () => {
    if (detected || authWin.isDestroyed()) return;
    try {
      const currentUrl = authWin.webContents.getURL();
      let account = parseAccountNameFromPoeProfileUrl(currentUrl);

      if (!account && currentUrl.startsWith('https://www.pathofexile.com/')) {
        const headerHtml = (await authWin.webContents.executeJavaScript(
          `(() => {
            const el = document.querySelector('.profile-link, #loggedInStatus');
            return el ? el.outerHTML : '';
          })()`,
        )) as string;
        account = parseAccountNameFromPoeHtml(headerHtml || '');
      }

      if (account) {
        detected = true;
        saveAndEmitDetectedAccount(account, 'poe-session');
        if (options.autoCloseOnAccountDetect && !authWin.isDestroyed()) {
          setTimeout(() => {
            if (!authWin.isDestroyed()) authWin.close();
          }, 550);
        }
      }
    } catch {
      // Ignore transient script errors during login navigation
    }
  };

  authWin.webContents.on('did-navigate', () => void inspectAuthWindow());
  authWin.webContents.on('did-finish-load', () => void inspectAuthWindow());

  await authWin.loadURL(options.url);
}

function getRelativeCursorAnchor(): AnchorPoint | undefined {
  if (!mainWindow || mainWindow.isDestroyed()) return undefined;
  const cursor = screen.getCursorScreenPoint();
  const bounds = mainWindow.getBounds();
  return {
    x: Math.max(0, cursor.x - bounds.x),
    y: Math.max(0, cursor.y - bounds.y),
  };
}

async function refreshAndCacheEconomy(league: string): Promise<EconomySnapshot> {
  const snapshot = await economyService!.refresh(league);
  if (snapshot.source === 'poe.ninja' && localDb) {
    localDb.setCachedApi(
      `economy:${league.toLowerCase()}`,
      'economy',
      economyService!.exportCache(),
      ECONOMY_CACHE_TTL_MS,
    );
  }
  return snapshot;
}

async function ensureStaticRegistriesLoaded(force = false): Promise<void> {
  if (!tradeClient) return;
  if (force || tradeClient.getKnownBaseTypes().length === 0) {
    const count = await tradeClient.loadItemRegistry();
    if (count > 0 && localDb) {
      localDb.setCachedApi(
        'trade2:items',
        'trade-static',
        tradeClient.exportItemRegistryCache(),
        TRADE_STATIC_TTL_MS,
      );
    }
  }
  if (force || tradeClient.exportStatDictionaryCache().length === 0) {
    const count = await tradeClient.loadStatDictionary();
    if (count > 0 && localDb) {
      localDb.setCachedApi(
        'trade2:stats',
        'trade-static',
        tradeClient.exportStatDictionaryCache(),
        TRADE_STATIC_TTL_MS,
      );
    }
  }
}

async function enrichParsedItem(item: ParsedItem | null): Promise<ParsedItemResponse> {
  if (!item || !settingsStore || !economyService || !tradeClient) {
    return { item: null, matchedStatIds: {} };
  }
  if (!process.env.POETOOLKIT_SMOKE_TEST && !process.env.POETOOLKIT_CAPTURE_DIR) {
    await ensureStaticRegistriesLoaded(false);
  }
  const resolved = tradeClient.resolveCanonicalBaseType(item);
  const normalizedItem: ParsedItem =
    resolved.baseType && resolved.baseType !== item.baseType
      ? { ...item, baseType: resolved.baseType }
      : item;

  const league = settingsStore.get().league;
  const instantPrice = economyService.lookupItem(normalizedItem);
  const matchedStatIds: Record<string, string> = {};
  for (const mod of normalizedItem.mods) {
    const match = tradeClient.matchTradeStat(mod);
    if (match) {
      matchedStatIds[mod.id] = match.id;
    }
  }
  const queryPayload = tradeClient.buildQueryPayload({
    league,
    item: normalizedItem,
    includeBaseType: true,
    includeRarity: true,
  });
  const estimate = estimateItemSellPrice({
    item: normalizedItem,
    listings: [],
    instantPrice,
    economy: economyService,
    activeModFilterCount: 0,
  });
  return {
    item: normalizedItem,
    instantPrice,
    estimate,
    links: buildLinksForItem(normalizedItem, league, queryPayload),
    matchedStatIds,
  };
}

async function fetchPoe2Leagues(force = false): Promise<string[]> {
  if (!tradeClient) return availableLeagues;
  if (!force && localDb) {
    const cached = localDb.getCachedApi<string[]>('trade2:leagues');
    if (cached && cached.length > 0) {
      availableLeagues = cached;
      return availableLeagues;
    }
  }
  const live = await tradeClient.fetchLeagues();
  if (live.length > 0) {
    availableLeagues = live.map((l) => l.id);
    localDb?.setCachedApi('trade2:leagues', 'trade-static', availableLeagues, LEAGUES_CACHE_TTL_MS);
  }
  return availableLeagues;
}

async function syncAndAutoDetectLeague(forceUpdate = false): Promise<LeagueSyncPayload> {
  const leagues = await fetchPoe2Leagues(forceUpdate);
  const currentSettings = settingsStore!.get();
  const detected = detectActivePoE2League({
    configIniPath: nativeBridge?.paths.getGameConfigPath(),
    clientLogPath: currentSettings.clientLogPath || nativeBridge?.paths.findDefaultClientLogPath(),
    knownLeagues: leagues,
  });
  leagueDetection = detected;

  let nextSettings = currentSettings;
  if ((forceUpdate || currentSettings.autoDetectLeague) && detected.league) {
    if (detected.league !== currentSettings.league) {
      nextSettings = settingsStore!.update({ league: detected.league });
    }
  }

  let economy: EconomySnapshot | undefined;
  const cachedEcon = !forceUpdate
    ? localDb?.getCachedApi<{ snapshot: EconomySnapshot; entries: EconomyPriceEntry[] }>(
        `economy:${nextSettings.league.toLowerCase()}`,
      )
    : null;

  if (cachedEcon && economyService?.hydrateCache(cachedEcon)) {
    economy = economyService.getSnapshot();
  } else {
    economy = await refreshAndCacheEconomy(nextSettings.league);
  }

  const payload: LeagueSyncPayload = {
    availableLeagues: leagues,
    leagueDetection: detected,
    settings: nextSettings,
    economy,
  };

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('event:leagueSync', payload);
  }
  return payload;
}

/**
 * Syncs Public Stash tabs into SQLite while honoring TTL cache freshness unless `force === true`.
 */
async function syncStashWithSqliteCache(
  accountNameOverride?: string,
  force = true,
): Promise<StashSyncSnapshot> {
  const current = settingsStore!.get();
  const accountName = (accountNameOverride ?? current.stashSearch.accountName).trim();
  const league = current.league;

  if (accountName && accountName !== current.stashSearch.accountName) {
    settingsStore!.update({
      stashSearch: {
        ...current.stashSearch,
        accountName,
      },
    });
  }

  // Serve directly from SQLite when fresh and not explicitly forced
  if (!force && accountName && localDb?.isStashFresh(accountName, league, STASH_AUTO_SYNC_TTL_MS)) {
    const cached = localDb.getStashSnapshot(accountName, league);
    if (cached) {
      stashSnapshot = cached;
      return cached;
    }
  }

  const snapshot = await stashProvider!.syncStash({
    accountName,
    league,
    maxItems: 180,
  });

  if (!snapshot.error || snapshot.items.length > 0) {
    stashSnapshot = snapshot;
    localDb?.saveStashSnapshot(snapshot);
    if (snapshot.tabs.length > 0) {
      const latest = settingsStore!.get();
      const mergedPublic = mergePublicTabOrder(
        latest.stashSearch.publicTabOrder,
        snapshot.tabs,
      );
      if (mergedPublic.length !== latest.stashSearch.publicTabOrder.length) {
        settingsStore!.update({
          stashSearch: {
            ...latest.stashSearch,
            publicTabOrder: mergedPublic,
          },
        });
      }
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('event:stashSynced', snapshot);
    }
  }
  return snapshot;
}

function registerHotkeys(): void {
  if (!nativeBridge || !settingsStore) return;
  const hk = settingsStore.get().hotkeys;
  const isEnabled = (id: string) => (pluginRegistry ? pluginRegistry.isEnabled(id) : true);
  const bindings: HotkeyRegistration[] = [
    ...(isEnabled('price-check')
      ? [{ action: 'priceCheck' as const, accelerator: hk.priceCheck, requireGameFocus: false }]
      : []),
    ...(isEnabled('regex-builder')
      ? [{ action: 'regexBuilder' as const, accelerator: hk.regexBuilder, requireGameFocus: false }]
      : []),
    ...(isEnabled('item-lookup')
      ? [{ action: 'itemLookup' as const, accelerator: hk.itemLookup, requireGameFocus: false }]
      : []),
    { action: 'toggleOverlayMode', accelerator: hk.toggleOverlayMode, requireGameFocus: false },
    { action: 'openSettings', accelerator: hk.openSettings, requireGameFocus: false },
  ];

  nativeBridge.input.setBindings(bindings, (action) => {
    void handleHotkeyAction(action);
  });
}

async function handleHotkeyAction(action: LogicalHotkeyAction): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed() || !nativeBridge) return;
  const status = nativeBridge.overlay.getStatus();
  logDev('info', 'INPUT', 'hotkey:action', {
    action,
    mode: status.mode,
    gameAttached: status.gameAttached,
    gameFocused: status.gameFocused,
  });

  if (action === 'toggleOverlayMode') {
    if (status.gameAttached) {
      if (status.mode === 'interactive') {
        nativeBridge.overlay.focusGameTarget();
      } else {
        nativeBridge.overlay.setMode('interactive');
      }
    } else {
      nativeBridge.overlay.setMode(status.mode === 'hidden' ? 'companion' : 'hidden');
    }
    return;
  }

  // Respect runtime plugin enable/disable state for feature hotkeys
  const requiredPluginId =
    action === 'priceCheck'
      ? 'price-check'
      : action === 'regexBuilder'
        ? 'regex-builder'
        : action === 'itemLookup'
          ? 'item-lookup'
          : null;
  if (requiredPluginId && pluginRegistry && !pluginRegistry.isEnabled(requiredPluginId)) {
    mainWindow.webContents.send('event:hotkeyTriggered', {
      action,
      toastMessage: `Plugin "${requiredPluginId}" is currently disabled. Enable it in Settings → General.`,
    } satisfies HotkeyTriggeredEvent);
    return;
  }

  const anchorPoint = getRelativeCursorAnchor();
  let payload: HotkeyTriggeredEvent = { action, anchorPoint };

  if (action === 'priceCheck') {
    const rawText = await nativeBridge.input.captureHoveredItemText(clipboard, true);
    const captured = await enrichParsedItem(rawText ? parsePoE2Item(rawText) : null);

    if (!captured.item && status.gameAttached) {
      mainWindow.webContents.send('event:hotkeyTriggered', {
        action,
        toastMessage: 'Hover an item in Path of Exile 2 before pressing Ctrl+D.',
      } satisfies HotkeyTriggeredEvent);
      return;
    }

    payload = {
      action,
      activeModule: 'price-check',
      capturedItem: captured,
      anchorPoint,
    };
  } else if (action === 'regexBuilder') {
    payload = { action, activeModule: 'regex-builder', anchorPoint };
  } else if (action === 'itemLookup') {
    payload = { action, activeModule: 'item-lookup', anchorPoint };
  } else if (action === 'openSettings') {
    payload = { action, activeModule: 'settings', anchorPoint };
  }

  mainWindow.webContents.send('event:hotkeyTriggered', payload);

  if (status.gameAttached) {
    nativeBridge.overlay.setMode('interactive');
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.focus();
        mainWindow.webContents.focus();
      }
    }, 25);
  } else {
    nativeBridge.overlay.setMode('companion');
  }
}

function refreshTrayMenu(): void {
  if (!tray) return;
  const isEnabled = (id: string) => (pluginRegistry ? pluginRegistry.isEnabled(id) : true);
  const contextMenu = Menu.buildFromTemplate([
    {
      label: `Open PoEToolkit v${resolveAppVersion()}`,
      click: () => {
        const status = nativeBridge?.overlay.getStatus();
        nativeBridge?.overlay.setMode(status?.gameAttached ? 'interactive' : 'companion');
      },
    },
    {
      label: 'Settings & Plugins',
      click: () => void handleHotkeyAction('openSettings'),
    },
    { type: 'separator' },
    {
      label: 'Price Check',
      enabled: isEnabled('price-check'),
      click: () => void handleHotkeyAction('priceCheck'),
    },
    {
      label: 'Stash & Vendor Regex',
      enabled: isEnabled('regex-builder'),
      click: () => void handleHotkeyAction('regexBuilder'),
    },
    {
      label: 'Wiki, Boss & Guide Search',
      enabled: isEnabled('item-lookup'),
      click: () => void handleHotkeyAction('itemLookup'),
    },
    { type: 'separator' },
    {
      label: 'Check for Updates',
      click: () => void updateManager?.checkForUpdates(),
    },
    {
      label: 'Quit PoEToolkit',
      click: () => app.quit(),
    },
  ]);
  tray.setContextMenu(contextMenu);
}

function createTrayIcon(): void {
  try {
    const resolved = resolveRuntimeIcon('tray');
    const fallbackSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#11131a" stroke="#f2c45a" stroke-width="2"/><polygon points="16,5 26,16 16,27 6,16" fill="#c95b16" stroke="#f7ce68" stroke-width="1.5"/></svg>`;
    const icon =
      resolved ??
      nativeImage.createFromDataURL(
        `data:image/svg+xml;base64,${Buffer.from(fallbackSvg).toString('base64')}`,
      );
    tray = new Tray(icon.resize({ width: 16, height: 16 }));
    tray.setToolTip(`PoEToolkit v${resolveAppVersion()} — Path of Exile 2 Overlay`);
    refreshTrayMenu();
    tray.on('click', () => {
      const status = nativeBridge?.overlay.getStatus();
      nativeBridge?.overlay.setMode(status?.gameAttached ? 'interactive' : 'companion');
    });
  } catch {
    // Non-fatal in headless/CI environments
  }
}

function createMainWindow(): BrowserWindow {
  const overlayOpts = getOverlayWindowOptions();
  const windowIcon = resolveRuntimeIcon('window');
  const win = new BrowserWindow({
    ...overlayOpts,
    width: 1040,
    height: 720,
    minWidth: 420,
    minHeight: 360,
    backgroundColor: '#00000000',
    icon: windowIcon,
    title: 'PoEToolkit — Path of Exile 2 Overlay',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      sandbox: false,
    },
  });

  // Strip native Electron/Windows menu bar completely so DWM never paints a top chrome strip
  win.removeMenu();

  // Security hardening: block untrusted popups and external top-level navigations in the overlay shell
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (ev, targetUrl) => {
    const devOrigin = process.env.ELECTRON_RENDERER_URL;
    if (devOrigin && targetUrl.startsWith(devOrigin)) return;
    if (targetUrl.startsWith('file://')) return;
    ev.preventDefault();
    logDev('warn', 'APP', 'security:blocked-navigation', { targetUrl });
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  return win;
}

function registerIpcHandlers(): void {
  ipcMain.on(
    'debug:logAction',
    (
      _ev,
      scope: DebugLogScope,
      event: string,
      meta?: Record<string, unknown>,
      level: DebugLogLevel = 'info',
    ) => {
      logDev(level, scope, event, meta);
    },
  );

  handleIpc('app:getInitialState', async (): Promise<InitialAppState> => {
    return {
      appVersion: resolveAppVersion(),
      settings: settingsStore!.get(),
      plugins: pluginRegistry ? pluginRegistry.listSnapshots() : [],
      overlayStatus: nativeBridge!.overlay.getStatus(),
      economy: economyService!.getSnapshot(),
      rateLimit: tradeClient!.getRateLimitSnapshot(),
      availableLeagues,
      leagueDetection,
      installedBrowsers: nativeBridge!.browser.detectInstalledBrowsers(),
      currentZone,
      stashSnapshot,
      updateState: updateManager!.getState(),
      dbStats: localDb!.getStats(),
      persistedDrafts: {
        regexDraft: localDb!.getJson<Record<string, unknown>>('ui_draft:regexDraft'),
        wikiSearchDraft: localDb!.getJson<Record<string, unknown>>('ui_draft:wikiSearchDraft'),
      },
      debugLoggingEnabled: Boolean(debugHandle?.enabled),
      debugLogPath: debugHandle?.logFilePath ?? null,
    };
  });

  handleIpc('plugins:list', async () => (pluginRegistry ? pluginRegistry.listSnapshots() : []));

  handleIpc(
    'plugins:setEnabled',
    async (_ev, pluginId: string, enabled: boolean): Promise<PluginMutationResult> => {
      if (!pluginRegistry || typeof pluginId !== 'string' || typeof enabled !== 'boolean') {
        return {
          ok: false,
          plugins: pluginRegistry ? pluginRegistry.listSnapshots() : [],
          settings: settingsStore!.get(),
          error: 'Invalid plugin toggle payload.',
        };
      }
      try {
        await pluginRegistry.setEnabled(pluginId, enabled);
        const settings = settingsStore!.update({
          plugins: pluginRegistry.exportPersistedStates(),
        });
        registerHotkeys();
        refreshTrayMenu();
        return {
          ok: true,
          plugins: pluginRegistry.listSnapshots(),
          settings,
        };
      } catch (err) {
        return {
          ok: false,
          plugins: pluginRegistry.listSnapshots(),
          settings: settingsStore!.get(),
          error: err instanceof Error ? err.message : 'Unable to toggle plugin.',
        };
      }
    },
    (pluginId, enabled) => ({ pluginId, enabled }),
  );

  handleIpc(
    'plugins:updateConfig',
    async (
      _ev,
      pluginId: string,
      patch: Record<string, unknown>,
    ): Promise<PluginMutationResult> => {
      if (
        !pluginRegistry ||
        typeof pluginId !== 'string' ||
        !patch ||
        typeof patch !== 'object'
      ) {
        return {
          ok: false,
          plugins: pluginRegistry ? pluginRegistry.listSnapshots() : [],
          settings: settingsStore!.get(),
          error: 'Invalid plugin configuration payload.',
        };
      }
      try {
        const snap = await pluginRegistry.updatePluginConfig(pluginId, patch);
        const settings =
          pluginId === 'regex-builder'
            ? syncRegexPluginConfigIntoSettings(snap.config as RegexSearchPluginConfig)
            : settingsStore!.update({
                plugins: pluginRegistry.exportPersistedStates(),
              });
        return {
          ok: true,
          plugins: pluginRegistry.listSnapshots(),
          settings,
        };
      } catch (err) {
        return {
          ok: false,
          plugins: pluginRegistry.listSnapshots(),
          settings: settingsStore!.get(),
          error: err instanceof Error ? err.message : 'Invalid plugin configuration.',
        };
      }
    },
    (pluginId, patch) => ({ pluginId, keys: patch && typeof patch === 'object' ? Object.keys(patch) : [] }),
  );

  handleIpc(
    'plugins:resetConfig',
    async (_ev, pluginId: string): Promise<PluginMutationResult> => {
      if (!pluginRegistry || typeof pluginId !== 'string') {
        return {
          ok: false,
          plugins: pluginRegistry ? pluginRegistry.listSnapshots() : [],
          settings: settingsStore!.get(),
          error: 'Invalid plugin ID.',
        };
      }
      try {
        const snap = await pluginRegistry.resetPluginConfig(pluginId);
        const settings =
          pluginId === 'regex-builder'
            ? syncRegexPluginConfigIntoSettings(snap.config as RegexSearchPluginConfig)
            : settingsStore!.update({
                plugins: pluginRegistry.exportPersistedStates(),
              });
        return {
          ok: true,
          plugins: pluginRegistry.listSnapshots(),
          settings,
        };
      } catch (err) {
        return {
          ok: false,
          plugins: pluginRegistry.listSnapshots(),
          settings: settingsStore!.get(),
          error: err instanceof Error ? err.message : 'Failed to reset plugin configuration.',
        };
      }
    },
    (pluginId) => ({ pluginId }),
  );

  handleIpc(
    'storage:saveUiDraft',
    async (_ev, key: 'regexDraft' | 'wikiSearchDraft', draft: Record<string, unknown>) => {
      localDb?.setJson(`ui_draft:${key}`, draft);
    },
  );

  handleIpc('storage:getStats', async () => localDb!.getStats());

  handleIpc('storage:clearApiCache', async () => {
    localDb?.clearApiCache();
    return localDb!.getStats();
  });

  handleIpc('updater:check', async () => {
    const res = await updateManager!.checkForUpdates();
    localDb?.setCachedApi('updater:lastCheck', 'updater', { checkedAtMs: Date.now() }, UPDATE_CHECK_TTL_MS);
    return res;
  });

  handleIpc('updater:download', async () => updateManager!.downloadUpdate());

  handleIpc('updater:installAndRestart', async () => updateManager!.installAndRestart());

  handleIpc(
    'settings:update',
    async (_ev, patch: Partial<AppSettings>) => {
      const prev = settingsStore!.get();
      const next = settingsStore!.update(patch);

      if (patch.hotkeys) {
        registerHotkeys();
      }
      if (patch.clientLogPath !== undefined && patch.clientLogPath !== prev.clientLogPath) {
        if (patch.clientLogPath) {
          await nativeBridge!.gameLog.start(patch.clientLogPath);
        } else {
          nativeBridge!.gameLog.stop();
        }
      }
      if (patch.league && patch.league !== prev.league) {
        const cachedStash = localDb?.getLatestStashSnapshot(patch.league);
        if (cachedStash) {
          stashSnapshot = cachedStash;
          mainWindow?.webContents.send('event:stashSynced', cachedStash);
        }
        void refreshAndCacheEconomy(patch.league).then((economy) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('event:leagueSync', {
              availableLeagues,
              leagueDetection,
              settings: next,
              economy,
            } satisfies LeagueSyncPayload);
          }
        });
      }
      return next;
    },
    (patch) => ({ keys: Object.keys(patch) }),
  );

  handleIpc(
    'settings:updatePanelLayout',
    async (_ev, panelId: OverlayPanelId, patch: Partial<PanelLayoutConfig>) => {
      const current = settingsStore!.get();
      const existing = current.panelLayouts[panelId] ?? DEFAULT_PANEL_LAYOUTS[panelId];
      return settingsStore!.update({
        panelLayouts: {
          ...current.panelLayouts,
          [panelId]: {
            ...existing,
            ...patch,
          },
        },
      });
    },
    (panelId, patch) => ({ panelId, ...patch }),
  );

  handleIpc('settings:resetPanelLayouts', async () => {
    return settingsStore!.update({
      panelLayouts: { ...DEFAULT_PANEL_LAYOUTS },
    });
  });

  handleIpc('settings:resetHotkeys', async () => {
    const next = settingsStore!.update({
      hotkeys: { ...DEFAULT_APP_SETTINGS.hotkeys },
    });
    registerHotkeys();
    return next;
  });

  handleIpc('leagues:fetch', async () => fetchPoe2Leagues(true));

  handleIpc('leagues:detect', async () => syncAndAutoDetectLeague(true));

  handleIpc('system:getInstalledBrowsers', async () => {
    return nativeBridge!.browser.detectInstalledBrowsers();
  });

  handleIpc('system:pickCustomBrowserExecutable', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Browser Executable',
      filters: [{ name: 'Executable', extensions: ['exe', 'app', 'sh', '*'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const picked = res.filePaths[0];
    settingsStore!.update({
      preferredBrowserId: 'custom',
      customBrowserPath: picked,
    });
    return picked;
  });

  handleIpc(
    'overlay:setMode',
    async (_ev, mode: OverlayMode) => {
      nativeBridge!.overlay.setMode(mode);
      return nativeBridge!.overlay.getStatus();
    },
    (mode) => ({ mode }),
  );

  handleIpc(
    'overlay:setMousePassthrough',
    async (
      _ev,
      ignore: boolean,
      forward: boolean = true,
      interactiveRect?: { x: number; y: number; width: number; height: number },
    ) => {
      nativeBridge!.overlay.setMousePassthrough(ignore, forward, interactiveRect);
    },
  );

  handleIpc('overlay:focusGame', async () => {
    nativeBridge!.overlay.focusGameTarget();
  });

  handleIpc('overlay:minimize', async () => {
    const status = nativeBridge!.overlay.getStatus();
    if (status.gameAttached) {
      nativeBridge!.overlay.focusGameTarget();
    } else {
      mainWindow?.minimize();
    }
  });

  handleIpc('overlay:close', async () => {
    app.quit();
  });

  handleIpc(
    'market:refreshEconomy',
    async (_ev, league?: string) => {
      const targetLeague = league ?? settingsStore!.get().league;
      return refreshAndCacheEconomy(targetLeague);
    },
    (league) => ({ league }),
  );

  handleIpc('market:parseItem', async (_ev, rawText: string) => {
    return enrichParsedItem(parsePoE2Item(rawText));
  });

  handleIpc('market:captureClipboardItem', async () => {
    const raw = await nativeBridge!.input.captureHoveredItemText(clipboard, true);
    return enrichParsedItem(raw ? parsePoE2Item(raw) : null);
  });

  handleIpc(
    'market:searchTrade2',
    async (_ev, req: TradeSearchRequest): Promise<TradeSearchWithEstimateResult> => {
      const league = settingsStore!.get().league;
      const result = await tradeClient!.search({
        league,
        item: req.item,
        modFilters: req.modFilters,
        includeItemLevel: req.includeItemLevel,
        minItemLevel: req.minItemLevel,
        includeRarity: req.includeRarity,
        includeBaseType: req.includeBaseType,
        corrupted: req.corrupted,
        onlineOnly: req.onlineOnly,
      });

      const activeModFilterCount = req.modFilters.filter((f) => f.enabled).length;
      const instantPrice = economyService!.lookupItem(req.item);
      const estimate = estimateItemSellPrice({
        item: req.item,
        listings: result.listings,
        instantPrice,
        economy: economyService!,
        activeModFilterCount,
      });

      logDev('info', 'MARKET', 'searchTrade2:result', {
        league,
        baseType: req.item.baseType,
        total: result.total,
        listings: result.listings.length,
        activeModFilterCount,
        requiresBrowserAuth: Boolean(result.requiresBrowserAuth),
        error: result.error,
      });

      return {
        ...result,
        estimate,
      };
    },
    (req) => ({
      baseType: req.item.baseType,
      rarity: req.item.rarity,
      enabledMods: req.modFilters.filter((f) => f.enabled).length,
    }),
  );

  handleIpc('market:getRateLimit', async () => tradeClient!.getRateLimitSnapshot());

  handleIpc(
    'regex:searchBaseItems',
    async (_ev, query: string) => {
      const extraOfficial = tradeClient?.getKnownBaseTypes() ?? [];
      return searchPoE2BaseItems(query, extraOfficial, 16);
    },
    (query) => ({ query }),
  );

  handleIpc(
    'regex:savePreset',
    async (_ev, preset: Omit<SavedRegexPreset, 'id' | 'createdAtMs'>) => {
      const current = settingsStore!.get();
      const nextPreset: SavedRegexPreset = {
        ...preset,
        target: preset.target ?? 'both',
        baseItems: preset.baseItems ?? [],
        selectedStats: preset.selectedStats ?? [],
        id: `preset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        createdAtMs: Date.now(),
      };
      return settingsStore!.update({
        savedRegexPresets: [nextPreset, ...current.savedRegexPresets],
      });
    },
    (preset) => ({ name: preset.name, target: preset.target, regex: preset.regex }),
  );

  handleIpc(
    'regex:updatePreset',
    async (_ev, preset: SavedRegexPreset) => {
      const current = settingsStore!.get();
      return settingsStore!.update({
        savedRegexPresets: current.savedRegexPresets.map((p) =>
          p.id === preset.id
            ? {
                ...preset,
                target: preset.target ?? 'both',
                baseItems: preset.baseItems ?? [],
                selectedStats: preset.selectedStats ?? [],
              }
            : p,
        ),
      });
    },
    (preset) => ({ id: preset.id, name: preset.name, target: preset.target, regex: preset.regex }),
  );

  handleIpc('regex:loadStarterPresets', async () => {
    const current = settingsStore!.get();
    const existingNames = new Set(
      current.savedRegexPresets.map((p) => p.name.trim().toLowerCase()),
    );
    const additions: SavedRegexPreset[] = DEFAULT_STARTER_REGEX_PRESETS.filter(
      (s) => !existingNames.has(s.name.trim().toLowerCase()),
    ).map((s, idx) => ({
      ...s,
      id: `starter_${Date.now()}_${idx}`,
      createdAtMs: Date.now() - idx * 10,
    }));
    if (additions.length === 0) return current;
    return settingsStore!.update({
      savedRegexPresets: [...current.savedRegexPresets, ...additions],
    });
  });

  handleIpc(
    'regex:deletePreset',
    async (_ev, id: string) => {
      const current = settingsStore!.get();
      return settingsStore!.update({
        savedRegexPresets: current.savedRegexPresets.filter((p) => p.id !== id),
      });
    },
    (id) => ({ id }),
  );

  handleIpc(
    'regex:togglePinPreset',
    async (_ev, id: string) => {
      const current = settingsStore!.get();
      return settingsStore!.update({
        savedRegexPresets: current.savedRegexPresets.map((p) =>
          p.id === id ? { ...p, pinned: !p.pinned } : p,
        ),
      });
    },
    (id) => ({ id }),
  );

  handleIpc(
    'regex:sendToGame',
    async (_ev, regex: string) => {
      const status = nativeBridge!.overlay.getStatus();
      const focusWaitStart = Date.now();
      if (status.gameAttached) {
        nativeBridge!.overlay.focusGameTarget();
        // Wait for PoE 2 to settle into Win32 foreground focus (electron-overlay-window polls at 83ms)
        const deadline = Date.now() + 220;
        await new Promise((resolve) => setTimeout(resolve, 60));
        while (!nativeBridge!.overlay.getStatus().gameFocused && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 15));
        }
      }
      const afterFocus = nativeBridge!.overlay.getStatus();
      logDev('info', 'INPUT', 'regex:sendToGame:dispatch', {
        regex,
        gameAttached: status.gameAttached,
        gameFocusedAfterWait: afterFocus.gameFocused,
        focusWaitMs: Date.now() - focusWaitStart,
      });
      return nativeBridge!.input.sendSingleActionText(clipboard, regex, 'search-paste', {
        forceDispatch: status.gameAttached,
      });
    },
    (regex) => ({ regex }),
  );

  handleIpc(
    'stash:syncPublic',
    async (_ev, accountNameOverride?: string, force: boolean = true) => {
      const snap = await syncStashWithSqliteCache(accountNameOverride, force);
      logDev('info', 'STASH', 'syncPublic:done', {
        accountName: snap.accountName,
        league: snap.league,
        items: snap.items.length,
        tabs: snap.tabs.length,
        error: snap.error,
      });
      return snap;
    },
    (accountName, force) => ({ accountName, force }),
  );

  handleIpc(
    'stash:detectAccount',
    async (_ev, openLoginIfNeeded: boolean = true) => {
      const result = await detectPoeAccountSilent();
      if (!result.accountName && openLoginIfNeeded) {
        void openPoeAuthWindow({
          url: 'https://www.pathofexile.com/my-account',
          title: 'Sign in to Path of Exile (Auto-Detect AccountName)',
          autoCloseOnAccountDetect: true,
        });
      }
      return result;
    },
    (openLoginIfNeeded) => ({ openLoginIfNeeded }),
  );

  handleIpc('stash:importSnapshotFile', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Import PoE 2 Stash Snapshot JSON',
      filters: [{ name: 'JSON Files', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    try {
      const raw = fs.readFileSync(res.filePaths[0], 'utf8');
      const snapshot = parseImportedStashSnapshotJson(raw, settingsStore!.get().league);
      stashSnapshot = snapshot;
      localDb?.saveStashSnapshot(snapshot);
      if (snapshot.tabs.length > 0) {
        const latest = settingsStore!.get();
        const mergedTabs = mergeStashTabOrder(latest.stashSearch.tabOrder, snapshot.tabs);
        settingsStore!.update({
          stashSearch: {
            ...latest.stashSearch,
            tabOrder: mergedTabs,
          },
        });
      }
      return snapshot;
    } catch (err) {
      return {
        source: 'local-snapshot',
        accountName: 'Import Error',
        league: settingsStore!.get().league,
        syncedAtMs: Date.now(),
        tabs: [],
        items: [],
        totalReportedByApi: 0,
        error: err instanceof Error ? err.message : 'Invalid JSON stash snapshot file.',
      } satisfies StashSyncSnapshot;
    }
  });

  handleIpc('stash:clearSnapshot', async () => {
    stashSnapshot = null;
    localDb?.clearStash();
  });

  handleIpc(
    'stash:updateConfig',
    async (
      _ev,
      patch: Partial<Omit<StashSearchConfig, 'rail'>> & { rail?: Partial<StashRailCalibration> },
    ) => {
      const current = settingsStore!.get();
      return settingsStore!.update({
        stashSearch: {
          ...current.stashSearch,
          ...patch,
          rail: {
            ...current.stashSearch.rail,
            ...(patch.rail ?? {}),
          },
        },
      });
    },
    (patch) => ({ keys: Object.keys(patch) }),
  );

  handleIpc(
    'codex:search',
    async (_ev, query: string, category?: CodexCategory | 'All') => {
      return searchCodex(query, {
        league: settingsStore!.get().league,
        category,
        priceLookup: (name) => economyService!.lookupByName(name),
      });
    },
    (query, category) => ({ query, category }),
  );

  handleIpc(
    'wiki:search',
    async (_ev, query: string) => {
      const clean = query.trim();
      if (clean.length < 2) return [];
      const cacheKey = `wiki:search:${clean.toLowerCase()}`;
      const cached = localDb?.getCachedApi<WikiSearchHit[]>(cacheKey);
      if (cached) return cached;
      const hits = await wikiClient!.searchArticles(clean, 8);
      if (hits.length > 0) {
        localDb?.setCachedApi(cacheKey, 'wiki', hits, WIKI_SEARCH_TTL_MS);
      }
      return hits;
    },
    (query) => ({ query }),
  );

  handleIpc(
    'wiki:summary',
    async (_ev, title: string) => {
      const clean = title.trim();
      if (!clean) return null;
      const cacheKey = `wiki:summary:${clean.toLowerCase()}`;
      const cached = localDb?.getCachedApi<WikiArticleSummary>(cacheKey);
      if (cached) return cached;
      const summary = await wikiClient!.fetchArticleSummary(clean);
      if (summary) {
        localDb?.setCachedApi(cacheKey, 'wiki', summary, WIKI_SUMMARY_TTL_MS);
      }
      return summary;
    },
    (title) => ({ title }),
  );

  handleIpc(
    'actions:openExternalUrl',
    async (_ev, url: string) => {
      const cur = settingsStore!.get();
      return nativeBridge!.browser.openUrl(url, {
        browserId: cur.preferredBrowserId,
        customExecutablePath: cur.customBrowserPath,
        fallbackOpenExternal: (targetUrl) => shell.openExternal(targetUrl),
      });
    },
    (url) => ({ url }),
  );

  handleIpc('actions:openTradeLoginWindow', async () => {
    await openPoeAuthWindow({
      url: 'https://www.pathofexile.com/trade2',
      title: 'Sign in to Path of Exile 2 Trade (PoEToolkit)',
      autoCloseOnAccountDetect: false,
    });
  });

  handleIpc(
    'actions:copyText',
    async (_ev, text: string) => {
      clipboard.writeText(text);
    },
    (text) => ({ chars: text.length }),
  );

  handleIpc('system:pickClientLogFile', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Path of Exile 2 Client.txt',
      filters: [{ name: 'Log Files', extensions: ['txt', 'log'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const picked = res.filePaths[0];
    settingsStore!.update({ clientLogPath: picked });
    await nativeBridge!.gameLog.start(picked);
    return picked;
  });
}

/**
 * Zero-friction startup automation: refreshes expired caches, detects account/league,
 * background-syncs stale public stash tabs into SQLite, and runs throttled GitHub release checks.
 */
function runZeroFrictionStartupAutomation(hydration: {
  itemsFresh: boolean;
  statsFresh: boolean;
}): void {
  void syncAndAutoDetectLeague(false).then(() => {
    const cfg = settingsStore!.get();
    if (!cfg.stashSearch.accountName) {
      void detectPoeAccountSilent();
    } else if (cfg.stashSearch.autoSyncOnStartup) {
      void syncStashWithSqliteCache(cfg.stashSearch.accountName, false);
    }
  });

  if (!hydration.itemsFresh || !hydration.statsFresh) {
    void ensureStaticRegistriesLoaded(false);
  }

  const updateCfg = settingsStore!.get().updates;
  if (updateCfg.autoCheckOnStartup && !localDb?.getCachedApi('updater:lastCheck')) {
    void updateManager?.checkForUpdates().then(() => {
      localDb?.setCachedApi(
        'updater:lastCheck',
        'updater',
        { checkedAtMs: Date.now() },
        UPDATE_CHECK_TTL_MS,
      );
    });
  }
}

async function bootstrap(): Promise<void> {
  const bootStartMs = Date.now();
  const isCaptureMode = Boolean(process.env.POETOOLKIT_CAPTURE_DIR);
  const isSmokeTest = process.env.POETOOLKIT_SMOKE_TEST === '1';
  const tempUserDataDir =
    isCaptureMode || isSmokeTest
      ? fs.mkdtempSync(path.join(os.tmpdir(), 'poetoolkit-isolated-'))
      : null;
  const userDataDir = tempUserDataDir ?? app.getPath('userData');
  debugHandle = createDesktopDebugLogger(userDataDir);
  logDev('info', 'APP', 'bootstrap:start', {
    version: resolveAppVersion(),
    electron: process.versions.electron,
    platform: process.platform,
    isPackaged: app.isPackaged,
    logFile: debugHandle.logFilePath,
  });

  // Security hardening: enforce strict Content-Security-Policy on packaged renderer bundles
  if (app.isPackaged) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      if (details.url.startsWith('file://')) {
        callback({
          responseHeaders: {
            ...details.responseHeaders,
            'Content-Security-Policy': [
              "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; object-src 'none'; base-uri 'self';",
            ],
          },
        });
        return;
      }
      callback({ responseHeaders: details.responseHeaders });
    });
  }

  nativeBridge = createNativeOSBridge();

  // Initialize local SQLite database first so settings, stash, drafts, and API caches hydrate in <15ms
  localDb = new LocalSqliteStore(path.join(userDataDir, 'poetoolkit.sqlite'));
  const prunedCacheCount = localDb.pruneExpiredApiCache();

  const defaultLog = isCaptureMode
    ? 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt'
    : nativeBridge.paths.findDefaultClientLogPath();
  settingsStore = new JsonSettingsStore(userDataDir, defaultLog, localDb);

  // Initialize decoupled Plugin Registry and migrate any legacy regex/stash toggles seamlessly
  pluginRegistry = createDefaultPluginRegistry(debugHandle.logger);
  const savedSettings = settingsStore.get();
  const initialPluginStates: Record<string, Partial<PluginPersistedState>> = {
    ...savedSettings.plugins,
    'regex-builder': {
      enabled: savedSettings.plugins['regex-builder']?.enabled ?? true,
      config: {
        autoShowTownPresetBar: savedSettings.vendorAutomation.autoShowTownPresetBar,
        autoOpenOnVendorDialogue: savedSettings.vendorAutomation.autoOpenOnVendorDialogue,
        showStashOverlayArrows: savedSettings.stashSearch.showOverlayArrows,
        autoClearStashOnZoneLeave: savedSettings.stashSearch.autoClearOnZoneLeave,
        autoSyncPublicStashOnStartup: savedSettings.stashSearch.autoSyncOnStartup,
        ...(savedSettings.plugins['regex-builder']?.config ?? {}),
      },
    },
  };
  await pluginRegistry.initializeAll(initialPluginStates);
  settingsStore.update({ plugins: pluginRegistry.exportPersistedStates() });
  pluginRegistry.onChange((snapshots) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('event:pluginsChanged', snapshots);
    }
  });

  economyService = new PoeNinjaEconomyService(electronNetFetch);
  tradeClient = new Trade2Client(electronNetFetch);
  stashProvider = new Trade2PublicStashProvider(electronNetFetch);
  wikiClient = new Poe2WikiClient(electronNetFetch);
  updateManager = new DesktopUpdateManager(
    userDataDir,
    electronNetFetch,
    () => settingsStore!.get().updates.githubRepo,
    (state) => {
      logDev('info', 'UPDATER', `status:${state.status}`, {
        currentVersion: state.currentVersion,
        latestVersion: state.latestVersion,
        downloadPercent: state.downloadPercent,
        error: state.error,
      });
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('event:updateStatus', state);
      }
    },
  );

  const initialLeague = settingsStore.get().league;
  const hydration = hydrateServicesFromSqlite(initialLeague);
  stashSnapshot = loadInitialStashSnapshot(userDataDir, initialLeague);
  logDev('info', 'SQLITE', 'hydrated', {
    league: initialLeague,
    prunedExpiredApiCache: prunedCacheCount,
    itemsFresh: hydration.itemsFresh,
    statsFresh: hydration.statsFresh,
    stashItems: stashSnapshot?.items.length ?? 0,
    pluginsLoaded: pluginRegistry.listSnapshots().length,
    durationMs: Date.now() - bootStartMs,
  });

  registerIpcHandlers();
  mainWindow = createMainWindow();
  createTrayIcon();

  nativeBridge.overlay.onStatusChange((status) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('event:overlayStatus', status);
    }
  });

  nativeBridge.gameLog.onEvent((event: GameLogEvent) => {
    logDev('info', 'GAMELOG', event.type, event as unknown as Record<string, unknown>);
    if (event.type === 'zone-entered') {
      currentZone = event.zoneName;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('event:gameLog', event);

      if (
        event.type === 'vendor-interaction' &&
        pluginRegistry?.isEnabled('regex-builder') &&
        settingsStore?.get().vendorAutomation.autoOpenOnVendorDialogue &&
        nativeBridge?.overlay.getStatus().gameAttached
      ) {
        const status = nativeBridge.overlay.getStatus();
        if (status.mode === 'hud-passthrough') {
          logDev('info', 'OVERLAY', 'vendor:auto-open', { npcName: event.npcName });
          mainWindow.webContents.send('event:hotkeyTriggered', {
            action: 'regexBuilder',
            activeModule: 'regex-builder',
            preferredRegexTarget: 'vendor',
          } satisfies HotkeyTriggeredEvent);
          nativeBridge.overlay.setMode('interactive');
          setTimeout(() => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.focus();
              mainWindow.webContents.focus();
            }
          }, 25);
        }
      }
    }
  });

  if (!isCaptureMode) {
    await nativeBridge.overlay.attach(mainWindow, 'Path of Exile 2', {
      getCursorScreenPoint: () => screen.getCursorScreenPoint(),
      onDebugEvent: debugHandle.enabled
        ? (event, meta) => logDev('info', 'OVERLAY', event, meta)
        : undefined,
    });
  }
  await nativeBridge.input.start({
    globalShortcut,
    isGameFocused: () => nativeBridge!.overlay.getStatus().gameFocused,
    isCompanionMode: () => nativeBridge!.overlay.getStatus().mode === 'companion',
    onDebugEvent: debugHandle.enabled
      ? (event, meta) => logDev('info', 'INPUT', event, meta)
      : undefined,
  });
  registerHotkeys();
  logDev('info', 'APP', 'bootstrap:ready', {
    overlayDriver: nativeBridge.overlay.driverName,
    inputDriver: nativeBridge.input.driverName,
    clientLogPath: settingsStore.get().clientLogPath || null,
    durationMs: Date.now() - bootStartMs,
  });

  mainWindow.once('ready-to-show', () => {
    setTimeout(() => {
      if (!nativeBridge || !mainWindow || mainWindow.isDestroyed()) return;
      const status = nativeBridge.overlay.getStatus();
      if (!status.gameAttached) {
        nativeBridge.overlay.setMode('companion');
      }
    }, 350);
  });

  const configuredLog = settingsStore.get().clientLogPath;
  if (configuredLog && !isCaptureMode) {
    void nativeBridge.gameLog.start(configuredLog);
  }

  if (process.env.POETOOLKIT_CAPTURE_DIR) {
    const outDir = process.env.POETOOLKIT_CAPTURE_DIR;
    fs.mkdirSync(outDir, { recursive: true });
    mainWindow.webContents.once('did-finish-load', async () => {
      mainWindow!.show();
      nativeBridge!.overlay.setMode('companion');
      const tabs = [
        { id: 'price-check' as const, label: 'Price Check' },
        { id: 'regex-builder' as const, label: 'Regex' },
        { id: 'item-lookup' as const, label: 'Wiki & Guides' },
        { id: 'settings' as const, label: 'Settings' },
      ];
      await new Promise((r) => setTimeout(r, 1100));
      for (const tab of tabs) {
        await mainWindow!.webContents.executeJavaScript(`
          (() => {
            const buttons = Array.from(document.querySelectorAll('header nav button'));
            const match = buttons.find((b) => b.textContent && b.textContent.trim() === ${JSON.stringify(tab.label)});
            if (match) match.click();
          })()
        `);
        await new Promise((r) => setTimeout(r, 650));
        await mainWindow!.webContents.executeJavaScript(
          'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))',
        );
        await new Promise((r) => setTimeout(r, 150));
        const img = await mainWindow!.webContents.capturePage();
        fs.writeFileSync(path.join(outDir, `${tab.id}.png`), img.toPNG());
      }
      nativeBridge?.dispose();
      localDb?.close();
      debugHandle?.close();
      if (tempUserDataDir) {
        try {
          fs.rmSync(tempUserDataDir, { recursive: true, force: true });
        } catch {
          // Ignore temp cleanup failure
        }
      }
      app.exit(0);
    });
    return;
  }

  if (isSmokeTest) {
    const rendererErrors: string[] = [];
    mainWindow.webContents.on('console-message', (event) => {
      if (event.level === 'error') rendererErrors.push(event.message);
    });
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        // End-to-end IPC + PluginRegistry + SQLite persistence verification
        let pluginE2E = { ok: false, detail: 'not-run' };
        try {
          const e2eResult = await mainWindow!.webContents.executeJavaScript(`
            (async () => {
              const api = window.poetoolkit;
              const initial = await api.listPlugins();
              const disabled = await api.setPluginEnabled('item-lookup', false);
              const updated = await api.updatePluginConfig('price-check', { autoSearchOnCapture: true });
              const reset = await api.resetPluginConfig('price-check');
              const reenabled = await api.setPluginEnabled('item-lookup', true);
              return {
                initialCount: initial.length,
                disabledOk: disabled.ok && disabled.plugins.find((p) => p.manifest.id === 'item-lookup')?.enabled === false,
                updatedOk: updated.ok && updated.plugins.find((p) => p.manifest.id === 'price-check')?.config?.autoSearchOnCapture === true,
                resetOk: reset.ok && reset.plugins.find((p) => p.manifest.id === 'price-check')?.config?.autoSearchOnCapture === false,
                reenabledOk: reenabled.ok && reenabled.plugins.find((p) => p.manifest.id === 'item-lookup')?.enabled === true,
              };
            })()
          `);
          const persisted = settingsStore?.get().plugins;
          const allPassed =
            e2eResult.initialCount === 3 &&
            e2eResult.disabledOk &&
            e2eResult.updatedOk &&
            e2eResult.resetOk &&
            e2eResult.reenabledOk &&
            persisted?.['item-lookup']?.enabled === true;
          pluginE2E = {
            ok: allPassed,
            detail: JSON.stringify(e2eResult),
          };
        } catch (err) {
          pluginE2E = {
            ok: false,
            detail: err instanceof Error ? err.message : String(err),
          };
        }

        const status = nativeBridge!.overlay.getStatus();
        const passed = rendererErrors.length === 0 && pluginE2E.ok;
        console.log(
          JSON.stringify(
            {
              smokeTest: passed ? 'PASS' : 'FAIL',
              appVersion: resolveAppVersion(),
              platform: nativeBridge!.platform,
              overlayDriver: status.driverName,
              overlayMode: status.mode,
              gameAttached: status.gameAttached,
              inputDriver: nativeBridge!.input.driverName,
              sqliteReady: Boolean(localDb),
              sqliteStats: localDb?.getStats(),
              pluginE2E,
              browsersDetected: nativeBridge!.browser.detectInstalledBrowsers().map((b) => b.name),
              rendererErrors,
            },
            null,
            2,
          ),
        );
        nativeBridge?.dispose();
        localDb?.close();
        debugHandle?.close();
        if (tempUserDataDir) {
          try {
            fs.rmSync(tempUserDataDir, { recursive: true, force: true });
          } catch {
            // Ignore temp cleanup failure
          }
        }
        app.exit(passed ? 0 : 1);
      }, 650);
    });
    return;
  }

  runZeroFrictionStartupAutomation(hydration);
}

app.whenReady().then(() => {
  void bootstrap();
});

app.on('window-all-closed', () => {
  logDev('info', 'APP', 'window-all-closed');
  void pluginRegistry?.disposeAll();
  nativeBridge?.dispose();
  localDb?.close();
  debugHandle?.close();
  tray?.destroy();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  logDev('info', 'APP', 'will-quit');
  void pluginRegistry?.disposeAll();
  nativeBridge?.dispose();
  localDb?.close();
  debugHandle?.close();
  tray?.destroy();
});
