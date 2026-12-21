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
  PobAttributeChoice,
  PobBuildDocument,
  PobBuildSnapshotRecord,
  PobCalculationSummary,
  PobItemDeltaResult,
  PobNodeDeltaResult,
  PobPassiveTreeEdit,
  PobRuntimeStatus,
  PobSavedBuildMeta,
  PobTreeArtReport,
  PobTreeGraph,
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
  StoredPobBuildRecord,
} from '@poetoolkit/native-os';

/** Last character level-up detected from `Client.txt`. */
export interface CharacterLevelState {
  /** Character name from the log line. */
  characterName: string;
  /** Character class or ascendancy name from the log line. */
  className: string;
  /** New character level reached. */
  level: number;
  /** Timestamp (epoch ms) when the level-up event was observed. */
  updatedAtMs: number;
}

/** Payload broadcast when the active PoB build or build list changes (`event:pobActiveBuildChanged`). */
export interface PobActiveBuildChangedPayload {
  /** Currently active build document, or `null` when no builds exist. */
  build: PobBuildDocument | null;
  /** Latest calculation summary for the active build, if available. */
  summary: PobCalculationSummary | null;
  /** Updated saved-build list. */
  builds: PobSavedBuildMeta[];
}

/** Result returned by build-mutating PoB operations (`pob:createBuild`, `pob:saveBuild`, etc.). */
export interface PobBuildMutationResult {
  /** Updated build document. */
  doc: PobBuildDocument;
  /** Fresh or cached calculation summary, or `null` if runtime is unavailable. */
  summary: PobCalculationSummary | null;
  /** Updated list of all saved builds. */
  builds: PobSavedBuildMeta[];
  /** Optional non-fatal notices (e.g. calculation deferred while runtime boots). */
  warnings?: string[];
  /**
   * `true` when the build was saved but its recalculation runs in the background: `summary` is the
   * previous (possibly stale) summary, and the fresh one arrives via `event:pobActiveBuildChanged`.
   */
  summaryPending?: boolean;
}

/** Result of exporting a PoB 2 build to share code, XML, `pobb.in`, or `.build` JSON (`pob:exportBuild`). */
export interface PobBuildExportResult {
  /** Format produced. */
  format: 'code' | 'xml' | 'pobbin' | 'ingame-json';
  /** Share code, formatted `<PathOfBuilding2>` XML, `pobb.in` link, or `.build` JSON string. */
  payload: string;
  /** Optional public URL when `format === 'pobbin'`. */
  url?: string;
  /** Suggested sanitized `.build` filename when `format === 'ingame-json'`. */
  suggestedFilename?: string;
  /** Non-fatal export warnings (e.g. skipped meta gems or unmapped IDs). */
  warnings?: string[];
}

/** Parameters for syncing a build (single stage, all stages, or a snapshot) to PoE 2's `BuildPlanner` folder. */
export interface PobSyncToBuildPlannerRequest {
  /** ID of the saved build to sync. */
  buildId: string;
  /** When `true`, writes one `.build` file per stage/spec (`<BuildName> - <Stage>.build`). */
  allSpecs?: boolean;
  /** Optional 0-based stage/spec index when exporting a single specific stage. */
  specIndex?: number;
  /** Optional progression snapshot ID to export directly as `<BuildName> - <Snapshot>.build`. */
  snapshotId?: string;
  /** Optional author attribution stamped into the `.build` file(s). */
  author?: string;
}

/** Metadata of one `.build` file written to PoE 2's `BuildPlanner` folder. */
export interface PobSyncedBuildPlannerFile {
  /** Sanitized `.build` filename. */
  filename: string;
  /** Absolute file path written on disk. */
  filePath: string;
  /** Stage or snapshot title represented by this file. */
  stageTitle: string;
  /** Zero-based stage/spec index (`-1` for a snapshot). */
  specIndex: number;
  /** UTF-8 bytes written. */
  bytesWritten: number;
  /** Mapped entity counts for user feedback. */
  counts: {
    /** Number of passive nodes exported. */
    passives: number;
    /** Number of active skills exported. */
    skills: number;
    /** Number of equipment slots exported. */
    inventorySlots: number;
  };
}

/** Result of `pob:syncToBuildPlanner`. */
export interface PobSyncToBuildPlannerResult {
  /** Whether sync succeeded. */
  ok: boolean;
  /** Target `BuildPlanner` directory written into. */
  targetDir: string;
  /** Every `.build` file written atomically. */
  files: PobSyncedBuildPlannerFile[];
  /** Non-fatal warnings collected across all synced files. */
  warnings: string[];
}

/** Resolved PoE 2 `BuildPlanner` directory info returned by `pob:getBuildPlannerDir`. */
export interface PobBuildPlannerDirInfo {
  /** Effective directory currently used for `.build` sync. */
  resolvedDir: string;
  /** Platform default `BuildPlanner` directory. */
  defaultDir: string;
  /** `true` when the user configured a custom override path. */
  isCustom: boolean;
}

/** Parameters for creating a blank PoB 2 build (`pob:createBuild`). */
export interface PobCreateBuildRequest {
  /** Optional display name. */
  name?: string;
  /** PoE 2 base class name (e.g. `Ranger`, `Sorceress`). */
  className?: string;
  /** Optional ascendancy name. */
  ascendancyName?: string;
  /** Numeric upstream class ID. */
  classId?: number;
  /** Initial character level (1–100). */
  level?: number;
  /** Passive tree version override. */
  treeVersion?: string;
  /** Optional starting passive node ID to pre-allocate. */
  startNodeId?: number;
  /** Whether to immediately mark this build active (default `true`). */
  activate?: boolean;
}

/** Parameters for importing a PoB 2 build (`pob:importBuild`). */
export interface PobImportBuildRequest {
  /** Input format (`code`, `xml`, `pobbin`, or `ingame-json`; auto-detected when unambiguous). */
  mode: 'code' | 'xml' | 'pobbin' | 'ingame-json';
  /** PoB share code, raw XML document, `pobb.in` share URL, or PoE 2 `.build` JSON text. */
  input: string;
  /** Optional local build name override. */
  name?: string;
  /** Whether to activate the imported build immediately (default `true`). */
  activate?: boolean;
}

/** Parameters for exporting a PoB 2 build (`pob:exportBuild`). */
export interface PobExportBuildRequest {
  /** ID of the saved build to export. */
  buildId: string;
  /** Target export format (`code`, `xml`, `pobbin`, or `ingame-json`). */
  format: 'code' | 'xml' | 'pobbin' | 'ingame-json';
  /** Optional 0-based stage/spec index when `format === 'ingame-json'`. */
  specIndex?: number;
}

/** Result of deleting a saved PoB 2 build (`pob:deleteBuild`). */
export interface PobDeleteBuildResult {
  /** Remaining saved builds. */
  builds: PobSavedBuildMeta[];
  /** Newly active build document, or `null` when no builds remain. */
  activeBuild: PobBuildDocument | null;
  /** Cached summary of the newly active build, or `null`. */
  activeSummary: PobCalculationSummary | null;
  /** Basenames of synced `.build` files removed from PoE 2's `BuildPlanner` folder. */
  deletedPlannerFiles?: string[];
}

/** Parameters for equipping an item into a PoB 2 build slot (`pob:equipItem`). */
export interface PobEquipItemRequest {
  /** Target build ID (defaults to active build). */
  buildId?: string;
  /** Target PoB equipment slot (e.g. `Weapon 1`, `Ring 1`). */
  slot: string;
  /** Raw clipboard item text or clean PoB item text. */
  rawOrPobItemText: string;
  /** Optional item display name override. */
  name?: string;
  /** Optional base type override. */
  baseType?: string;
  /** Optional rarity override. */
  rarity?: string;
  /** Optional item class override. */
  itemClass?: string;
}

/** Parameters for updating passive tree allocations and metadata (`pob:updatePassives`). */
export interface PobUpdatePassivesRequest {
  /** Target build ID (defaults to active build). */
  buildId?: string;
  /** 0-based tree spec index (defaults to `doc.activeSpecIndex`). */
  specIndex?: number;
  /**
   * Incremental edit applied to the latest saved spec in Main. Prefer this over the whole-array
   * fields below for interactive tree clicks: edits compose, so rapid clicks are never lost.
   */
  edit?: PobPassiveTreeEdit;
  /** Allocated passive node IDs (replaces the whole list). */
  allocatedNodes?: number[];
  /** Ordered planned passive node IDs for leveling guidance. */
  plannedNodes?: number[];
  /** PoE 2 Weapon Set I passive node IDs. */
  weaponSet1Nodes?: number[];
  /** PoE 2 Weapon Set II passive node IDs. */
  weaponSet2Nodes?: number[];
  /** Attribute travel node choices (`nodeId -> str | dex | int`). */
  attributeChoices?: Record<string, PobAttributeChoice>;
  /** Optional class ID update. */
  classId?: number;
  /** Optional ascendancy ID update. */
  ascendClassId?: number;
  /** Optional class name update. */
  className?: string;
  /** Optional ascendancy name update. */
  ascendancyName?: string;
  /** Optional character level update. */
  level?: number;
}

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
  /** Latest character level-up from `Client.txt`, or `null` before the first level-up event. */
  characterLevel: CharacterLevelState | null;
  /** Cached public stash snapshot, if one was synced or imported. */
  stashSnapshot: StashSyncSnapshot | null;
  /** Path of Building (PoE 2) runtime and auto-updater status. */
  pobRuntimeStatus: PobRuntimeStatus;
  /** Saved Path of Building (PoE 2) builds metadata list. */
  pobBuilds: PobSavedBuildMeta[];
  /** Currently active Path of Building (PoE 2) build, or `null` when none exist. */
  pobActiveBuild: StoredPobBuildRecord | null;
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
  /**
   * When `true`, toggles the full-viewport overlay of the plugin named by `activeModule` (declared
   * via `secondaryHotkeys[].opensFullViewportOverlay` in its manifest).
   */
  openFullViewportOverlay?: boolean;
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
  /** Fetch only granted, visible cards for the current game zone. */
  addonCards(): Promise<Array<{
    key: string;
    name: string;
    title: string;
    position?: [number, number];
    items: Array<{ text: string; done: boolean }>;
  }>>;
  /** Read or update the trusted in-memory trackers. */
  addonSession(action: import('@poetoolkit/core').SessionAction): Promise<import('@poetoolkit/core').Session | null>;
  /** Submit a validated local addon command. */
  addons(command: import('@poetoolkit/core').AddonCommand): Promise<import('@poetoolkit/core').AddonView>;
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

  /** Returns the active Path of Building (PoE 2) runtime & updater status. IPC: `pob:getRuntimeStatus`. */
  pobGetRuntimeStatus(): Promise<PobRuntimeStatus>;
  /** Checks GitHub Releases for a newer upstream `PathOfBuilding-PoE2` tag. IPC: `pob:checkRuntimeUpdate`. */
  pobCheckRuntimeUpdate(): Promise<PobRuntimeStatus>;
  /** Downloads, smoke-tests, and atomically activates the latest PoB runtime. IPC: `pob:installRuntimeUpdate`. */
  pobInstallRuntimeUpdate(): Promise<PobRuntimeStatus>;
  /** Switches the active PoB runtime back to a previously installed version. IPC: `pob:rollbackRuntime`. */
  pobRollbackRuntime(version: string): Promise<PobRuntimeStatus>;
  /** Lists metadata for all saved PoB 2 builds. IPC: `pob:listBuilds`. */
  pobListBuilds(): Promise<PobSavedBuildMeta[]>;
  /** Loads a saved PoB 2 build by ID. IPC: `pob:getBuild`. */
  pobGetBuild(id: string): Promise<StoredPobBuildRecord | null>;
  /** Loads the active PoB 2 build. IPC: `pob:getActiveBuild`. */
  pobGetActiveBuild(): Promise<StoredPobBuildRecord | null>;
  /** Creates and saves a fresh PoB 2 build. IPC: `pob:createBuild`. */
  pobCreateBuild(params?: PobCreateBuildRequest): Promise<PobBuildMutationResult>;
  /** Validates, saves, and optionally recalculates a PoB 2 build document. IPC: `pob:saveBuild`. */
  pobSaveBuild(
    doc: PobBuildDocument,
    options?: { setActive?: boolean; recalculate?: boolean },
  ): Promise<PobBuildMutationResult>;
  /** Clones an existing saved PoB 2 build. IPC: `pob:cloneBuild`. */
  pobCloneBuild(id: string, newName?: string): Promise<PobBuildMutationResult>;
  /** Deletes a saved PoB 2 build and all its snapshots. IPC: `pob:deleteBuild`. */
  pobDeleteBuild(id: string): Promise<PobDeleteBuildResult>;
  /** Marks a saved PoB 2 build as the active build. IPC: `pob:setActiveBuild`. */
  pobSetActiveBuild(id: string): Promise<PobBuildMutationResult>;
  /** Imports a PoB 2 build from a share code, XML, or `pobb.in` link. IPC: `pob:importBuild`. */
  pobImportBuild(params: PobImportBuildRequest): Promise<PobBuildMutationResult>;
  /** Opens a file picker to import a `.xml` PoB 2 build file. IPC: `pob:importBuildFile`. */
  pobImportBuildFile(): Promise<PobBuildMutationResult | null>;
  /** Exports a saved PoB 2 build as a share code, XML, or `pobb.in` URL. IPC: `pob:exportBuild`. */
  pobExportBuild(params: PobExportBuildRequest): Promise<PobBuildExportResult>;
  /** Opens a save dialog to export a saved PoB 2 build as a `.xml` file. IPC: `pob:exportBuildFile`. */
  pobExportBuildFile(
    buildId: string,
  ): Promise<{ ok: boolean; cancelled?: boolean; filePath?: string; error?: string }>;
  /** Saves a frozen progression snapshot for a PoB 2 build. IPC: `pob:saveSnapshot`. */
  pobSaveSnapshot(buildId: string, label?: string): Promise<PobBuildSnapshotRecord>;
  /** Lists progression snapshots of a PoB 2 build. IPC: `pob:listSnapshots`. */
  pobListSnapshots(buildId: string): Promise<PobBuildSnapshotRecord[]>;
  /** Restores a frozen snapshot back onto its build and recalculates. IPC: `pob:restoreSnapshot`. */
  pobRestoreSnapshot(buildId: string, snapshotId: string): Promise<PobBuildMutationResult>;
  /** Deletes a build progression snapshot. IPC: `pob:deleteSnapshot`. */
  pobDeleteSnapshot(snapshotId: string): Promise<void>;
  /** Runs upstream Lua calculations for a build (defaults to active). IPC: `pob:calculateBuild`. */
  pobCalculateBuild(buildId?: string): Promise<{ buildId: string; summary: PobCalculationSummary }>;
  /** Equips an item into a PoB 2 build slot and recalculates. IPC: `pob:equipItem`. */
  pobEquipItem(params: PobEquipItemRequest): Promise<PobBuildMutationResult>;
  /** Reads the OS clipboard item, infers its PoE 2 slot, and equips it onto the active build. IPC: `pob:equipClipboardItem`. */
  pobEquipClipboardItem(params?: { buildId?: string; slot?: string }): Promise<PobBuildMutationResult>;
  /** Updates passive tree allocations, planned queue, or character metadata. IPC: `pob:updatePassives`. */
  pobUpdatePassives(params: PobUpdatePassivesRequest): Promise<PobBuildMutationResult>;
  /** Computes exact DPS/EHP/Spirit/attribute deltas for a copied item against a build. IPC: `pob:evaluateItemDelta`. */
  pobEvaluateItemDelta(params: {
    buildId?: string;
    rawItemText: string;
    slot?: string;
  }): Promise<PobItemDeltaResult | null>;
  /** Computes exact stat deltas for allocating or refunding passive node(s). IPC: `pob:evaluateNodeDelta`. */
  pobEvaluateNodeDelta(params: {
    buildId?: string;
    nodeId: number;
    nodeName: string;
    action: 'allocate' | 'refund';
    pathNodeIds: number[];
  }): Promise<PobNodeDeltaResult>;
  /** Loads the resolved upstream PoE 2 passive skill tree graph. IPC: `pob:getTreeGraph`. */
  pobGetTreeGraph(treeVersion?: string): Promise<PobTreeGraph>;
  /**
   * Returns the passive tree artwork drift report of the active runtime (stable issue codes for
   * maintainers and agents; see `docs/guide/pob-upkeep.md`). IPC: `pob:getArtReport`.
   */
  pobGetArtReport(treeVersion?: string): Promise<PobTreeArtReport | null>;
  /** Opens a file picker to import a PoE 2 native `.build` JSON file. IPC: `pob:importInGameBuildFile`. */
  pobImportInGameBuildFile(): Promise<PobBuildMutationResult | null>;
  /** Opens a save dialog to export one stage or snapshot as a `.build` JSON file. IPC: `pob:exportInGameBuildFile`. */
  pobExportInGameBuildFile(params: {
    buildId: string;
    specIndex?: number;
    snapshotId?: string;
  }): Promise<{ ok: boolean; filePath?: string; cancelled?: boolean; warnings?: string[]; error?: string }>;
  /** Atomically writes one stage, all stages, or a snapshot directly to PoE 2's `BuildPlanner` folder. IPC: `pob:syncToBuildPlanner`. */
  pobSyncToBuildPlanner(params: PobSyncToBuildPlannerRequest): Promise<PobSyncToBuildPlannerResult>;
  /** Returns the resolved and default PoE 2 `BuildPlanner` directories. IPC: `pob:getBuildPlannerDir`. */
  pobGetBuildPlannerDir(): Promise<PobBuildPlannerDirInfo>;
  /** Opens a native folder picker to choose a custom `BuildPlanner` directory override. IPC: `pob:pickBuildPlannerDir`. */
  pobPickBuildPlannerDir(): Promise<string | null>;
  /** Opens the configured PoE 2 `BuildPlanner` folder in the OS file manager. IPC: `pob:openBuildPlannerDir`. */
  pobOpenBuildPlannerDir(): Promise<{ ok: boolean; error?: string }>;
  /** Clears any auto-learned character name from `Client.txt` level-up tracking. IPC: `pob:resetTrackedCharacter`. */
  pobResetTrackedCharacter(): Promise<void>;
  /** Loads completed step IDs for a build migration plan. IPC: `pob:getMigrationProgress`. */
  pobGetMigrationProgress(planKey: string): Promise<string[]>;
  /** Persists completed step IDs for a build migration plan. IPC: `pob:saveMigrationProgress`. */
  pobSaveMigrationProgress(planKey: string, completedStepIds: string[]): Promise<string[]>;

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
  /** Subscribes to clipboard item upgrade delta evaluations. Event: `event:pobItemDelta`. */
  onPobItemDelta(cb: (delta: PobItemDeltaResult) => void): () => void;
  /** Subscribes to PoB runtime and auto-updater status updates. Event: `event:pobRuntimeStatus`. */
  onPobRuntimeStatus(cb: (status: PobRuntimeStatus) => void): () => void;
  /** Subscribes to active PoB build and build-list mutations. Event: `event:pobActiveBuildChanged`. */
  onPobActiveBuildChanged(cb: (payload: PobActiveBuildChangedPayload) => void): () => void;
}
