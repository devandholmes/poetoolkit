/**
 * Typed contract between the Electron Main process and the renderer: the `window.poetoolkit`
 * API ({@link PoeToolkitDesktopApi}) and every IPC payload type.
 *
 * @module
 */
import type {
  AppSettings,
  CodexCategory,
  CodexSearchResult,
  DebugLogLevel,
  DebugLogScope,
  EconomyPriceEntry,
  EconomySnapshot,
  ExternalItemLinks,
  OverlayPanelId,
  PanelLayoutConfig,
  ParsedItem,
  PluginRuntimeSnapshot,
  PoE2BaseItemEntry,
  RateLimitSnapshot,
  SavedRegexPreset,
  SelectedModFilter,
  SellPriceEstimate,
  StashRailCalibration,
  StashSearchConfig,
  StashSyncSnapshot,
  ToolModuleId,
  TradeSearchResult,
  UpdateState,
  WikiArticleSummary,
  WikiSearchHit,
} from '@poetoolkit/core';
import type {
  BrowserOpenResult,
  GameLogEvent,
  InstalledBrowser,
  LeagueDetectionResult,
  LocalDatabaseStats,
  LogicalHotkeyAction,
  OverlayMode,
  OverlayStatus,
} from '@poetoolkit/native-os';

/** Result of parsing (or capturing) one PoE 2 item, enriched with prices and links. */
export interface ParsedItemResponse {
  /** The parsed item, or `null` when the text was not a PoE 2 item tooltip. */
  item: ParsedItem | null;
  /** Instant poe.ninja price for uniques and currency, when known. */
  instantPrice?: EconomyPriceEntry;
  /** Sell-price estimate from poe.ninja and affix grading. */
  estimate?: SellPriceEstimate;
  /** Links to Trade2, PoE2DB, the wiki, and other databases for this item. */
  links?: ExternalItemLinks;
  /** Trade2 stat ID matched for each parsed mod, keyed by `ParsedMod.id`. */
  matchedStatIds: Record<string, string>;
}

/** Trade2 search result plus a sell-price estimate computed from the listings. */
export interface TradeSearchWithEstimateResult extends TradeSearchResult {
  /** Outlier-trimmed estimate combining poe.ninja and the returned listings. */
  estimate: SellPriceEstimate;
}

/** UI drafts restored on startup so half-finished searches survive restarts. */
export interface PersistedUiDrafts {
  /** Regex builder draft (`ui_draft:regexDraft` in SQLite). */
  regexDraft?: Record<string, unknown> | null;
  /** Wiki search draft (`ui_draft:wikiSearchDraft` in SQLite). */
  wikiSearchDraft?: Record<string, unknown> | null;
}

/** Everything the renderer needs to hydrate its store on startup (`app:getInitialState`). */
export interface InitialAppState {
  /** Running PoEToolkit version. */
  appVersion: string;
  /** Validated host settings. */
  settings: AppSettings;
  /** Snapshot of every registered plugin. */
  plugins: PluginRuntimeSnapshot[];
  /** Current overlay state. */
  overlayStatus: OverlayStatus;
  /** Latest poe.ninja economy snapshot for the active league. */
  economy: EconomySnapshot;
  /** GGG API rate-limit state. */
  rateLimit: RateLimitSnapshot;
  /** League names offered in the league selector. */
  availableLeagues: string[];
  /** Result of the most recent league auto-detection. */
  leagueDetection: LeagueDetectionResult;
  /** Browsers detected on this machine. */
  installedBrowsers: InstalledBrowser[];
  /** Latest zone from `Client.txt`, or `null` before the first zone change. */
  currentZone: string | null;
  /** Cached public stash snapshot, if one was synced or imported. */
  stashSnapshot: StashSyncSnapshot | null;
  /** Auto-updater state. */
  updateState: UpdateState;
  /** SQLite cache statistics. */
  dbStats: LocalDatabaseStats;
  /** Restored UI drafts. */
  persistedDrafts: PersistedUiDrafts;
  /** Whether structured dev action logging is on. */
  debugLoggingEnabled: boolean;
  /** Path of the rolling debug log file, when logging to disk. */
  debugLogPath: string | null;
}

/** Parameters of a live GGG Trade2 search (`market:searchTrade2`). */
export interface TradeSearchRequest {
  /** Item to search for similar listings of. */
  item: ParsedItem;
  /** Stat filters chosen in the Price Check panel. */
  modFilters: SelectedModFilter[];
  /** Filter by minimum item level. */
  includeItemLevel?: boolean;
  /** Minimum item level when `includeItemLevel` is set. */
  minItemLevel?: number;
  /** Filter by the item's rarity. */
  includeRarity?: boolean;
  /** Filter by the item's base type. */
  includeBaseType?: boolean;
  /** Corruption filter. */
  corrupted?: 'any' | 'yes' | 'no';
  /** Only list sellers who are online. */
  onlineOnly?: boolean;
}

/** Cursor position relative to the overlay window, captured when a hotkey fires. */
export interface AnchorPoint {
  /** Horizontal position in overlay pixels. */
  x: number;
  /** Vertical position in overlay pixels. */
  y: number;
}

/** Payload of `event:hotkeyTriggered`, sent from Main after a hotkey (or tray action) fires. */
export interface HotkeyTriggeredEvent {
  /** Hotkey action that fired. */
  action: LogicalHotkeyAction;
  /** Module the renderer should show (absent when only `toastMessage` is set). */
  activeModule?: ToolModuleId;
  /** Regex builder target to preselect (set when a vendor dialogue auto-opens the builder). */
  preferredRegexTarget?: 'stash' | 'vendor';
  /** Item captured from the clipboard by the price-check hotkey. */
  capturedItem?: ParsedItemResponse;
  /** Cursor position for cursor-anchored panels. */
  anchorPoint?: AnchorPoint;
  /** Message to show as a toast instead of opening a module (for example "plugin disabled"). */
  toastMessage?: string;
}

/** Payload of `event:leagueSync` after league detection or a league list refresh. */
export interface LeagueSyncPayload {
  /** League names offered in the selector. */
  availableLeagues: string[];
  /** Detection result. */
  leagueDetection: LeagueDetectionResult;
  /** Settings after applying the detected league. */
  settings: AppSettings;
  /** Economy snapshot for the new league, when it changed. */
  economy?: EconomySnapshot;
}

/** Result of `stash:detectAccount`. */
export interface AccountDetectionResult {
  /** Detected account name, or `null`. */
  accountName: string | null;
  /** Where it came from; `login-required` means a visible pathofexile.com login is needed. */
  source: 'config-ini' | 'poe-session' | 'login-required' | 'none';
  /** Human-readable detail for the UI. */
  detail?: string;
}

/** Payload of `event:stashAccountDetected`. */
export interface StashAccountDetectedPayload {
  /** Detected account name. */
  accountName: string;
  /** Where it came from. */
  source: 'config-ini' | 'poe-session';
  /** Settings after storing the account name. */
  settings: AppSettings;
}

/** Result of every `plugins:*` mutation. */
export interface PluginMutationResult {
  /** `false` when the registry rejected the change (see `error`). */
  ok: boolean;
  /** Snapshots of every plugin after the call. */
  plugins: PluginRuntimeSnapshot[];
  /** Settings after persisting `settings.plugins`. */
  settings: AppSettings;
  /** The registry's error message (a `PluginRegistryError` message) when `ok` is `false`. */
  error?: string;
}

/**
 * The renderer's entire view of the Main process: exposed as `window.poetoolkit` by the preload
 * script through `contextBridge` (context isolation on, no Node integration).
 *
 * Every method is a typed wrapper around one IPC channel (named after each summary). Methods
 * return promises (`ipcRenderer.invoke`); `on*` methods subscribe to Main-to-renderer events and
 * return an unsubscribe function. To add a channel: extend this interface, register the handler
 * with `handleIpc` in `main/index.ts` (validate every argument), and expose it in
 * `preload/index.ts`.
 */
export interface PoeToolkitDesktopApi {
  /** Loads everything needed to hydrate the renderer store. IPC: `app:getInitialState`. */
  getInitialState(): Promise<InitialAppState>;
  /**
   * Merges a settings patch, validates it with `AppSettingsSchema`, and persists it.
   * IPC: `settings:update`.
   *
   * @param patch - Top-level settings keys to change.
   * @returns The stored settings.
   */
  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  /**
   * Updates one panel's memorized layout. IPC: `settings:updatePanelLayout`.
   *
   * @param panelId - Panel to update.
   * @param patch - Layout fields to change.
   */
  updatePanelLayout(panelId: OverlayPanelId, patch: Partial<PanelLayoutConfig>): Promise<AppSettings>;
  /** Restores every panel layout to `DEFAULT_PANEL_LAYOUTS`. IPC: `settings:resetPanelLayouts`. */
  resetPanelLayouts(): Promise<AppSettings>;
  /** Restores default accelerators and re-registers hotkeys. IPC: `settings:resetHotkeys`. */
  resetHotkeys(): Promise<AppSettings>;
  /**
   * Persists a UI draft to SQLite (`ui_draft:<key>`). IPC: `storage:saveUiDraft`.
   *
   * @param key - Which draft to save.
   * @param draft - Serializable draft state.
   */
  saveUiDraft(key: 'regexDraft' | 'wikiSearchDraft', draft: Record<string, unknown>): Promise<void>;

  /** Returns a snapshot of every registered plugin. IPC: `plugins:list`. */
  listPlugins(): Promise<PluginRuntimeSnapshot[]>;
  /**
   * Enables or disables a plugin, persists the choice, re-registers hotkeys, and rebuilds the
   * tray menu. IPC: `plugins:setEnabled`.
   *
   * @param pluginId - Plugin to toggle.
   * @param enabled - Target state.
   */
  setPluginEnabled(pluginId: string, enabled: boolean): Promise<PluginMutationResult>;
  /**
   * Validates and stores a plugin config patch through the plugin's Zod schema.
   * IPC: `plugins:updateConfig`.
   *
   * @param pluginId - Plugin to configure.
   * @param patch - Top-level config keys to change.
   */
  updatePluginConfig(
    pluginId: string,
    patch: Record<string, unknown>,
  ): Promise<PluginMutationResult>;
  /** Resets a plugin's config to its defaults. IPC: `plugins:resetConfig`. */
  resetPluginConfig(pluginId: string): Promise<PluginMutationResult>;

  /** Fetches the list of trade leagues from GGG (cached 6 h). IPC: `leagues:fetch`. */
  fetchLeagues(): Promise<string[]>;
  /** Detects the active league from local game files and applies it. IPC: `leagues:detect`. */
  detectLeague(): Promise<LeagueSyncPayload>;

  /** Lists installed browsers. IPC: `system:getInstalledBrowsers`. */
  getInstalledBrowsers(): Promise<InstalledBrowser[]>;
  /** Opens a file picker for a custom browser executable. IPC: `system:pickCustomBrowserExecutable`. */
  pickCustomBrowserExecutable(): Promise<string | null>;

  /** Switches the overlay mode. IPC: `overlay:setMode`. */
  setOverlayMode(mode: OverlayMode): Promise<OverlayStatus>;
  /**
   * Toggles click-through for hover-interactive HUD widgets; see
   * `IOverlayWindowAdapter.setMousePassthrough`. IPC: `overlay:setMousePassthrough`.
   *
   * @param ignore - `true` to pass clicks to the game, `false` to capture them.
   * @param forward - Keep forwarding `mousemove` events.
   * @param interactiveRect - Bounds of the capturing widget, watched by the 80 ms cursor watchdog.
   */
  setOverlayMousePassthrough(
    ignore: boolean,
    forward?: boolean,
    interactiveRect?: { x: number; y: number; width: number; height: number },
  ): Promise<void>;
  /** Returns focus to PoE 2. IPC: `overlay:focusGame`. */
  focusGame(): Promise<void>;
  /** Minimizes the Companion window. IPC: `overlay:minimize`. */
  minimizeWindow(): Promise<void>;
  /** Quits PoEToolkit. IPC: `overlay:close`. */
  closeApp(): Promise<void>;

  /** Refreshes the poe.ninja economy snapshot (cached 15 min). IPC: `market:refreshEconomy`. */
  refreshEconomy(league?: string): Promise<EconomySnapshot>;
  /** Parses pasted item text and enriches it with prices. IPC: `market:parseItem`. */
  parseItemText(rawText: string): Promise<ParsedItemResponse>;
  /** Parses the item currently on the clipboard. IPC: `market:captureClipboardItem`. */
  captureClipboardItem(): Promise<ParsedItemResponse>;
  /** Runs a rate-limited GGG Trade2 search. IPC: `market:searchTrade2`. */
  searchTrade2(req: TradeSearchRequest): Promise<TradeSearchWithEstimateResult>;
  /** Returns the current GGG rate-limit state. IPC: `market:getRateLimit`. */
  getRateLimit(): Promise<RateLimitSnapshot>;

  /** Searches the offline codex (quests, bosses, mechanics, items). IPC: `codex:search`. */
  searchCodex(query: string, category?: CodexCategory | 'All'): Promise<CodexSearchResult[]>;
  /** Searches poe2wiki.net (cached 1 h). IPC: `wiki:search`. */
  searchWiki(query: string): Promise<WikiSearchHit[]>;
  /** Fetches a wiki article's Quick Read summary (cached 1 h). IPC: `wiki:summary`. */
  fetchWikiSummary(title: string): Promise<WikiArticleSummary | null>;

  /** Searches the PoE 2 base item catalog for the regex builder. IPC: `regex:searchBaseItems`. */
  searchBaseItems(query: string): Promise<PoE2BaseItemEntry[]>;
  /** Saves a new regex preset. IPC: `regex:savePreset`. */
  saveRegexPreset(preset: Omit<SavedRegexPreset, 'id' | 'createdAtMs'>): Promise<AppSettings>;
  /** Replaces an existing regex preset. IPC: `regex:updatePreset`. */
  updateRegexPreset(preset: SavedRegexPreset): Promise<AppSettings>;
  /** Adds the bundled starter presets. IPC: `regex:loadStarterPresets`. */
  loadStarterRegexPresets(): Promise<AppSettings>;
  /** Deletes a regex preset. IPC: `regex:deletePreset`. */
  deleteRegexPreset(id: string): Promise<AppSettings>;
  /** Pins or unpins a regex preset in the Town Quick Bar. IPC: `regex:togglePinPreset`. */
  togglePinRegexPreset(id: string): Promise<AppSettings>;
  /**
   * Pastes a regex into the game's focused stash/vendor search box as one single-action input.
   * IPC: `regex:sendToGame`.
   */
  sendRegexToGame(regex: string): Promise<{ ok: boolean; error?: string }>;

  /**
   * Syncs public stash tabs from the GGG API into SQLite (10 min TTL unless `force`).
   * IPC: `stash:syncPublic`.
   *
   * @param accountName - Account to sync; defaults to the configured account.
   * @param force - Ignore the cache TTL (default `true`).
   */
  syncPublicStash(accountName?: string, force?: boolean): Promise<StashSyncSnapshot>;
  /**
   * Detects the PoE account name from local files or the trade session.
   * IPC: `stash:detectAccount`.
   *
   * @param openLoginIfNeeded - Open the visible pathofexile.com login window when required.
   */
  detectStashAccount(openLoginIfNeeded?: boolean): Promise<AccountDetectionResult>;
  /** Imports a stash snapshot from a JSON file chosen by the user. IPC: `stash:importSnapshotFile`. */
  importStashSnapshotFile(): Promise<StashSyncSnapshot | null>;
  /** Deletes the cached stash snapshot. IPC: `stash:clearSnapshot`. */
  clearStashSnapshot(): Promise<void>;
  /** Updates stash search settings, including Stash Rail calibration. IPC: `stash:updateConfig`. */
  updateStashSearchConfig(
    patch: Partial<Omit<StashSearchConfig, 'rail'>> & { rail?: Partial<StashRailCalibration> },
  ): Promise<AppSettings>;

  /** Returns SQLite cache statistics. IPC: `storage:getStats`. */
  getDatabaseStats(): Promise<LocalDatabaseStats>;
  /** Clears every cached API response. IPC: `storage:clearApiCache`. */
  clearApiCache(): Promise<LocalDatabaseStats>;
  /** Checks GitHub Releases for an update. IPC: `updater:check`. */
  checkForUpdates(): Promise<UpdateState>;
  /** Downloads and SHA-256-verifies the update for this platform. IPC: `updater:download`. */
  downloadUpdate(): Promise<UpdateState>;
  /** Launches the verified installer and quits. IPC: `updater:installAndRestart`. */
  installUpdateAndRestart(): Promise<{ ok: boolean; error?: string }>;
  /**
   * Writes a structured dev action log line in Main (fire-and-forget; secrets are redacted).
   * IPC: `debug:logAction` (send, not invoke).
   *
   * @param scope - Log scope, for example `UI` or `PLUGIN`.
   * @param event - Short event name.
   * @param meta - Structured context.
   * @param level - Severity (default `info`).
   */
  logDebugAction(
    scope: DebugLogScope,
    event: string,
    meta?: Record<string, unknown>,
    level?: DebugLogLevel,
  ): void;

  /** Opens an `http(s)` URL in the user's chosen browser. IPC: `actions:openExternalUrl`. */
  openExternalUrl(url: string): Promise<BrowserOpenResult>;
  /** Opens the visible pathofexile.com login window (never bypasses Cloudflare). IPC: `actions:openTradeLoginWindow`. */
  openTradeLoginWindow(): Promise<void>;
  /** Copies text to the clipboard. IPC: `actions:copyText`. */
  copyText(text: string): Promise<void>;
  /** Opens a file picker for `Client.txt`. IPC: `system:pickClientLogFile`. */
  pickClientLogFile(): Promise<string | null>;

  /** Subscribes to overlay status changes. Event: `event:overlayStatus`. */
  onOverlayStatus(cb: (status: OverlayStatus) => void): () => void;
  /** Subscribes to parsed `Client.txt` events. Event: `event:gameLog`. */
  onGameLogEvent(cb: (event: GameLogEvent) => void): () => void;
  /** Subscribes to hotkey and tray actions. Event: `event:hotkeyTriggered`. */
  onHotkeyTriggered(cb: (event: HotkeyTriggeredEvent) => void): () => void;
  /** Subscribes to league detection results. Event: `event:leagueSync`. */
  onLeagueSync(cb: (payload: LeagueSyncPayload) => void): () => void;
  /** Subscribes to stash account detection. Event: `event:stashAccountDetected`. */
  onStashAccountDetected(cb: (payload: StashAccountDetectedPayload) => void): () => void;
  /** Subscribes to completed stash syncs. Event: `event:stashSynced`. */
  onStashSynced(cb: (snapshot: StashSyncSnapshot) => void): () => void;
  /** Subscribes to auto-updater progress. Event: `event:updateStatus`. */
  onUpdateStatus(cb: (state: UpdateState) => void): () => void;
  /** Subscribes to plugin registry changes. Event: `event:pluginsChanged`. */
  onPluginsChanged(cb: (plugins: PluginRuntimeSnapshot[]) => void): () => void;
}
