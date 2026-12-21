import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  CodexCategory,
  DebugLogLevel,
  DebugLogScope,
  OverlayPanelId,
  PanelLayoutConfig,
  PluginRuntimeSnapshot,
  PobBuildDocument,
  PobItemDeltaResult,
  PobRuntimeStatus,
  SavedRegexPreset,
  StashRailCalibration,
  StashSearchConfig,
  StashSyncSnapshot,
  UpdateState,
} from '@poetoolkit/core';
import type { GameLogEvent, OverlayMode, OverlayStatus } from '@poetoolkit/native-os';
import type {
  HotkeyTriggeredEvent,
  LeagueSyncPayload,
  PobActiveBuildChangedPayload,
  PobCreateBuildRequest,
  PobEquipItemRequest,
  PobExportBuildRequest,
  PobImportBuildRequest,
  PobSyncToBuildPlannerRequest,
  PobUpdatePassivesRequest,
  PoeToolkitDesktopApi,
  StashAccountDetectedPayload,
  TradeSearchRequest,
} from '../main/ipc-contract.js';

const api: PoeToolkitDesktopApi = {
  addonSession: action => ipcRenderer.invoke('addons:session', action),
  addonCards: () => ipcRenderer.invoke('addons:cards'),
  addons: command => ipcRenderer.invoke('addons:request', command),
  getInitialState: () => ipcRenderer.invoke('app:getInitialState'),
  updateSettings: (patch: Partial<AppSettings>) => ipcRenderer.invoke('settings:update', patch),
  updatePanelLayout: (panelId: OverlayPanelId, patch: Partial<PanelLayoutConfig>) =>
    ipcRenderer.invoke('settings:updatePanelLayout', panelId, patch),
  resetPanelLayouts: () => ipcRenderer.invoke('settings:resetPanelLayouts'),
  resetHotkeys: () => ipcRenderer.invoke('settings:resetHotkeys'),
  saveUiDraft: (key, draft) => ipcRenderer.invoke('storage:saveUiDraft', key, draft),

  listPlugins: () => ipcRenderer.invoke('plugins:list'),
  setPluginEnabled: (pluginId: string, enabled: boolean) =>
    ipcRenderer.invoke('plugins:setEnabled', pluginId, enabled),
  updatePluginConfig: (pluginId: string, patch: Record<string, unknown>) =>
    ipcRenderer.invoke('plugins:updateConfig', pluginId, patch),
  resetPluginConfig: (pluginId: string) => ipcRenderer.invoke('plugins:resetConfig', pluginId),

  fetchLeagues: () => ipcRenderer.invoke('leagues:fetch'),
  detectLeague: () => ipcRenderer.invoke('leagues:detect'),

  getInstalledBrowsers: () => ipcRenderer.invoke('system:getInstalledBrowsers'),
  pickCustomBrowserExecutable: () => ipcRenderer.invoke('system:pickCustomBrowserExecutable'),

  setOverlayMode: (mode: OverlayMode) => ipcRenderer.invoke('overlay:setMode', mode),
  setOverlayMousePassthrough: (
    ignore: boolean,
    forward?: boolean,
    interactiveRect?: { x: number; y: number; width: number; height: number },
  ) => ipcRenderer.invoke('overlay:setMousePassthrough', ignore, forward, interactiveRect),
  focusGame: () => ipcRenderer.invoke('overlay:focusGame'),
  minimizeWindow: () => ipcRenderer.invoke('overlay:minimize'),
  closeApp: () => ipcRenderer.invoke('overlay:close'),

  refreshEconomy: (league?: string) => ipcRenderer.invoke('market:refreshEconomy', league),
  parseItemText: (rawText: string) => ipcRenderer.invoke('market:parseItem', rawText),
  captureClipboardItem: () => ipcRenderer.invoke('market:captureClipboardItem'),
  searchTrade2: (req: TradeSearchRequest) => ipcRenderer.invoke('market:searchTrade2', req),
  getRateLimit: () => ipcRenderer.invoke('market:getRateLimit'),

  searchCodex: (query: string, category?: CodexCategory | 'All') =>
    ipcRenderer.invoke('codex:search', query, category),
  searchWiki: (query: string) => ipcRenderer.invoke('wiki:search', query),
  fetchWikiSummary: (title: string) => ipcRenderer.invoke('wiki:summary', title),

  searchBaseItems: (query: string) => ipcRenderer.invoke('regex:searchBaseItems', query),
  saveRegexPreset: (preset: Omit<SavedRegexPreset, 'id' | 'createdAtMs'>) =>
    ipcRenderer.invoke('regex:savePreset', preset),
  updateRegexPreset: (preset: SavedRegexPreset) =>
    ipcRenderer.invoke('regex:updatePreset', preset),
  loadStarterRegexPresets: () => ipcRenderer.invoke('regex:loadStarterPresets'),
  deleteRegexPreset: (id: string) => ipcRenderer.invoke('regex:deletePreset', id),
  togglePinRegexPreset: (id: string) => ipcRenderer.invoke('regex:togglePinPreset', id),
  sendRegexToGame: (regex: string) => ipcRenderer.invoke('regex:sendToGame', regex),

  syncPublicStash: (accountName?: string, force = true) =>
    ipcRenderer.invoke('stash:syncPublic', accountName, force),
  detectStashAccount: (openLoginIfNeeded?: boolean) =>
    ipcRenderer.invoke('stash:detectAccount', openLoginIfNeeded),
  importStashSnapshotFile: () => ipcRenderer.invoke('stash:importSnapshotFile'),
  clearStashSnapshot: () => ipcRenderer.invoke('stash:clearSnapshot'),
  updateStashSearchConfig: (
    patch: Partial<Omit<StashSearchConfig, 'rail'>> & { rail?: Partial<StashRailCalibration> },
  ) => ipcRenderer.invoke('stash:updateConfig', patch),

  getDatabaseStats: () => ipcRenderer.invoke('storage:getStats'),
  clearApiCache: () => ipcRenderer.invoke('storage:clearApiCache'),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  installUpdateAndRestart: () => ipcRenderer.invoke('updater:installAndRestart'),
  logDebugAction: (
    scope: DebugLogScope,
    event: string,
    meta?: Record<string, unknown>,
    level: DebugLogLevel = 'info',
  ) => {
    ipcRenderer.send('debug:logAction', scope, event, meta, level);
  },

  openExternalUrl: (url: string) => ipcRenderer.invoke('actions:openExternalUrl', url),
  openTradeLoginWindow: () => ipcRenderer.invoke('actions:openTradeLoginWindow'),
  copyText: (text: string) => ipcRenderer.invoke('actions:copyText', text),
  pickClientLogFile: () => ipcRenderer.invoke('system:pickClientLogFile'),

  pobGetRuntimeStatus: () => ipcRenderer.invoke('pob:getRuntimeStatus'),
  pobCheckRuntimeUpdate: () => ipcRenderer.invoke('pob:checkRuntimeUpdate'),
  pobInstallRuntimeUpdate: () => ipcRenderer.invoke('pob:installRuntimeUpdate'),
  pobRollbackRuntime: (version: string) => ipcRenderer.invoke('pob:rollbackRuntime', version),
  pobListBuilds: () => ipcRenderer.invoke('pob:listBuilds'),
  pobGetBuild: (id: string) => ipcRenderer.invoke('pob:getBuild', id),
  pobGetActiveBuild: () => ipcRenderer.invoke('pob:getActiveBuild'),
  pobCreateBuild: (params?: PobCreateBuildRequest) => ipcRenderer.invoke('pob:createBuild', params),
  pobSaveBuild: (
    doc: PobBuildDocument,
    options?: { setActive?: boolean; recalculate?: boolean },
  ) => ipcRenderer.invoke('pob:saveBuild', doc, options),
  pobCloneBuild: (id: string, newName?: string) => ipcRenderer.invoke('pob:cloneBuild', id, newName),
  pobDeleteBuild: (id: string) => ipcRenderer.invoke('pob:deleteBuild', id),
  pobSetActiveBuild: (id: string) => ipcRenderer.invoke('pob:setActiveBuild', id),
  pobImportBuild: (params: PobImportBuildRequest) => ipcRenderer.invoke('pob:importBuild', params),
  pobImportBuildFile: () => ipcRenderer.invoke('pob:importBuildFile'),
  pobExportBuild: (params: PobExportBuildRequest) => ipcRenderer.invoke('pob:exportBuild', params),
  pobExportBuildFile: (buildId: string) => ipcRenderer.invoke('pob:exportBuildFile', buildId),
  pobSaveSnapshot: (buildId: string, label?: string) =>
    ipcRenderer.invoke('pob:saveSnapshot', buildId, label),
  pobListSnapshots: (buildId: string) => ipcRenderer.invoke('pob:listSnapshots', buildId),
  pobRestoreSnapshot: (buildId: string, snapshotId: string) =>
    ipcRenderer.invoke('pob:restoreSnapshot', buildId, snapshotId),
  pobDeleteSnapshot: (snapshotId: string) => ipcRenderer.invoke('pob:deleteSnapshot', snapshotId),
  pobCalculateBuild: (buildId?: string) => ipcRenderer.invoke('pob:calculateBuild', buildId),
  pobEquipItem: (params: PobEquipItemRequest) => ipcRenderer.invoke('pob:equipItem', params),
  pobEquipClipboardItem: (params?: { buildId?: string; slot?: string }) =>
    ipcRenderer.invoke('pob:equipClipboardItem', params),
  pobUpdatePassives: (params: PobUpdatePassivesRequest) =>
    ipcRenderer.invoke('pob:updatePassives', params),
  pobEvaluateItemDelta: (params: { buildId?: string; rawItemText: string; slot?: string }) =>
    ipcRenderer.invoke('pob:evaluateItemDelta', params),
  pobEvaluateNodeDelta: (params: {
    buildId?: string;
    nodeId: number;
    nodeName: string;
    action: 'allocate' | 'refund';
    pathNodeIds: number[];
  }) => ipcRenderer.invoke('pob:evaluateNodeDelta', params),
  pobGetTreeGraph: (treeVersion?: string) => ipcRenderer.invoke('pob:getTreeGraph', treeVersion),
  pobGetArtReport: (treeVersion?: string) => ipcRenderer.invoke('pob:getArtReport', treeVersion),
  pobImportInGameBuildFile: () => ipcRenderer.invoke('pob:importInGameBuildFile'),
  pobExportInGameBuildFile: (params: { buildId: string; specIndex?: number; snapshotId?: string }) =>
    ipcRenderer.invoke('pob:exportInGameBuildFile', params),
  pobSyncToBuildPlanner: (params: PobSyncToBuildPlannerRequest) =>
    ipcRenderer.invoke('pob:syncToBuildPlanner', params),
  pobGetBuildPlannerDir: () => ipcRenderer.invoke('pob:getBuildPlannerDir'),
  pobPickBuildPlannerDir: () => ipcRenderer.invoke('pob:pickBuildPlannerDir'),
  pobOpenBuildPlannerDir: () => ipcRenderer.invoke('pob:openBuildPlannerDir'),
  pobResetTrackedCharacter: () => ipcRenderer.invoke('pob:resetTrackedCharacter'),
  pobGetMigrationProgress: (planKey: string) =>
    ipcRenderer.invoke('pob:getMigrationProgress', planKey),
  pobSaveMigrationProgress: (planKey: string, completedStepIds: string[]) =>
    ipcRenderer.invoke('pob:saveMigrationProgress', planKey, completedStepIds),

  onOverlayStatus: (cb: (status: OverlayStatus) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, status: OverlayStatus) => cb(status);
    ipcRenderer.on('event:overlayStatus', listener);
    return () => ipcRenderer.off('event:overlayStatus', listener);
  },
  onGameLogEvent: (cb: (event: GameLogEvent) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, event: GameLogEvent) => cb(event);
    ipcRenderer.on('event:gameLog', listener);
    return () => ipcRenderer.off('event:gameLog', listener);
  },
  onHotkeyTriggered: (cb: (event: HotkeyTriggeredEvent) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, event: HotkeyTriggeredEvent) => cb(event);
    ipcRenderer.on('event:hotkeyTriggered', listener);
    return () => ipcRenderer.off('event:hotkeyTriggered', listener);
  },
  onLeagueSync: (cb: (payload: LeagueSyncPayload) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, payload: LeagueSyncPayload) => cb(payload);
    ipcRenderer.on('event:leagueSync', listener);
    return () => ipcRenderer.off('event:leagueSync', listener);
  },
  onStashAccountDetected: (cb: (payload: StashAccountDetectedPayload) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, payload: StashAccountDetectedPayload) =>
      cb(payload);
    ipcRenderer.on('event:stashAccountDetected', listener);
    return () => ipcRenderer.off('event:stashAccountDetected', listener);
  },
  onStashSynced: (cb: (snapshot: StashSyncSnapshot) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, snapshot: StashSyncSnapshot) => cb(snapshot);
    ipcRenderer.on('event:stashSynced', listener);
    return () => ipcRenderer.off('event:stashSynced', listener);
  },
  onUpdateStatus: (cb: (state: UpdateState) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, state: UpdateState) => cb(state);
    ipcRenderer.on('event:updateStatus', listener);
    return () => ipcRenderer.off('event:updateStatus', listener);
  },
  onPluginsChanged: (cb: (plugins: PluginRuntimeSnapshot[]) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, plugins: PluginRuntimeSnapshot[]) =>
      cb(plugins);
    ipcRenderer.on('event:pluginsChanged', listener);
    return () => ipcRenderer.off('event:pluginsChanged', listener);
  },
  onPobItemDelta: (cb: (delta: PobItemDeltaResult) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, delta: PobItemDeltaResult) => cb(delta);
    ipcRenderer.on('event:pobItemDelta', listener);
    return () => ipcRenderer.off('event:pobItemDelta', listener);
  },
  onPobRuntimeStatus: (cb: (status: PobRuntimeStatus) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, status: PobRuntimeStatus) => cb(status);
    ipcRenderer.on('event:pobRuntimeStatus', listener);
    return () => ipcRenderer.off('event:pobRuntimeStatus', listener);
  },
  onPobActiveBuildChanged: (cb: (payload: PobActiveBuildChangedPayload) => void) => {
    const listener = (
      _ev: Electron.IpcRendererEvent,
      payload: PobActiveBuildChangedPayload,
    ) => cb(payload);
    ipcRenderer.on('event:pobActiveBuildChanged', listener);
    return () => ipcRenderer.off('event:pobActiveBuildChanged', listener);
  },
};

contextBridge.exposeInMainWorld('poetoolkit', api);
