import {
  BookOpen,
  Compass,
  FolderOpen,
  Globe,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type { CodexCategory, WikiLookupPluginConfig } from '@poetoolkit/core';
import { ItemLookupPanel } from '../components/ItemLookupPanel.js';
import { useToolkitStore } from '../store/useToolkitStore.js';
import { defineRendererPlugin, type RendererPluginSettingsProps } from './types.js';

const CATEGORY_OPTIONS: Array<CodexCategory | 'All'> = [
  'All',
  'Quest & Bonus',
  'Boss',
  'Guide & Mechanic',
  'Currency',
  'Unique',
  'Omen',
  'Rune',
  'Soul Core',
  'Base Type',
];

function WikiLookupSettingsTab({
  snapshot,
  onUpdateConfig,
  onResetConfig,
}: RendererPluginSettingsProps<WikiLookupPluginConfig>) {
  const {
    settings,
    installedBrowsers,
    updateSettings,
    rescanBrowsers,
    showToast,
  } = useToolkitStore();

  const cfg = snapshot.config;

  const handlePickCustomBrowser = async () => {
    const picked = await window.poetoolkit.pickCustomBrowserExecutable();
    if (picked) {
      await updateSettings({ preferredBrowserId: 'custom', customBrowserPath: picked });
      showToast(`Selected custom browser: ${picked}`, 'success');
    }
  };

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 rounded-2xl border border-sky-500/25 bg-obsidian-900/92 p-3.5">
        <div>
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-sky-400" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-sky-300">
              {snapshot.manifest.name}
            </h3>
            <span className="rounded bg-obsidian-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 ring-1 ring-zinc-800">
              v{snapshot.manifest.version}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-zinc-400">{snapshot.manifest.description}</p>
        </div>
        <button
          onClick={() => void onResetConfig()}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-700 bg-obsidian-950 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-amber-500/50 hover:text-amber-200"
        >
          <RotateCcw className="h-3 w-3" />
          Reset Plugin Defaults
        </button>
      </div>

      {/* Live Wiki & Guide Preferences */}
      <div className="rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5 space-y-2.5">
        <div className="flex items-center gap-1.5">
          <Compass className="h-3.5 w-3.5 text-sky-400" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
            Search &amp; Reading Preferences
          </h4>
        </div>

        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
            <div>
              <div className="font-medium">Live poe2wiki.net Search</div>
              <div className="text-[10px] text-zinc-500">
                Query official MediaWiki API as you type (cached in SQLite)
              </div>
            </div>
            <input
              type="checkbox"
              checked={cfg.enableLiveWikiSearch}
              onChange={(e) => void onUpdateConfig({ enableLiveWikiSearch: e.target.checked })}
              className="h-4 w-4 shrink-0 accent-sky-500"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
            <div>
              <div className="font-medium">Inline Quick Read Extracts</div>
              <div className="text-[10px] text-zinc-500">
                Show concise PoE2 Wiki article intros directly inside the overlay
              </div>
            </div>
            <input
              type="checkbox"
              checked={cfg.showInlineQuickRead}
              onChange={(e) => void onUpdateConfig({ showInlineQuickRead: e.target.checked })}
              className="h-4 w-4 shrink-0 accent-sky-500"
            />
          </label>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
            <div>
              <div className="font-medium">Default Codex Category</div>
              <div className="text-[10px] text-zinc-500">Initial filter when starting fresh</div>
            </div>
            <select
              aria-label="Default search category"
              value={cfg.defaultCategory}
              onChange={(e) =>
                void onUpdateConfig({
                  defaultCategory: e.target.value as WikiLookupPluginConfig['defaultCategory'],
                })
              }
              className="rounded-lg border border-zinc-700 bg-obsidian-900 px-2 py-1 text-[11px] text-zinc-200 focus:border-sky-500/50 focus:outline-none"
            >
              {CATEGORY_OPTIONS.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
            <div>
              <div className="font-medium">Primary External Guide Hub</div>
              <div className="text-[10px] text-zinc-500">Opened when pressing Enter in search</div>
            </div>
            <select
              aria-label="Preferred guide site"
              value={cfg.preferredGuideHub}
              onChange={(e) =>
                void onUpdateConfig({
                  preferredGuideHub: e.target.value as WikiLookupPluginConfig['preferredGuideHub'],
                })
              }
              className="rounded-lg border border-zinc-700 bg-obsidian-900 px-2 py-1 text-[11px] text-zinc-200 focus:border-sky-500/50 focus:outline-none"
            >
              <option value="poe2wiki">PoE2 Wiki (poe2wiki.net)</option>
              <option value="poe2db">PoE2DB (poe2db.tw)</option>
              <option value="maxroll">Maxroll Guides</option>
              <option value="mobalytics">Mobalytics</option>
            </select>
          </div>
        </div>
      </div>

      {/* Preferred Browser Picker */}
      <div className="rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Globe className="h-4 w-4 text-sky-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
              Preferred Browser for Wiki, PoE2DB &amp; Trade2 Links
            </h4>
          </div>
          <button
            onClick={() => void rescanBrowsers()}
            className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-amber-300"
          >
            <RefreshCw className="h-3 w-3" />
            Rescan PC
          </button>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Preferred browser"
            value={settings.preferredBrowserId}
            onChange={(e) => void updateSettings({ preferredBrowserId: e.target.value })}
            className="flex-1 rounded-xl border border-zinc-800 bg-obsidian-950 px-3 py-2 text-xs text-zinc-100 focus:border-amber-500/50 focus:outline-none"
          >
            {installedBrowsers.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
                {b.executablePath ? '' : ' (OS Default)'}
              </option>
            ))}
            {settings.customBrowserPath && (
              <option value="custom">Custom: {settings.customBrowserPath}</option>
            )}
          </select>
          <button
            onClick={() => void handlePickCustomBrowser()}
            className="inline-flex items-center gap-1 rounded-xl border border-zinc-700 bg-obsidian-850 px-3 py-2 text-xs text-zinc-200 hover:border-zinc-500"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Browse .exe
          </button>
        </div>
        <p className="text-[10px] text-zinc-400">
          Launch external PoE 2 links in Chrome, Firefox, Edge, Brave, or any installed browser independently of your OS default.
        </p>
      </div>
    </div>
  );
}

export const wikiLookupRendererPlugin = defineRendererPlugin<WikiLookupPluginConfig>({
  id: 'item-lookup',
  panelId: 'item-lookup',
  tabLabel: 'Wiki & Guides',
  overlayTitle: 'PoE 2 Wiki, Bosses & Guides',
  hotkeyLabel: 'PoE 2 Wiki, Boss & Quest Search',
  layoutLabel: 'Wiki, Boss & Guide Search',
  icon: BookOpen,
  PanelComponent: ItemLookupPanel,
  SettingsTabComponent: WikiLookupSettingsTab,
});
