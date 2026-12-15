/**
 * Renderer state: the Zustand store that mirrors Main over IPC and the actions React components
 * call. Plugin components consume it through `useToolkitStore` selectors.
 *
 * @module
 */
import { create } from 'zustand';
import {
  DEFAULT_APP_SETTINGS,
  POE2_SAMPLE_ITEMS,
  POETOOLKIT_VERSION,
  type AppSettings,
  type CodexCategory,
  type EconomySnapshot,
  type OverlayPanelId,
  type PanelLayoutConfig,
  type PluginRuntimeSnapshot,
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
import type { AnchorPoint, ParsedItemResponse } from '../../../main/ipc-contract.js';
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
  /** Most recently captured or pasted item with its estimate and links. */
  parsedItemResult: ParsedItemResponse | null;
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
  /** Shows a toast for a few seconds. */
  showToast: (message: string, tone?: 'info' | 'success' | 'warn') => void;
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
  parsedItemResult: null,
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

  initialize: async () => {
    if (get().initialized) return;
    const api = window.poetoolkit;
    const initial = await api.getInitialState();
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

    const defaultParsed = await api.parseItemText(POE2_SAMPLE_ITEMS[0].clipboardText);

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
      stashSnapshot: initial.stashSnapshot,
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
        const currentIsDisabledPlugin =
          state.activeTab !== 'settings' &&
          plugins.some((p) => p.manifest.id === state.activeTab && !p.enabled);
        const fallbackTab: ToolModuleId = currentIsDisabledPlugin
          ? ((plugins.find((p) => p.enabled)?.manifest.id as ToolModuleId | undefined) ?? 'settings')
          : state.activeTab;
        const regexDisabled = plugins.some((p) => p.manifest.id === 'regex-builder' && !p.enabled);
        return {
          plugins,
          activeTab: fallbackTab,
          ...(regexDisabled ? { stashCalibrating: false } : {}),
        };
      });
    });

    api.onOverlayStatus((overlayStatus) => {
      set((state) => ({
        overlayStatus,
        stashCalibrating: overlayStatus.mode === 'interactive' ? state.stashCalibrating : false,
      }));
    });

    api.onGameLogEvent((ev: GameLogEvent) => {
      if (ev.type === 'zone-entered') {
        const shouldClear = get().settings.stashSearch.autoClearOnZoneLeave;
        set((state) => ({
          currentZone: ev.zoneName,
          activeStashRegex: shouldClear ? '' : state.activeStashRegex,
        }));
      }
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
            anchorPoint: ev.anchorPoint ?? null,
            ...(ev.capturedItem?.item ? { parsedItemResult: ev.capturedItem } : {}),
            regexDraft: nextDraft,
          };
        });
      }
    });
  },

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
        ...(pluginId === 'regex-builder' && !enabled ? { stashCalibrating: false } : {}),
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
    set({ stashCalibrating: false });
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
}));
