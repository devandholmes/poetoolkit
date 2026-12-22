import React from 'react';
import { createRoot } from 'react-dom/client';
import * as core from '@poetoolkit/core';
import { App } from '../src/renderer/src/App';
import { useToolkitStore as store } from '../src/renderer/src/store/useToolkitStore';
import '../src/renderer/src/styles/globals.css';
import './style.css';
import { inventory, prices, summary, importBuild, exportBuild } from './services';

const key = 'poetoolkit.browser.v1';
const state = store.getState;
const defaults = core.DEFAULT_APP_SETTINGS;
const plugins = core.createDefaultPluginRegistry().listSnapshots();
const data = { entries: [], revision: 0, session: null, builds: [], snapshots: [], zone: 'Clearfell' };
function save(patch) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...data, ...patch }));
    Object.assign(data, patch);
  } catch {
    throw Error('Demo storage unavailable or full. Export your build before resetting.');
  }
}
try {
  const saved = JSON.parse(localStorage.getItem(key));
  if (saved) Object.assign(data, saved, {
    entries: saved.entries.map(e => core.InstallationSchema.parse(e)),
    builds: saved.builds.map(b => core.PobBuildDocumentSchema.parse(b)),
    settings: core.AppSettingsSchema.parse(saved.settings ?? defaults),
  });
} catch {
  document.getElementById('controls').textContent = 'Demo data could not be read. ';
  const reset = document.createElement('button');
  reset.textContent = 'Reset demo';
  reset.onclick = resetDemo;
  document.getElementById('controls').append(reset);
  throw Error('Invalid demo data');
}
function resetDemo() {
  if (confirm('Clear only the demo builds, settings, sessions and routes in this browser?')) {
    localStorage.removeItem(key);
    location.reload();
  }
}
function selectRoute() {
  return new Promise((resolve, reject) => {
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = '.json';
    picker.oncancel = () => resolve(null);
    picker.onchange = () => {
      const file = picker.files[0];
      if (!file) return resolve(null);
      if (file.size > core.ROUTE_LIMIT) return reject(Error('INVALID_PACKAGE'));
      file.arrayBuffer().then(b => resolve(new Uint8Array(b)), reject);
    };
    picker.click();
  });
}
function stash() {
  const items = core.POE2_SAMPLE_ITEMS.map(({ clipboardText }, i) => ({
    ...core.parsePoE2Item(clipboardText), id: String(i), tabName: 'Demo', searchableText: clipboardText,
  }));
  return { items, tabs: ['Demo'], accountName: 'Demo', source: 'local-snapshot',
    league: state().settings.league, totalReportedByApi: items.length, syncedAtMs: Date.now() };
}
const settings = patch => {
  const next = { ...state().settings, ...patch };
  save({ settings: next });
  return next;
};
function plugin(id, patch) {
  const list = state().plugins.map(p => p.manifest.id === id ? { ...p, ...patch } : p);
  save({ options: Object.fromEntries(list.map(p => [p.manifest.id, { enabled: p.enabled, config: p.config }])) });
  return { ok: true, plugins: list, settings: state().settings };
}
const preset = p => ({ id: crypto.randomUUID(), createdAtMs: Date.now(), ...p });
const presets = () => state().settings.savedRegexPresets;
const find = id => data.builds.find(b => b.id === id);
function activate(doc) {
  const builds = [doc, ...data.builds.filter(b => b.id !== doc.id)];
  save({ builds });
  return { builds, doc, summary: summary(doc) };
}
function overlay(mode) {
  const status = { ...state().overlayStatus, mode, gameAttached: mode !== 'companion' };
  store.setState({ overlayStatus: status });
  return status;
}
const unavailable = () => state().showToast('This action requires the desktop app.', 'warn');
const offline = async () => { throw Error('Offline demo. Use the desktop app for live data.'); };
window.poetoolkit = {
  on: () => () => {},
  getInitialState: async () => state(),
  getDatabaseStats: async () => state().dbStats,
  getInstalledBrowsers: async () => [],
  saveUiDraft: async (name, value) => save({ [name]: value }),
  setOverlayMousePassthrough: async () => {},
  setOverlayMode: async mode => overlay(mode),
  focusGame: async () => overlay('hud-passthrough'),
  openExternalUrl: async () => ({ ok: false, error: 'External links require the desktop app.' }),
  openTradeLoginWindow: unavailable,
  pickClientLogFile: unavailable,
  pickCustomBrowserExecutable: unavailable,
  detectLeague: async () => state().settings.league,
  detectStashAccount: async () => 'Demo',
  clearApiCache: unavailable,
  checkForUpdates: offline,
  refreshEconomy: async () => state().economy,
  copyText: text => navigator.clipboard.writeText(text),
  parseItemText: async text => ({ item: core.parsePoE2Item(text) }),
  captureClipboardItem: async () => ({ item: core.parsePoE2Item(core.POE2_SAMPLE_ITEMS[0].clipboardText) }),
  searchTrade2: async request => prices(request),
  searchBaseItems: async q => core.searchPoE2BaseItems(q),
  searchCodex: async (q, category) => core.searchCodex(q, { category, league: state().settings.league }),
  searchWiki: offline,
  fetchWikiSummary: offline,
  syncPublicStash: async () => stash(),
  importStashSnapshotFile: async () => stash(),
  clearStashSnapshot: async () => {},
  sendRegexToGame: async regex => {
    const matches = stash().items.filter(i => core.testPoE2RegexMatch(regex, i.searchableText).matched);
    store.setState({ preview: matches.map(m => m.name || m.baseType).join(', ') || 'None' });
    return { ok: true };
  },
  updateSettings: async patch => settings(patch),
  updateStashSearchConfig: async patch => settings({ stashSearch: { ...state().settings.stashSearch, ...patch } }),
  resetHotkeys: async () => settings({ hotkeys: defaults.hotkeys }),
  resetPanelLayouts: async () => settings({ panelLayouts: defaults.panelLayouts }),
  updatePanelLayout: async (id, patch) => {
    const layouts = state().settings.panelLayouts;
    return settings({ panelLayouts: { ...layouts, [id]: { ...layouts[id], ...patch } } });
  },
  setPluginEnabled: async (id, enabled) => plugin(id, { enabled }),
  updatePluginConfig: async (id, patch) => plugin(id, {
    config: { ...state().plugins.find(p => p.manifest.id === id).config, ...patch },
  }),
  resetPluginConfig: async id => plugin(id, { config: plugins.find(p => p.manifest.id === id).config }),
  updateRegexPreset: async patch => settings({ savedRegexPresets: presets().map(p =>
    p.id === patch.id ? { ...p, ...patch } : p) }),
  saveRegexPreset: async p => settings({ savedRegexPresets: [preset(p), ...presets().filter(v => v.id !== p.id)] }),
  togglePinRegexPreset: async id => settings({ savedRegexPresets: presets().map(p => p.id === id ? { ...p, pinned: !p.pinned } : p) }),
  deleteRegexPreset: async id => settings({ savedRegexPresets: presets().filter(p => p.id !== id) }),
  loadStarterRegexPresets: async () => settings({ savedRegexPresets: [...presets(),
    ...core.DEFAULT_STARTER_REGEX_PRESETS.filter(p => !presets().some(v => v.name === p.name)).map(preset)] }),
  addons: inventory(data, save, selectRoute),
  addonCards: async () => core.routeCards(data.entries, data.zone),
  addonSession: async type => {
    if (type !== 'read') save({ session: core.applySession(data.session, { type, zone: data.zone }, Date.now()) });
    return data.session;
  },
  pobCreateBuild: async params => activate(core.createBlankPobBuild({ ...params, id: crypto.randomUUID() })),
  pobSaveBuild: async doc => activate(doc),
  pobSetActiveBuild: async id => activate(find(id)),
  pobCloneBuild: async (id, name) => activate({ ...find(id), id: crypto.randomUUID(), name: name || find(id).name + ' copy' }),
  pobDeleteBuild: async id => {
    const builds = data.builds.filter(b => b.id !== id);
    save({ builds, snapshots: data.snapshots.filter(s => s.buildId !== id) });
    return { builds, activeBuild: builds[0] ?? null, activeSummary: summary(builds[0]) };
  },
  pobCalculateBuild: async buildId => ({ buildId, summary: summary(find(buildId)) }),
  pobImportBuild: async params => activate(await importBuild(params)),
  pobExportBuild: async ({ buildId, format }) => ({ payload: await exportBuild(find(buildId), format) }),
  pobSaveSnapshot: async (buildId, label = 'Demo snapshot') => {
    const doc = find(buildId);
    const snapshot = { id: crypto.randomUUID(), buildId, doc, label, level: doc.level, summary: summary(doc) };
    save({ snapshots: [snapshot, ...data.snapshots] });
    return snapshot;
  },
  pobRestoreSnapshot: async (id, snapshotId) => {
    const snapshot = data.snapshots.find(s => s.buildId === id && s.id === snapshotId);
    if (!snapshot) throw Error('Unknown snapshot');
    const result = activate(snapshot.doc);
    store.setState({ pobActiveBuild: result.doc, pobActiveSummary: result.summary, pobBuilds: result.builds });
    return result;
  },
  pobDeleteSnapshot: async id => save({ snapshots: data.snapshots.filter(s => s.id !== id) }),
  pobGetMigrationProgress: async id => data.plans?.[id] ?? [],
  pobSaveMigrationProgress: async (id, steps) => {
    save({ plans: { ...data.plans, [id]: steps } });
    return steps;
  },
  pobGetBuildPlannerDir: offline,
  pobEvaluateItemDelta: offline,
  pobEvaluateNodeDelta: offline,
  pobGetBuild: async id => ({ doc: find(id), summary: summary(find(id)) }),
  pobEquipItem: offline,
  pobUpdatePassives: offline,
  pobResetTrackedCharacter: offline,
  pobGetActiveBuild: async () => data.builds.length ? { doc: data.builds[0], summary: summary(data.builds[0]) } : null,
  pobListSnapshots: async id => data.snapshots.filter(s => s.buildId === id),
  pobGetTreeGraph: offline,
  pobGetArtReport: offline,
  pobCheckRuntimeUpdate: offline,
};

store.setState({
  initialized: true, initialize: async () => {}, appVersion: 'demo',
  plugins: plugins.map(p => ({ ...p, enabled: true, ...data.options?.[p.manifest.id] })),
  regexDraft: { ...state().regexDraft, ...data.regexDraft },
  wikiSearchDraft: { ...state().wikiSearchDraft, ...data.wikiSearchDraft },
  currentZone: data.zone, settings: data.settings ?? defaults, availableLeagues: ['Standard', 'Hardcore'],
  stashSnapshot: stash(), parsedItemResult: { item: core.parsePoE2Item(core.POE2_SAMPLE_ITEMS[0].clipboardText) },
  pobBuilds: data.builds, pobActiveBuild: data.builds[0] ?? null, pobActiveSummary: summary(data.builds[0]),
});
overlay('companion');

function Controls() {
  const zone = store(s => s.currentZone);
  const mode = store(s => s.overlayStatus.mode);
  const preview = store(s => s.preview);
  return <>
    <strong>Offline demo · simulated prices, PoB stats and game actions</strong>
    <select aria-label="Display" value={mode} onChange={e => overlay(e.target.value)}>
      <option value="companion">Companion</option><option value="interactive">Move panels</option>
      <option value="hud-passthrough">HUD</option>
    </select>
    <select aria-label="Zone" value={zone} onChange={e => {
      const zone = e.target.value;
      save({ zone, session: core.applySession(data.session, { type: 'zone.entered', zone }, Date.now()) });
      store.setState({ currentZone: zone });
    }}>
      {['Clearfell', 'Clearfell Encampment', 'The Riverbank', 'The Grelwood', 'The Dreadnought Vanguard'].map(z =>
        <option key={z}>{z}</option>)}
    </select>
    <button onClick={resetDemo}>Reset demo</button>
    {preview && <button onClick={() => store.setState({ preview: null })}>Sample matches · {preview} ×</button>}
  </>;
}
window.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.repeat || e.target.closest('input,textarea,select,[contenteditable]')) return;
  const combo = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.key].filter(Boolean).join('+');
  const action = Object.entries(state().settings.hotkeys).find(([, v]) => v.toLowerCase() === combo.toLowerCase())?.[0];
  const tab = action === 'openSettings' ? 'settings' : state().plugins.find(p => p.enabled && p.manifest.hotkeyAction === action && action)?.manifest.id;
  if (action === 'toggleOverlayMode') overlay(state().overlayStatus.mode === 'interactive' ? 'hud-passthrough' : 'interactive');
  else if (tab) state().setActiveTab(tab);
  else return;
  e.preventDefault();
});
createRoot(document.getElementById('controls')).render(<Controls />);
createRoot(document.getElementById('root')).render(<App />);
