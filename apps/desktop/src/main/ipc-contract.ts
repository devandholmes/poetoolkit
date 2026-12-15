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
  OverlayMode,
  OverlayStatus,
} from '@poetoolkit/native-os';

export interface ParsedItemResponse {
  item: ParsedItem | null;
  instantPrice?: EconomyPriceEntry;
  estimate?: SellPriceEstimate;
  links?: ExternalItemLinks;
  matchedStatIds: Record<string, string>;
}

export interface TradeSearchWithEstimateResult extends TradeSearchResult {
  estimate: SellPriceEstimate;
}

export interface PersistedUiDrafts {
  regexDraft?: Record<string, unknown> | null;
  wikiSearchDraft?: Record<string, unknown> | null;
}

export interface InitialAppState {
  appVersion: string;
  settings: AppSettings;
  plugins: PluginRuntimeSnapshot[];
  overlayStatus: OverlayStatus;
  economy: EconomySnapshot;
  rateLimit: RateLimitSnapshot;
  availableLeagues: string[];
  leagueDetection: LeagueDetectionResult;
  installedBrowsers: InstalledBrowser[];
  currentZone: string | null;
  stashSnapshot: StashSyncSnapshot | null;
  updateState: UpdateState;
  dbStats: LocalDatabaseStats;
  persistedDrafts: PersistedUiDrafts;
  debugLoggingEnabled: boolean;
  debugLogPath: string | null;
}

export interface TradeSearchRequest {
  item: ParsedItem;
  modFilters: SelectedModFilter[];
  includeItemLevel?: boolean;
  minItemLevel?: number;
  includeRarity?: boolean;
  includeBaseType?: boolean;
  corrupted?: 'any' | 'yes' | 'no';
  onlineOnly?: boolean;
}

export interface AnchorPoint {
  x: number;
  y: number;
}

export interface HotkeyTriggeredEvent {
  action:
    | 'priceCheck'
    | 'regexBuilder'
    | 'itemLookup'
    | 'toggleOverlayMode'
    | 'openSettings';
  activeModule?: ToolModuleId;
  preferredRegexTarget?: 'stash' | 'vendor';
  capturedItem?: ParsedItemResponse;
  anchorPoint?: AnchorPoint;
  toastMessage?: string;
}

export interface LeagueSyncPayload {
  availableLeagues: string[];
  leagueDetection: LeagueDetectionResult;
  settings: AppSettings;
  economy?: EconomySnapshot;
}

export interface AccountDetectionResult {
  accountName: string | null;
  source: 'config-ini' | 'poe-session' | 'login-required' | 'none';
  detail?: string;
}

export interface StashAccountDetectedPayload {
  accountName: string;
  source: 'config-ini' | 'poe-session';
  settings: AppSettings;
}

export interface PluginMutationResult {
  ok: boolean;
  plugins: PluginRuntimeSnapshot[];
  settings: AppSettings;
  error?: string;
}

export interface PoeToolkitDesktopApi {
  getInitialState(): Promise<InitialAppState>;
  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  updatePanelLayout(panelId: OverlayPanelId, patch: Partial<PanelLayoutConfig>): Promise<AppSettings>;
  resetPanelLayouts(): Promise<AppSettings>;
  resetHotkeys(): Promise<AppSettings>;
  saveUiDraft(key: 'regexDraft' | 'wikiSearchDraft', draft: Record<string, unknown>): Promise<void>;

  // Modular Plugin Host API
  listPlugins(): Promise<PluginRuntimeSnapshot[]>;
  setPluginEnabled(pluginId: string, enabled: boolean): Promise<PluginMutationResult>;
  updatePluginConfig(
    pluginId: string,
    patch: Record<string, unknown>,
  ): Promise<PluginMutationResult>;
  resetPluginConfig(pluginId: string): Promise<PluginMutationResult>;

  fetchLeagues(): Promise<string[]>;
  detectLeague(): Promise<LeagueSyncPayload>;

  getInstalledBrowsers(): Promise<InstalledBrowser[]>;
  pickCustomBrowserExecutable(): Promise<string | null>;

  setOverlayMode(mode: OverlayMode): Promise<OverlayStatus>;
  setOverlayMousePassthrough(
    ignore: boolean,
    forward?: boolean,
    interactiveRect?: { x: number; y: number; width: number; height: number },
  ): Promise<void>;
  focusGame(): Promise<void>;
  minimizeWindow(): Promise<void>;
  closeApp(): Promise<void>;

  // Pillar 1: Marketplace & Price Checker
  refreshEconomy(league?: string): Promise<EconomySnapshot>;
  parseItemText(rawText: string): Promise<ParsedItemResponse>;
  captureClipboardItem(): Promise<ParsedItemResponse>;
  searchTrade2(req: TradeSearchRequest): Promise<TradeSearchWithEstimateResult>;
  getRateLimit(): Promise<RateLimitSnapshot>;

  // Pillar 2: Item, Wiki, Guide & Web Lookup
  searchCodex(query: string, category?: CodexCategory | 'All'): Promise<CodexSearchResult[]>;
  searchWiki(query: string): Promise<WikiSearchHit[]>;
  fetchWikiSummary(title: string): Promise<WikiArticleSummary | null>;

  // Pillar 3: Dual-Target Stash & NPC Vendor Regex Search
  searchBaseItems(query: string): Promise<PoE2BaseItemEntry[]>;
  saveRegexPreset(preset: Omit<SavedRegexPreset, 'id' | 'createdAtMs'>): Promise<AppSettings>;
  updateRegexPreset(preset: SavedRegexPreset): Promise<AppSettings>;
  loadStarterRegexPresets(): Promise<AppSettings>;
  deleteRegexPreset(id: string): Promise<AppSettings>;
  togglePinRegexPreset(id: string): Promise<AppSettings>;
  sendRegexToGame(regex: string): Promise<{ ok: boolean; error?: string }>;

  syncPublicStash(accountName?: string, force?: boolean): Promise<StashSyncSnapshot>;
  detectStashAccount(openLoginIfNeeded?: boolean): Promise<AccountDetectionResult>;
  importStashSnapshotFile(): Promise<StashSyncSnapshot | null>;
  clearStashSnapshot(): Promise<void>;
  updateStashSearchConfig(
    patch: Partial<Omit<StashSearchConfig, 'rail'>> & { rail?: Partial<StashRailCalibration> },
  ): Promise<AppSettings>;

  // Infrastructure: SQLite Cache, GitHub Auto-Updater & Dev Action Logging
  getDatabaseStats(): Promise<LocalDatabaseStats>;
  clearApiCache(): Promise<LocalDatabaseStats>;
  checkForUpdates(): Promise<UpdateState>;
  downloadUpdate(): Promise<UpdateState>;
  installUpdateAndRestart(): Promise<{ ok: boolean; error?: string }>;
  logDebugAction(
    scope: DebugLogScope,
    event: string,
    meta?: Record<string, unknown>,
    level?: DebugLogLevel,
  ): void;

  openExternalUrl(url: string): Promise<BrowserOpenResult>;
  openTradeLoginWindow(): Promise<void>;
  copyText(text: string): Promise<void>;
  pickClientLogFile(): Promise<string | null>;

  onOverlayStatus(cb: (status: OverlayStatus) => void): () => void;
  onGameLogEvent(cb: (event: GameLogEvent) => void): () => void;
  onHotkeyTriggered(cb: (event: HotkeyTriggeredEvent) => void): () => void;
  onLeagueSync(cb: (payload: LeagueSyncPayload) => void): () => void;
  onStashAccountDetected(cb: (payload: StashAccountDetectedPayload) => void): () => void;
  onStashSynced(cb: (snapshot: StashSyncSnapshot) => void): () => void;
  onUpdateStatus(cb: (state: UpdateState) => void): () => void;
  onPluginsChanged(cb: (plugins: PluginRuntimeSnapshot[]) => void): () => void;
}
