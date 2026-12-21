/**
 * Renderer state: the Zustand store that mirrors Main over IPC and the actions React components
 * call. Plugin components consume it through `useToolkitStore` selectors.
 *
 * @module
 */
import { create } from 'zustand';
import {
  applyPobPassiveTreeEdit,
  DEFAULT_APP_SETTINGS,
  POE2_SAMPLE_ITEMS,
  POB_PLUGIN,
  POETOOLKIT_VERSION,
  REGEX_SEARCH_PLUGIN,
  selectPluginConfig,
  type AppSettings,
  type CodexCategory,
  type EconomySnapshot,
  type OverlayPanelId,
  type PanelLayoutConfig,
  type PluginRuntimeSnapshot,
  type PobBuildDocument,
  type PobCalculationSummary,
  type PobItemDeltaResult,
  type PobPassiveTreeEdit,
  type PobRuntimeStatus,
  type PobSavedBuildMeta,
  type PobTreeGraph,
  type RateLimitSnapshot,
  type RegexCategory,
  type RegexTargetMode,
  type SelectedStatRule,
  type StashRailCalibration,
  type StashSearchConfig,
  type StashSyncSnapshot,
  type ToolModuleId,
  type UpdateState,
  type WikiArticleSummary,
  type WikiSearchHit,
} from '@poetoolkit/core';
import type {
  GameLogEvent,
  InstalledBrowser,
  LeagueDetectionResult,
  LocalDatabaseStats,
  OverlayMode,
  OverlayStatus,
} from '@poetoolkit/native-os';
import type {
  AnchorPoint,
  CharacterLevelState,
  ParsedItemResponse,
  PobCreateBuildRequest,
  PobEquipItemRequest,
  PobImportBuildRequest,
  PobSyncToBuildPlannerRequest,
  PobSyncToBuildPlannerResult,
  PobUpdatePassivesRequest,
} from '../../../main/ipc-contract.js';
import { logUiAction, setRendererDebugLogging } from '../lib/debug-log.js';

/** A transient notification shown in HUD and Companion modes. */
export interface ToastNotice {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'warn';
}

/** In-progress regex builder state, debounced to SQLite (`ui_draft:regexDraft`) so it survives restarts. */
export interface RegexDraftState {
  target: 'stash' | 'vendor';
  category: RegexCategory;
  baseItems: string[];
  selectedStats: SelectedStatRule[];
  baseQuery: string;
  statQuery: string;
  customIncludes: string[];
  customExcludes: string[];
  includeMode: 'or' | 'and';
  manualRegex: string | null;
  presetName: string;
  presetTarget: RegexTargetMode;
  editingPresetId: string | null;
}

/** In-progress wiki search state, debounced to SQLite (`ui_draft:wikiSearchDraft`). */
export interface WikiSearchDraftState {
  query: string;
  category: CodexCategory | 'All';
  expandedId: string | null;
  wikiHits: WikiSearchHit[];
  activeSummary: WikiArticleSummary | null;
}

const INITIAL_REGEX_DRAFT: RegexDraftState = {
  target: 'vendor',
  category: 'vendor-stash',
  baseItems: [],
  selectedStats: [],
  baseQuery: '',
  statQuery: '',
  customIncludes: [],
  customExcludes: [],
  includeMode: 'and',
  manualRegex: null,
  presetName: '',
  presetTarget: 'both',
  editingPresetId: null,
};

const INITIAL_WIKI_SEARCH_DRAFT: WikiSearchDraftState = {
  query: '',
  category: 'All',
  expandedId: null,
  wikiHits: [],
  activeSummary: null,
};

const INITIAL_UPDATE_STATE: UpdateState = {
  status: 'idle',
  currentVersion: POETOOLKIT_VERSION,
  githubRepo: DEFAULT_APP_SETTINGS.updates.githubRepo,
};

const INITIAL_POB_RUNTIME_STATUS: PobRuntimeStatus = {
  ready: false,
  activeVersion: null,
  activeTreeVersion: null,
  activeIsBundled: false,
  workerState: 'stopped',
  updateStatus: 'idle',
  installedVersions: [],
};

function mergePersistedRegexDraft(raw: Record<string, unknown> | null | undefined): RegexDraftState {
  if (!raw || typeof raw !== 'object') return { ...INITIAL_REGEX_DRAFT };
  return {
    target: raw.target === 'stash' ? 'stash' : 'vendor',
    category:
      raw.category === 'waystones' || raw.category === 'tablets' ? raw.category : 'vendor-stash',
    baseItems: Array.isArray(raw.baseItems)
      ? raw.baseItems.filter((x): x is string => typeof x === 'string')
      : [],
    selectedStats: Array.isArray(raw.selectedStats)
      ? (raw.selectedStats as SelectedStatRule[]).filter(
          (x) => x && typeof x.statId === 'string' && (x.intent === 'include' || x.intent === 'exclude'),
        )
      : [],
    baseQuery: typeof raw.baseQuery === 'string' ? raw.baseQuery : '',
    statQuery: typeof raw.statQuery === 'string' ? raw.statQuery : '',
    customIncludes: Array.isArray(raw.customIncludes)
      ? raw.customIncludes.filter((x): x is string => typeof x === 'string')
      : [],
    customExcludes: Array.isArray(raw.customExcludes)
      ? raw.customExcludes.filter((x): x is string => typeof x === 'string')
      : [],
    includeMode: raw.includeMode === 'or' ? 'or' : 'and',
    manualRegex: typeof raw.manualRegex === 'string' ? raw.manualRegex : null,
    presetName: typeof raw.presetName === 'string' ? raw.presetName : '',
    presetTarget:
      raw.presetTarget === 'vendor' || raw.presetTarget === 'stash' || raw.presetTarget === 'both'
        ? raw.presetTarget
        : 'both',
    editingPresetId: null,
  };
}

function mergePersistedWikiDraft(
  raw: Record<string, unknown> | null | undefined,
): WikiSearchDraftState {
  if (!raw || typeof raw !== 'object') return { ...INITIAL_WIKI_SEARCH_DRAFT };
  return {
    query: typeof raw.query === 'string' ? raw.query : '',
    category: typeof raw.category === 'string' ? (raw.category as CodexCategory | 'All') : 'All',
    expandedId: typeof raw.expandedId === 'string' ? raw.expandedId : null,
    wikiHits: Array.isArray(raw.wikiHits) ? (raw.wikiHits as WikiSearchHit[]) : [],
    activeSummary:
      raw.activeSummary && typeof raw.activeSummary === 'object'
        ? (raw.activeSummary as WikiArticleSummary)
        : null,
  };
}

/**
 * Shape of the renderer's single Zustand store: state hydrated from Main over IPC plus the
 * actions components call. Plugin components read it with selectors, e.g.
 * `useToolkitStore((s) => s.currentZone)`.
 */
export interface ToolkitState {
  initialized: boolean;
  appVersion: string;
  /** Module shown in Companion mode and in the interactive overlay. */
  activeTab: ToolModuleId;
  anchorPoint: AnchorPoint | null;
  /** Validated host settings. */
  settings: AppSettings;
  /** Live snapshots of every plugin (kept current by `event:pluginsChanged`). */
  plugins: PluginRuntimeSnapshot[];
  /** Overlay mode and game attachment/focus state. */
  overlayStatus: OverlayStatus;
  /** Latest poe.ninja economy summary. */
  economy: EconomySnapshot;
  rateLimit: RateLimitSnapshot;
  availableLeagues: string[];
  leagueDetection: LeagueDetectionResult;
  installedBrowsers: InstalledBrowser[];
  /** Latest zone from `Client.txt`, or `null` before the first zone change. */
  currentZone: string | null;
  /** Latest character level-up detected from `Client.txt`, or `null`. */
  characterLevel: CharacterLevelState | null;
  /** Most recently captured or pasted item with its estimate and links. */
  parsedItemResult: ParsedItemResponse | null;
  /** Path of Building (PoE 2) runtime and auto-updater status. */
  pobRuntimeStatus: PobRuntimeStatus;
  /** Metadata list of saved Path of Building (PoE 2) builds. */
  pobBuilds: PobSavedBuildMeta[];
  /** Currently active Path of Building (PoE 2) build document, or `null`. */
  pobActiveBuild: PobBuildDocument | null;
  /** Latest calculation summary for the active PoB 2 build, or `null`. */
  pobActiveSummary: PobCalculationSummary | null;
  /** Loaded upstream PoE 2 passive tree graph for canvas & HUD guidance. */
  pobTreeGraph: PobTreeGraph | null;
  /** `true` while the passive tree graph is loading from Main/Lua worker. */
  pobTreeLoading: boolean;
  /** Non-null when the last passive tree graph load failed (prevents automatic retry loops). */
  pobTreeError: string | null;
  /**
   * ID of the plugin whose `FullViewportOverlayComponent` is open (e.g. the PoB passive tree
   * overlay), or `null` when none is open.
   */
  fullViewportOverlayPluginId: string | null;
  /** Latest clipboard item upgrade delta evaluation for the HUD card. */
  pobItemDelta: PobItemDeltaResult | null;
  /** Recent `Client.txt` level-up pulse surfaced on the Next Passive Nodes HUD. */
  pobLevelUpPulse: { level: number; className: string; atMs: number } | null;
  /** Optional passive node comparison overlay injected from the Build Migration Guide. */
  pobTreeCompareOverride: { label: string; nodes: number[] } | null;
  /** `true` while a PoB build mutation or calculation IPC call is in flight. */
  pobBusy: boolean;
  /** Cached public/imported stash items. */
  stashSnapshot: StashSyncSnapshot | null;
  stashSyncing: boolean;
  stashDetectingAccount: boolean;
  activeStashRegex: string;
  stashRailScrollOffset: number;
  stashCalibrating: boolean;
  regexDraft: RegexDraftState;
  wikiSearchDraft: WikiSearchDraftState;
  updateState: UpdateState;
  dbStats: LocalDatabaseStats | null;
  debugLoggingEnabled: boolean;
  debugLogPath: string | null;
  /** Toast currently displayed, if any. */
  toast: ToastNotice | null;

  initialize: () => Promise<void>;
  setActiveTab: (tab: ToolModuleId) => void;
  /** Enables or disables a plugin via IPC; shows a warning toast if the registry rejects it. */
  setPluginEnabled: (pluginId: string, enabled: boolean) => Promise<void>;
  /** Validates and stores a plugin config patch via IPC; invalid patches show a warning toast. */
  updatePluginConfig: (pluginId: string, patch: Record<string, unknown>) => Promise<void>;
  /** Resets a plugin's config to its defaults. */
  resetPluginConfig: (pluginId: string) => Promise<void>;
  /** Whether a plugin is currently enabled. */
  isPluginEnabled: (pluginId: string) => boolean;
  /** Returns a plugin's snapshot typed with its config, or `undefined`. */
  getPluginSnapshot: <TConfig = Record<string, unknown>>(
    pluginId: string,
  ) => PluginRuntimeSnapshot<TConfig> | undefined;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  updatePanelLayout: (panelId: OverlayPanelId, patch: Partial<PanelLayoutConfig>) => Promise<void>;
  resetPanelLayouts: () => Promise<void>;
  resetHotkeys: () => Promise<void>;
  detectLeagueNow: () => Promise<void>;
  rescanBrowsers: () => Promise<void>;
  refreshEconomy: () => Promise<void>;
  setOverlayMode: (mode: OverlayMode) => Promise<void>;
  /** Returns focus to PoE 2 (back to click-through HUD mode). */
  dismissOverlayToGame: () => Promise<void>;
  parseItemText: (rawText: string) => Promise<void>;
  captureClipboardItem: () => Promise<void>;
  setActiveStashRegex: (regex: string) => void;
  clearActiveStashRegex: () => void;
  setStashRailScrollOffset: (offset: number) => void;
  setStashCalibrating: (calibrating: boolean) => void;
  syncPublicStash: (accountName?: string, force?: boolean) => Promise<StashSyncSnapshot>;
  detectStashAccount: (openLoginIfNeeded?: boolean) => Promise<void>;
  importStashSnapshotFile: () => Promise<StashSyncSnapshot | null>;
  clearStashSnapshot: () => Promise<void>;
  updateStashSearchConfig: (
    patch: Partial<Omit<StashSearchConfig, 'rail'>> & { rail?: Partial<StashRailCalibration> },
  ) => Promise<void>;
  updateRegexDraft: (patch: Partial<RegexDraftState>) => void;
  updateWikiSearchDraft: (patch: Partial<WikiSearchDraftState>) => void;
  loadStarterRegexPresets: () => Promise<void>;
  checkForUpdates: () => Promise<void>;
  downloadUpdate: () => Promise<void>;
  installUpdateAndRestart: () => Promise<void>;
  refreshDbStats: () => Promise<void>;
  clearApiCache: () => Promise<void>;
  /** Opens a plugin's full-viewport overlay surface, or closes the open one with `null`. */
  setFullViewportOverlay: (pluginId: string | null) => void;
  /** PoB slice: opens or closes the PoB passive tree overlay (loading the tree graph on open). */
  setPobTreeOverlayOpen: (open: boolean) => void;
  /** Sets or clears a custom comparison node set rendered as a diff on the passive tree overlay. */
  setPobTreeCompareOverride: (override: { label: string; nodes: number[] } | null) => void;
  /** Dismisses the currently displayed PoB clipboard Item Upgrade Delta Card. */
  dismissPobItemDelta: () => void;
  /** Clears the active level-up pulse badge on the Next Passive Nodes HUD. */
  clearPobLevelUpPulse: () => void;
  /** Loads the upstream PoE 2 passive skill tree graph (cached in Main SQLite). */
  pobLoadTreeGraph: (treeVersion?: string) => Promise<PobTreeGraph | null>;
  /** Creates a new blank PoB 2 build and activates it. */
  pobCreateBuild: (params?: PobCreateBuildRequest) => Promise<void>;
  /** Saves and optionally recalculates a modified PoB 2 build document. */
  pobSaveBuild: (
    doc: PobBuildDocument,
    options?: { setActive?: boolean; recalculate?: boolean },
  ) => Promise<void>;
  /** Switches the active PoB 2 build. */
  pobSelectBuild: (id: string) => Promise<void>;
  /** Duplicates an existing PoB 2 build. */
  pobCloneBuild: (id: string, newName?: string) => Promise<void>;
  /** Deletes a saved PoB 2 build. */
  pobDeleteBuild: (id: string) => Promise<void>;
  /** Imports a PoB 2 build from a share code, XML document, or `pobb.in` link. */
  pobImportBuild: (params: PobImportBuildRequest) => Promise<boolean>;
  /** Opens a native file dialog to import a `.xml` or `.build` PoB 2 build. */
  pobImportBuildFile: () => Promise<boolean>;
  /** Opens a native file dialog to import a PoE 2 in-game Build Planner (`.build`) file. */
  pobImportInGameBuildFile: () => Promise<boolean>;
  /** Exports a saved PoB 2 build as a share code, XML string, `pobb.in` URL, or `.build` JSON. */
  pobExportBuild: (
    buildId: string,
    format: 'code' | 'xml' | 'pobbin' | 'ingame-json',
    specIndex?: number,
  ) => Promise<string | null>;
  /** Opens a native save dialog to write a PoB 2 `.xml` build file. */
  pobExportBuildFile: (buildId: string) => Promise<void>;
  /** Opens a native save dialog to write a PoE 2 `.build` JSON file for one stage or snapshot. */
  pobExportInGameBuildFile: (
    buildId: string,
    options?: { specIndex?: number; snapshotId?: string },
  ) => Promise<void>;
  /** Atomically writes one stage, all stages, or a snapshot straight into PoE 2's `BuildPlanner` folder. */
  pobSyncToBuildPlanner: (
    params: PobSyncToBuildPlannerRequest,
  ) => Promise<PobSyncToBuildPlannerResult | null>;
  /** Triggers an upstream Lua recalculation for a PoB 2 build. */
  pobCalculateBuild: (buildId?: string) => Promise<void>;
  /** Equips an item into a PoB 2 build slot and recalculates. Returns `true` on success. */
  pobEquipItem: (params: PobEquipItemRequest) => Promise<boolean>;
  /** Equips the currently copied in-game clipboard item into the active build. */
  pobEquipClipboardItem: (slot?: string) => Promise<void>;
  /** Updates passive tree allocations, planned progression queue, or character metadata. */
  pobUpdatePassives: (params: PobUpdatePassivesRequest) => Promise<void>;
  /**
   * Applies an incremental passive tree edit: optimistically to the local active build, then in
   * Main against the latest saved build (rapid edits compose; none are lost).
   */
  pobEditPassiveTree: (buildId: string, edit: PobPassiveTreeEdit) => Promise<void>;
  /** Checks GitHub Releases for a newer upstream `PathOfBuilding-PoE2` runtime. */
  pobCheckRuntimeUpdate: () => Promise<void>;
  /** Downloads, smoke-tests, and activates the latest upstream `PathOfBuilding-PoE2` runtime. */
  pobInstallRuntimeUpdate: () => Promise<void>;
  /** Rolls back the active upstream PoB runtime to an installed version. */
  pobRollbackRuntime: (version: string) => Promise<void>;
  /** Shows a toast for a few seconds. */
  showToast: (message: string, tone?: 'info' | 'success' | 'warn') => void;
}

/** Monotonic counter of `pob:updatePassives` requests; only the newest response is applied. */
let pobTreeEditSeq = 0;
/** Number of `pob:updatePassives` requests awaiting a response. */
let pobTreeEditsInFlight = 0;
// StrictMode can call initialize again before the first IPC response arrives.
function shareStartup(start: () => Promise<void>): () => Promise<void> {
  let pending: Promise<void> | undefined;
  return () => pending ??= start().finally(() => { pending = undefined; });
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let regexDraftSaveTimer: ReturnType<typeof setTimeout> | null = null;
let wikiDraftSaveTimer: ReturnType<typeof setTimeout> | null = null;

function schedulePersistRegexDraft(draft: RegexDraftState): void {
  if (regexDraftSaveTimer) clearTimeout(regexDraftSaveTimer);
  regexDraftSaveTimer = setTimeout(() => {
    void window.poetoolkit.saveUiDraft('regexDraft', {
      target: draft.target,
      category: draft.category,
      baseItems: draft.baseItems,
      selectedStats: draft.selectedStats,
      baseQuery: draft.baseQuery,
      statQuery: draft.statQuery,
      customIncludes: draft.customIncludes,
      customExcludes: draft.customExcludes,
      includeMode: draft.includeMode,
      manualRegex: draft.manualRegex,
      presetName: draft.presetName,
      presetTarget: draft.presetTarget,
    });
  }, 350);
}

function schedulePersistWikiDraft(draft: WikiSearchDraftState): void {
  if (wikiDraftSaveTimer) clearTimeout(wikiDraftSaveTimer);
  wikiDraftSaveTimer = setTimeout(() => {
    void window.poetoolkit.saveUiDraft('wikiSearchDraft', {
      query: draft.query,
      category: draft.category,
      expandedId: draft.expandedId,
      wikiHits: draft.wikiHits.slice(0, 8),
      activeSummary: draft.activeSummary,
    });
  }, 350);
}

/**
 * The renderer's single Zustand store (see {@link ToolkitState}).
 *
 * Call `initialize()` once at startup: it hydrates from `getInitialState` and subscribes to
 * every `window.poetoolkit.on*` event. Read state with narrow selectors so components re-render
 * only when their slice changes.
 *
 * @example
 * ```tsx
 * const currentZone = useToolkitStore((s) => s.currentZone);
 * const snapshot = useToolkitStore((s) => s.getPluginSnapshot<MyPluginConfig>('my-plugin'));
 * const showToast = useToolkitStore((s) => s.showToast);
 * ```
 */
export const useToolkitStore = create<ToolkitState>((set, get) => ({
  initialized: false,
  appVersion: POETOOLKIT_VERSION,
  activeTab: 'price-check',
  anchorPoint: null,
  settings: DEFAULT_APP_SETTINGS,
  plugins: [],
  overlayStatus: {
    platform: 'win32',
    mode: 'companion',
    gameAttached: false,
    gameFocused: false,
    hasUipiAccess: true,
    gameWindowTitle: 'Path of Exile 2',
    supportsNativeOverlay: false,
    supportsGlobalHooks: false,
    driverName: 'initializing',
  },
  economy: {
    league: 'Conquerors of Wraeclast',
    updatedAtMs: 0,
    entriesCount: 0,
    source: 'fallback',
  },
  rateLimit: {
    windows: [],
    nextAllowedAtMs: 0,
    isThrottled: false,
    waitMs: 0,
  },
  availableLeagues: [
    'Conquerors of Wraeclast',
    'HC Conquerors of Wraeclast',
    'Standard',
    'Hardcore',
  ],
  leagueDetection: { league: null, source: 'none' },
  installedBrowsers: [
    { id: 'system-default', name: 'System Default Browser', executablePath: '', isSystemDefault: true },
  ],
  currentZone: null,
  characterLevel: null,
  parsedItemResult: null,
  pobRuntimeStatus: { ...INITIAL_POB_RUNTIME_STATUS },
  pobBuilds: [],
  pobActiveBuild: null,
  pobActiveSummary: null,
  pobTreeGraph: null,
  pobTreeLoading: false,
  pobTreeError: null,
  fullViewportOverlayPluginId: null,
  pobItemDelta: null,
  pobLevelUpPulse: null,
  pobTreeCompareOverride: null,
  pobBusy: false,
  stashSnapshot: null,
  stashSyncing: false,
  stashDetectingAccount: false,
  activeStashRegex: '',
  stashRailScrollOffset: 0,
  stashCalibrating: false,
  regexDraft: { ...INITIAL_REGEX_DRAFT },
  wikiSearchDraft: { ...INITIAL_WIKI_SEARCH_DRAFT },
  updateState: { ...INITIAL_UPDATE_STATE },
  dbStats: null,
  debugLoggingEnabled: false,
  debugLogPath: null,
  toast: null,

  showToast: (message, tone = 'info') => {
    logUiAction('toast', { tone, message }, tone === 'warn' ? 'warn' : 'debug');
    if (toastTimer) clearTimeout(toastTimer);
    const id = Date.now();
    set({ toast: { id, message, tone } });
    toastTimer = setTimeout(() => {
      set((state) => (state.toast?.id === id ? { toast: null } : state));
    }, 3000);
  },

  initialize: shareStartup(async () => {
    if (get().initialized) return;
    const api = window.poetoolkit;
    // Main can attach to the game or read Client.txt while the snapshot is in flight.
    // Retain only the latest values and unsubscribe on failure as well as success.
    let overlay: OverlayStatus | undefined;
    let zone: string | undefined;
    let level: CharacterLevelState | undefined;
    const offOverlay = api.onOverlayStatus(status => { overlay = status; });
    const offLog = api.onGameLogEvent(event => {
      if (event.type === 'zone-entered') zone = event.zoneName;
      if (event.type === 'level-up' && event.isOwnCharacter === true) {
        const { characterName, className, level: value } = event;
        level = { characterName, className, level: value, updatedAtMs: Date.now() };
      }
    });
    let snapshot;
    let defaultParsed;
    try {
      [snapshot, defaultParsed] = await Promise.all([
        api.getInitialState(),
        api.parseItemText(POE2_SAMPLE_ITEMS[0].clipboardText),
      ]);
    } finally {
      offOverlay();
      offLog();
    }
    const initial = {
      ...snapshot,
      overlayStatus: overlay ?? snapshot.overlayStatus,
      currentZone: zone ?? snapshot.currentZone,
      characterLevel: level ?? snapshot.characterLevel,
    };
    setRendererDebugLogging(Boolean(initial.debugLoggingEnabled));

    if (initial.debugLoggingEnabled) {
      window.addEventListener('error', (ev) => {
        logUiAction('window:error', { message: ev.message, filename: ev.filename, line: ev.lineno }, 'error');
      });
      window.addEventListener('unhandledrejection', (ev) => {
        logUiAction(
          'window:unhandledrejection',
          { reason: ev.reason instanceof Error ? ev.reason.message : String(ev.reason) },
          'error',
        );
      });
    }

    const firstEnabledTab: ToolModuleId =
      (initial.plugins.find((p) => p.enabled)?.manifest.id as ToolModuleId | undefined) ?? 'settings';

    set({
      initialized: true,
      appVersion: initial.appVersion || POETOOLKIT_VERSION,
      activeTab: firstEnabledTab,
      settings: initial.settings,
      plugins: initial.plugins,
      overlayStatus: initial.overlayStatus,
      economy: initial.economy,
      rateLimit: initial.rateLimit,
      availableLeagues: initial.availableLeagues,
      leagueDetection: initial.leagueDetection,
      installedBrowsers: initial.installedBrowsers,
      currentZone: initial.currentZone,
      characterLevel: initial.characterLevel,
      stashSnapshot: initial.stashSnapshot,
      pobRuntimeStatus: initial.pobRuntimeStatus ?? { ...INITIAL_POB_RUNTIME_STATUS },
      pobBuilds: initial.pobBuilds ?? [],
      pobActiveBuild: initial.pobActiveBuild?.doc ?? null,
      pobActiveSummary: initial.pobActiveBuild?.summary ?? null,
      updateState: initial.updateState,
      dbStats: initial.dbStats,
      debugLoggingEnabled: initial.debugLoggingEnabled,
      debugLogPath: initial.debugLogPath,
      regexDraft: mergePersistedRegexDraft(initial.persistedDrafts?.regexDraft),
      wikiSearchDraft: mergePersistedWikiDraft(initial.persistedDrafts?.wikiSearchDraft),
      parsedItemResult: defaultParsed,
    });
    logUiAction('renderer:initialized', {
      appVersion: initial.appVersion,
      mode: initial.overlayStatus.mode,
      gameAttached: initial.overlayStatus.gameAttached,
      league: initial.settings.league,
      currentZone: initial.currentZone,
      enabledPlugins: initial.plugins.filter((p) => p.enabled).map((p) => p.manifest.id),
    });

    api.onPluginsChanged((plugins) => {
      set((state) => {
        const isDisabled = (id: string | null) =>
          id !== null && plugins.some((p) => p.manifest.id === id && !p.enabled);
        const currentIsDisabledPlugin = state.activeTab !== 'settings' && isDisabled(state.activeTab);
        const fallbackTab: ToolModuleId = currentIsDisabledPlugin
          ? ((plugins.find((p) => p.enabled)?.manifest.id as ToolModuleId | undefined) ?? 'settings')
          : state.activeTab;
        return {
          plugins,
          activeTab: fallbackTab,
          // A disabled plugin's full-viewport overlay closes with it.
          ...(isDisabled(state.fullViewportOverlayPluginId) ? { fullViewportOverlayPluginId: null } : {}),
          // PoB slice: drop transient HUD state so it does not reappear on re-enable.
          ...(isDisabled(POB_PLUGIN.manifest.id)
            ? { pobItemDelta: null, pobLevelUpPulse: null }
            : {}),
        };
      });
    });

    api.onOverlayStatus((overlayStatus) => {
      set((state) => ({
        overlayStatus,
        stashCalibrating: overlayStatus.mode === 'interactive' ? state.stashCalibrating : false,
        fullViewportOverlayPluginId:
          overlayStatus.gameAttached && overlayStatus.mode !== 'interactive'
            ? null
            : state.fullViewportOverlayPluginId,
      }));
    });

    api.onGameLogEvent((ev: GameLogEvent) => {
      if (ev.type === 'zone-entered') {
        const shouldClear = selectPluginConfig(get().plugins, REGEX_SEARCH_PLUGIN)
          .autoClearStashOnZoneLeave;
        set((state) => ({
          currentZone: ev.zoneName,
          activeStashRegex: shouldClear && state.currentZone !== ev.zoneName ? '' : state.activeStashRegex,
        }));
      } else if (ev.type === 'level-up' && ev.isOwnCharacter === true) {
        // Match main's character state. A disabled build plugin cannot identify the player.
        set({
          characterLevel: {
            characterName: ev.characterName,
            className: ev.className,
            level: ev.level,
            updatedAtMs: Date.now(),
          },
          pobLevelUpPulse: {
            level: ev.level,
            className: ev.className,
            atMs: Date.now(),
          },
        });
      }
    });

    api.onPobRuntimeStatus((pobRuntimeStatus) => {
      set((state) => ({
        pobRuntimeStatus,
        // Clear any prior tree-load error when a runtime becomes ready so the UI can load it.
        pobTreeError: pobRuntimeStatus.ready ? null : state.pobTreeError,
        // A background install or rollback changes the tree data: reload the graph on next use.
        pobTreeGraph:
          state.pobTreeGraph && pobRuntimeStatus.activeVersion &&
          state.pobTreeGraph.runtimeVersion !== pobRuntimeStatus.activeVersion
            ? null
            : state.pobTreeGraph,
      }));
    });

    api.onPobItemDelta((pobItemDelta) => {
      set({ pobItemDelta });
    });

    api.onPobActiveBuildChanged((payload) => {
      set((state) => {
        // While tree edits are in flight the local (optimistic) doc is newer than this broadcast;
        // keep it and take only the summary and build list.
        const keepLocalDoc =
          pobTreeEditsInFlight > 0 && state.pobActiveBuild?.id === payload.build?.id;
        return {
          pobActiveBuild: keepLocalDoc ? state.pobActiveBuild : payload.build,
          pobActiveSummary: payload.summary,
          pobBuilds: payload.builds,
        };
      });
      void get().refreshDbStats();
    });

    api.onLeagueSync((payload) => {
      set((state) => ({
        availableLeagues: payload.availableLeagues,
        leagueDetection: payload.leagueDetection,
        settings: payload.settings,
        economy: payload.economy ?? state.economy,
      }));
      void get().refreshDbStats();
    });

    api.onStashAccountDetected((payload) => {
      set({ settings: payload.settings });
      get().showToast(`Auto-detected PoE 2 account: ${payload.accountName}`, 'success');
      void get().syncPublicStash(payload.accountName, false);
    });

    api.onStashSynced((snapshot) => {
      set({ stashSnapshot: snapshot });
      void get().refreshDbStats();
    });

    api.onUpdateStatus((updateState) => {
      set({ updateState });
    });

    api.onHotkeyTriggered((ev) => {
      if (ev.toastMessage) {
        get().showToast(ev.toastMessage, 'warn');
        return;
      }
      if (ev.openFullViewportOverlay && ev.activeModule) {
        const state = get();
        if (state.fullViewportOverlayPluginId === ev.activeModule) {
          set({ fullViewportOverlayPluginId: null });
          if (state.overlayStatus.gameAttached) {
            void state.dismissOverlayToGame();
          }
          return;
        }
        set({
          activeTab: ev.activeModule,
          fullViewportOverlayPluginId: ev.activeModule,
          anchorPoint: ev.anchorPoint ?? null,
        });
        return;
      }
      if (ev.activeModule) {
        set((state) => {
          const nextDraft = ev.preferredRegexTarget
            ? {
                ...state.regexDraft,
                target: ev.preferredRegexTarget,
                ...(ev.preferredRegexTarget === 'vendor'
                  ? { category: 'vendor-stash' as const }
                  : {}),
              }
            : state.regexDraft;
          if (ev.preferredRegexTarget) {
            schedulePersistRegexDraft(nextDraft);
          }
          return {
            activeTab: ev.activeModule!,
            fullViewportOverlayPluginId: null,
            anchorPoint: ev.anchorPoint ?? null,
            ...(ev.capturedItem?.item ? { parsedItemResult: ev.capturedItem } : {}),
            regexDraft: nextDraft,
          };
        });
      }
    });
  }),

  setActiveTab: (tab) => {
    logUiAction('tab:select', { tab });
    set({ activeTab: tab });
  },

  setPluginEnabled: async (pluginId, enabled) => {
    const res = await window.poetoolkit.setPluginEnabled(pluginId, enabled);
    set((state) => {
      const currentIsDisabledPlugin =
        state.activeTab !== 'settings' &&
        res.plugins.some((p) => p.manifest.id === state.activeTab && !p.enabled);
      const fallbackTab: ToolModuleId = currentIsDisabledPlugin
        ? ((res.plugins.find((p) => p.enabled)?.manifest.id as ToolModuleId | undefined) ?? 'settings')
        : state.activeTab;
      return {
        plugins: res.plugins,
        settings: res.settings,
        activeTab: fallbackTab,
      };
    });
    const target = res.plugins.find((p) => p.manifest.id === pluginId);
    if (!res.ok) {
      get().showToast(res.error ?? `Unable to update plugin "${pluginId}".`, 'warn');
    } else if (target) {
      get().showToast(
        `${target.manifest.name} ${enabled ? 'enabled' : 'disabled'}`,
        enabled ? 'success' : 'info',
      );
    }
  },

  updatePluginConfig: async (pluginId, patch) => {
    const res = await window.poetoolkit.updatePluginConfig(pluginId, patch);
    set({ plugins: res.plugins, settings: res.settings });
    if (!res.ok) {
      get().showToast(res.error ?? `Invalid configuration for "${pluginId}".`, 'warn');
    }
  },

  resetPluginConfig: async (pluginId) => {
    const res = await window.poetoolkit.resetPluginConfig(pluginId);
    set({ plugins: res.plugins, settings: res.settings });
    const target = res.plugins.find((p) => p.manifest.id === pluginId);
    if (!res.ok) {
      get().showToast(res.error ?? `Could not reset plugin "${pluginId}".`, 'warn');
    } else {
      get().showToast(
        `Reset ${target?.manifest.name ?? pluginId} settings to defaults`,
        'info',
      );
    }
  },

  isPluginEnabled: (pluginId) => {
    const snap = get().plugins.find((p) => p.manifest.id === pluginId);
    return snap ? snap.enabled : true;
  },

  getPluginSnapshot: <TConfig = Record<string, unknown>>(pluginId: string) => {
    return get().plugins.find((p) => p.manifest.id === pluginId) as
      | PluginRuntimeSnapshot<TConfig>
      | undefined;
  },

  updateSettings: async (patch) => {
    const updated = await window.poetoolkit.updateSettings(patch);
    set({ settings: updated });
  },

  updatePanelLayout: async (panelId, patch) => {
    const updated = await window.poetoolkit.updatePanelLayout(panelId, patch);
    set({ settings: updated });
  },

  resetPanelLayouts: async () => {
    const updated = await window.poetoolkit.resetPanelLayouts();
    set({ settings: updated });
    get().showToast('Reset all overlay panel positions & sizes to defaults', 'info');
  },

  resetHotkeys: async () => {
    const updated = await window.poetoolkit.resetHotkeys();
    set({ settings: updated });
    get().showToast('Reset all hotkeys to default bindings', 'info');
  },

  detectLeagueNow: async () => {
    const payload = await window.poetoolkit.detectLeague();
    set((state) => ({
      availableLeagues: payload.availableLeagues,
      leagueDetection: payload.leagueDetection,
      settings: payload.settings,
      economy: payload.economy ?? state.economy,
    }));
    get().showToast(
      payload.leagueDetection.league
        ? `Active league: ${payload.leagueDetection.league} (${payload.leagueDetection.detail ?? payload.leagueDetection.source})`
        : 'Could not auto-detect league; choose manually.',
      payload.leagueDetection.league ? 'success' : 'warn',
    );
  },

  rescanBrowsers: async () => {
    const installedBrowsers = await window.poetoolkit.getInstalledBrowsers();
    set({ installedBrowsers });
    get().showToast(`Detected ${Math.max(0, installedBrowsers.length - 1)} installed browser(s)`, 'info');
  },

  refreshEconomy: async () => {
    const economy = await window.poetoolkit.refreshEconomy(get().settings.league);
    set({ economy });
    void get().refreshDbStats();
    get().showToast(
      economy.source === 'poe.ninja'
        ? `Synced ${economy.entriesCount} poe.ninja prices (${economy.league})`
        : economy.error || 'Using offline reference prices',
      economy.source === 'poe.ninja' ? 'success' : 'warn',
    );
  },

  setOverlayMode: async (mode) => {
    const status = await window.poetoolkit.setOverlayMode(mode);
    set({ overlayStatus: status });
  },

  dismissOverlayToGame: async () => {
    logUiAction('overlay:dismissToGame', { activeTab: get().activeTab });
    set({ stashCalibrating: false, fullViewportOverlayPluginId: null });
    await window.poetoolkit.focusGame();
  },

  setActiveStashRegex: (regex) => set({ activeStashRegex: regex }),
  clearActiveStashRegex: () => set({ activeStashRegex: '' }),
  setStashRailScrollOffset: (offset) => set({ stashRailScrollOffset: Math.max(0, offset) }),
  setStashCalibrating: (calibrating) => set({ stashCalibrating: calibrating }),

  syncPublicStash: async (accountName, force = true) => {
    set({ stashSyncing: true });
    try {
      const snapshot = await window.poetoolkit.syncPublicStash(accountName, force);
      const refreshed = await window.poetoolkit.getInitialState();
      set({
        stashSnapshot: snapshot.error && snapshot.items.length === 0 ? get().stashSnapshot : snapshot,
        settings: refreshed.settings,
        dbStats: refreshed.dbStats,
        stashSyncing: false,
      });
      if (snapshot.error && snapshot.items.length === 0) {
        get().showToast(snapshot.error, 'warn');
      } else if (snapshot.items.length === 0) {
        get().showToast(
          `No Public items found for "${snapshot.accountName}" in ${snapshot.league}. Mark tabs Public in PoE 2 first.`,
          'warn',
        );
      } else {
        get().showToast(
          `Synced ${snapshot.items.length} items across ${snapshot.tabs.length} public tab(s) into SQLite!`,
          'success',
        );
      }
      return snapshot;
    } finally {
      set({ stashSyncing: false });
    }
  },

  detectStashAccount: async (openLoginIfNeeded = true) => {
    set({ stashDetectingAccount: true });
    try {
      const res = await window.poetoolkit.detectStashAccount(openLoginIfNeeded);
      if (res.accountName) {
        get().showToast(
          `Detected account: ${res.accountName} (${res.detail ?? res.source})`,
          'success',
        );
      } else if (openLoginIfNeeded) {
        get().showToast(
          'Sign in with Steam/GGG in the opened window — PoEToolkit will capture your AccountName automatically!',
          'info',
        );
      }
    } finally {
      set({ stashDetectingAccount: false });
    }
  },

  importStashSnapshotFile: async () => {
    const snapshot = await window.poetoolkit.importStashSnapshotFile();
    if (!snapshot) return null;
    if (snapshot.error && snapshot.items.length === 0) {
      get().showToast(snapshot.error, 'warn');
      return snapshot;
    }
    const refreshed = await window.poetoolkit.getInitialState();
    set({ stashSnapshot: snapshot, settings: refreshed.settings, dbStats: refreshed.dbStats });
    get().showToast(
      `Imported ${snapshot.items.length} items across ${snapshot.tabs.length} tab(s) into SQLite`,
      'success',
    );
    return snapshot;
  },

  clearStashSnapshot: async () => {
    await window.poetoolkit.clearStashSnapshot();
    const dbStats = await window.poetoolkit.getDatabaseStats();
    set({ stashSnapshot: null, activeStashRegex: '', dbStats });
    get().showToast('Cleared SQLite stash cache', 'info');
  },

  updateStashSearchConfig: async (patch) => {
    const updated = await window.poetoolkit.updateStashSearchConfig(patch);
    set({ settings: updated });
  },

  updateRegexDraft: (patch) =>
    set((state) => {
      const next = { ...state.regexDraft, ...patch };
      schedulePersistRegexDraft(next);
      return { regexDraft: next };
    }),

  updateWikiSearchDraft: (patch) =>
    set((state) => {
      const next = { ...state.wikiSearchDraft, ...patch };
      schedulePersistWikiDraft(next);
      return { wikiSearchDraft: next };
    }),

  loadStarterRegexPresets: async () => {
    const updated = await window.poetoolkit.loadStarterRegexPresets();
    set({ settings: updated });
    get().showToast('Loaded starter Vendor & Waystone presets!', 'success');
  },

  checkForUpdates: async () => {
    const state = await window.poetoolkit.checkForUpdates();
    set({ updateState: state });
    if (state.status === 'update-available') {
      get().showToast(`Update v${state.latestVersion} is available!`, 'success');
    } else if (state.status === 'up-to-date') {
      get().showToast(`You are on the latest version (v${state.currentVersion}).`, 'info');
    } else if (state.status === 'error') {
      get().showToast(state.error ?? 'Update check failed.', 'warn');
    }
  },

  downloadUpdate: async () => {
    const state = await window.poetoolkit.downloadUpdate();
    set({ updateState: state });
    if (state.status === 'ready-to-install') {
      get().showToast(`Update v${state.latestVersion} verified & ready to install!`, 'success');
    } else if (state.status === 'error') {
      get().showToast(state.error ?? 'Failed to download update.', 'warn');
    }
  },

  installUpdateAndRestart: async () => {
    const res = await window.poetoolkit.installUpdateAndRestart();
    if (!res.ok) {
      get().showToast(res.error ?? 'Failed to launch installer.', 'warn');
    }
  },

  refreshDbStats: async () => {
    const dbStats = await window.poetoolkit.getDatabaseStats();
    set({ dbStats });
  },

  clearApiCache: async () => {
    const dbStats = await window.poetoolkit.clearApiCache();
    set({ dbStats });
    get().showToast('Cleared local SQLite API response cache', 'info');
  },

  parseItemText: async (rawText) => {
    const parsedItemResult = await window.poetoolkit.parseItemText(rawText);
    if (!parsedItemResult.item) {
      get().showToast('Not a valid PoE 2 item copy (use Ctrl+Alt+C or Ctrl+C).', 'warn');
      return;
    }
    set({ parsedItemResult, activeTab: 'price-check' });
  },

  captureClipboardItem: async () => {
    const res = await window.poetoolkit.captureClipboardItem();
    if (!res.item) {
      get().showToast('No PoE 2 item in clipboard — hover an item in-game and press Ctrl+D.', 'warn');
      return;
    }
    set({ parsedItemResult: res, activeTab: 'price-check' });
  },

  setFullViewportOverlay: (pluginId) => {
    set({ fullViewportOverlayPluginId: pluginId });
  },

  setPobTreeOverlayOpen: (open) => {
    get().setFullViewportOverlay(open ? POB_PLUGIN.manifest.id : null);
    if (!open && get().pobTreeCompareOverride) {
      set({ pobTreeCompareOverride: null });
    }
    if (open && !get().pobTreeGraph) {
      void get().pobLoadTreeGraph();
    }
  },

  setPobTreeCompareOverride: (override) => set({ pobTreeCompareOverride: override }),

  dismissPobItemDelta: () => set({ pobItemDelta: null }),

  clearPobLevelUpPulse: () => set({ pobLevelUpPulse: null }),

  pobLoadTreeGraph: async (treeVersion) => {
    const existing = get().pobTreeGraph;
    if (existing && (!treeVersion || existing.version === treeVersion)) {
      return existing;
    }
    if (get().pobTreeLoading) return existing;
    set({ pobTreeLoading: true, pobTreeError: null });
    try {
      const graph = await window.poetoolkit.pobGetTreeGraph(treeVersion);
      set({ pobTreeGraph: graph, pobTreeLoading: false, pobTreeError: null });
      return graph;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load PoE 2 passive tree data.';
      set({ pobTreeLoading: false, pobTreeError: message });
      get().showToast(message, 'warn');
      return null;
    }
  },

  pobCreateBuild: async (params) => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobCreateBuild(params);
      set({
        pobActiveBuild: res.doc,
        pobActiveSummary: res.summary,
        pobBuilds: res.builds,
      });
      get().showToast(`Created build "${res.doc.name}"`, 'success');
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Failed to create build.', 'warn');
    } finally {
      set({ pobBusy: false });
    }
  },

  pobSaveBuild: async (doc, options) => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobSaveBuild(doc, options);
      set({
        pobActiveBuild: res.doc,
        pobActiveSummary: res.summary,
        pobBuilds: res.builds,
      });
      if (res.warnings?.length) {
        get().showToast(res.warnings[0], 'warn');
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Failed to save build.', 'warn');
    } finally {
      set({ pobBusy: false });
    }
  },

  pobSelectBuild: async (id) => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobSetActiveBuild(id);
      set({
        pobActiveBuild: res.doc,
        pobActiveSummary: res.summary,
        pobBuilds: res.builds,
      });
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Failed to switch active build.', 'warn');
    } finally {
      set({ pobBusy: false });
    }
  },

  pobCloneBuild: async (id, newName) => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobCloneBuild(id, newName);
      set({
        pobActiveBuild: res.doc,
        pobActiveSummary: res.summary,
        pobBuilds: res.builds,
      });
      get().showToast(`Cloned build "${res.doc.name}"`, 'success');
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Failed to clone build.', 'warn');
    } finally {
      set({ pobBusy: false });
    }
  },

  pobDeleteBuild: async (id) => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobDeleteBuild(id);
      set({
        pobBuilds: res.builds,
        pobActiveBuild: res.activeBuild,
        pobActiveSummary: res.activeSummary,
        pobTreeCompareOverride: null,
      });
      const removedFiles = res.deletedPlannerFiles?.length ?? 0;
      get().showToast(
        removedFiles > 0
          ? `Deleted build and removed ${removedFiles} .build file${removedFiles === 1 ? '' : 's'} from BuildPlanner`
          : 'Deleted saved build',
        'info',
      );
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Failed to delete build.', 'warn');
    } finally {
      set({ pobBusy: false });
    }
  },

  pobImportBuild: async (params) => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobImportBuild(params);
      set({
        pobActiveBuild: res.doc,
        pobActiveSummary: res.summary,
        pobBuilds: res.builds,
      });
      get().showToast(
        res.warnings?.length
          ? `Imported "${res.doc.name}" (${res.warnings[0]})`
          : `Imported "${res.doc.name}" (Lv ${res.doc.level} ${res.doc.ascendancyName !== 'None' ? res.doc.ascendancyName : res.doc.className})`,
        res.warnings?.length ? 'info' : 'success',
      );
      return true;
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Failed to import PoB build.', 'warn');
      return false;
    } finally {
      set({ pobBusy: false });
    }
  },

  pobImportBuildFile: async () => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobImportBuildFile();
      if (!res) return false;
      set({
        pobActiveBuild: res.doc,
        pobActiveSummary: res.summary,
        pobBuilds: res.builds,
      });
      get().showToast(
        res.warnings?.length
          ? `Imported "${res.doc.name}" (${res.warnings[0]})`
          : `Imported "${res.doc.name}" from file`,
        res.warnings?.length ? 'info' : 'success',
      );
      return true;
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Failed to import build file.', 'warn');
      return false;
    } finally {
      set({ pobBusy: false });
    }
  },

  pobImportInGameBuildFile: async () => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobImportInGameBuildFile();
      if (!res) return false;
      set({
        pobActiveBuild: res.doc,
        pobActiveSummary: res.summary,
        pobBuilds: res.builds,
      });
      get().showToast(
        res.warnings?.length
          ? `Imported .build "${res.doc.name}" (${res.warnings[0]})`
          : `Imported in-game .build "${res.doc.name}"`,
        res.warnings?.length ? 'info' : 'success',
      );
      return true;
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Failed to import .build file.', 'warn');
      return false;
    } finally {
      set({ pobBusy: false });
    }
  },

  pobExportBuild: async (buildId, format, specIndex) => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobExportBuild({ buildId, format, specIndex });
      await window.poetoolkit.copyText(res.payload);
      get().showToast(
        format === 'pobbin'
          ? `Uploaded & copied pobb.in link: ${res.payload}`
          : format === 'xml'
            ? 'Copied PoB 2 XML to clipboard'
            : format === 'ingame-json'
              ? res.warnings?.length
                ? `Copied .build JSON (${res.warnings[0]})`
                : 'Copied PoE 2 in-game .build JSON to clipboard'
              : 'Copied PoB 2 share code to clipboard',
        'success',
      );
      return res.payload;
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Failed to export build.', 'warn');
      return null;
    } finally {
      set({ pobBusy: false });
    }
  },

  pobExportBuildFile: async (buildId) => {
    try {
      const res = await window.poetoolkit.pobExportBuildFile(buildId);
      if (res.ok) {
        get().showToast('Saved PoB 2 XML build file', 'success');
      } else if (!res.cancelled) {
        get().showToast(res.error ?? 'Failed to save XML file.', 'warn');
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Failed to save XML file.', 'warn');
    }
  },

  pobExportInGameBuildFile: async (buildId, options) => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobExportInGameBuildFile({
        buildId,
        specIndex: options?.specIndex,
        snapshotId: options?.snapshotId,
      });
      if (res.ok) {
        get().showToast(
          res.warnings?.length
            ? `Saved .build file (${res.warnings[0]})`
            : 'Saved PoE 2 in-game .build file',
          'success',
        );
      } else if (!res.cancelled) {
        get().showToast(res.error ?? 'Failed to save .build file.', 'warn');
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Failed to save .build file.', 'warn');
    } finally {
      set({ pobBusy: false });
    }
  },

  pobSyncToBuildPlanner: async (params) => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobSyncToBuildPlanner(params);
      const count = res.files.length;
      const summaryLabel =
        count === 1
          ? `Synced "${res.files[0].filename}" to PoE 2 BuildPlanner`
          : `Synced ${count} stage .build files to PoE 2 BuildPlanner`;
      get().showToast(
        res.warnings.length > 0 ? `${summaryLabel} (${res.warnings[0]})` : summaryLabel,
        'success',
      );
      return res;
    } catch (err) {
      get().showToast(
        err instanceof Error ? err.message : 'Failed to sync to PoE 2 BuildPlanner.',
        'warn',
      );
      return null;
    } finally {
      set({ pobBusy: false });
    }
  },

  pobCalculateBuild: async (buildId) => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobCalculateBuild(buildId);
      if (get().pobActiveBuild?.id === res.buildId) {
        set({ pobActiveSummary: res.summary });
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Calculation failed.', 'warn');
    } finally {
      set({ pobBusy: false });
    }
  },

  pobEquipItem: async (params) => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobEquipItem(params);
      set({
        pobActiveBuild: res.doc,
        pobActiveSummary: res.summary,
        pobBuilds: res.builds,
      });
      get().showToast(`Equipped item to ${params.slot}`, 'success');
      return true;
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Failed to equip item.', 'warn');
      return false;
    } finally {
      set({ pobBusy: false });
    }
  },

  pobEquipClipboardItem: async (slot) => {
    set({ pobBusy: true });
    try {
      const res = await window.poetoolkit.pobEquipClipboardItem({
        buildId: get().pobActiveBuild?.id,
        slot,
      });
      set({
        pobActiveBuild: res.doc,
        pobActiveSummary: res.summary,
        pobBuilds: res.builds,
      });
      get().showToast(
        slot ? `Equipped clipboard item into ${slot}` : 'Equipped clipboard item into build',
        'success',
      );
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Unable to equip clipboard item.', 'warn');
    } finally {
      set({ pobBusy: false });
    }
  },

  pobUpdatePassives: async (params) => {
    const seq = ++pobTreeEditSeq;
    pobTreeEditsInFlight++;
    try {
      const res = await window.poetoolkit.pobUpdatePassives(params);
      // Only the newest response is authoritative; older ones would undo optimistic edits.
      if (seq === pobTreeEditSeq) {
        set((state) => ({
          pobActiveBuild:
            !state.pobActiveBuild || state.pobActiveBuild.id === res.doc.id ? res.doc : state.pobActiveBuild,
          // A pending summary is the previous one; the fresh one arrives via onPobActiveBuildChanged.
          pobActiveSummary: res.summaryPending ? state.pobActiveSummary : res.summary,
          pobBuilds: res.builds,
        }));
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Failed to update passives.', 'warn');
      // Resync with Main only if the user is still viewing the same build.
      const active = await window.poetoolkit.pobGetActiveBuild().catch(() => null);
      if (
        seq === pobTreeEditSeq &&
        active &&
        (!params.buildId || active.doc.id === params.buildId) &&
        (!get().pobActiveBuild || get().pobActiveBuild?.id === active.doc.id)
      ) {
        set({ pobActiveBuild: active.doc, pobActiveSummary: active.summary });
      }
    } finally {
      pobTreeEditsInFlight--;
    }
  },

  pobEditPassiveTree: (buildId, edit) => {
    const current = get().pobActiveBuild;
    let specIndex: number | undefined;
    if (current && current.id === buildId) {
      // Optimistic: apply the same pure edit Main applies, so the tree updates instantly.
      const specIdx = Math.max(0, Math.min(current.activeSpecIndex, current.treeSpecs.length - 1));
      specIndex = specIdx;
      const spec = current.treeSpecs[specIdx];
      if (spec) {
        const nextSpecs = current.treeSpecs.map((s, i) => (i === specIdx ? applyPobPassiveTreeEdit(s, edit) : s));
        set({ pobActiveBuild: { ...current, treeSpecs: nextSpecs } });
      }
    }
    return get().pobUpdatePassives({ buildId, specIndex, edit });
  },

  pobCheckRuntimeUpdate: async () => {
    try {
      const status = await window.poetoolkit.pobCheckRuntimeUpdate();
      set({ pobRuntimeStatus: status });
      if (status.updateStatus === 'update-available') {
        get().showToast(`Upstream PathOfBuilding-PoE2 v${status.latestVersion} available!`, 'success');
      } else if (status.updateStatus === 'up-to-date') {
        get().showToast(`PoB-PoE2 runtime v${status.activeVersion} is up to date.`, 'info');
      } else if (status.updateStatus === 'error') {
        get().showToast(status.error ?? 'PoB runtime update check failed.', 'warn');
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'PoB update check failed.', 'warn');
    }
  },

  pobInstallRuntimeUpdate: async () => {
    try {
      const status = await window.poetoolkit.pobInstallRuntimeUpdate();
      set((state) => ({
        pobRuntimeStatus: status,
        pobTreeGraph: status.updateStatus === 'ready' ? null : state.pobTreeGraph,
        pobTreeError: status.updateStatus === 'ready' ? null : state.pobTreeError,
      }));
      if (status.updateStatus === 'ready') {
        // Installing a release on purpose ends a pin, so automatic updates resume.
        if (selectPluginConfig(get().plugins, POB_PLUGIN).pinnedRuntimeVersion) {
          await get().updatePluginConfig(POB_PLUGIN.manifest.id, { pinnedRuntimeVersion: '' });
        }
        get().showToast(
          `Updated & verified PathOfBuilding-PoE2 v${status.activeVersion}!`,
          'success',
        );
      } else if (status.updateStatus === 'error') {
        get().showToast(status.error ?? 'PoB runtime update failed.', 'warn');
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'PoB runtime update failed.', 'warn');
    }
  },

  pobRollbackRuntime: async (version) => {
    try {
      const status = await window.poetoolkit.pobRollbackRuntime(version);
      set((state) => ({
        pobRuntimeStatus: status,
        pobTreeGraph: status.updateStatus === 'ready' ? null : state.pobTreeGraph,
        pobTreeError: status.updateStatus === 'ready' ? null : state.pobTreeError,
      }));
      if (status.updateStatus === 'ready') {
        // A manual switch pins the version, so automatic installs do not undo it.
        await get().updatePluginConfig(POB_PLUGIN.manifest.id, { pinnedRuntimeVersion: version });
        get().showToast(
          `Switched PoB runtime to v${status.activeVersion} and pinned it (unpin in Settings to resume automatic updates)`,
          'info',
        );
      } else if (status.updateStatus === 'error') {
        get().showToast(status.error ?? 'Rollback failed.', 'warn');
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Rollback failed.', 'warn');
    }
  },
}));
