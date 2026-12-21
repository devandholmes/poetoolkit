import { useState } from 'react';
import {
  Crosshair,
  FolderSync,
  Regex,
  RotateCcw,
  Sparkles,
  Store,
} from 'lucide-react';
import type { RegexSearchPluginConfig } from '@poetoolkit/core';
import { RegexBuilderPanel } from '../components/RegexBuilderPanel.js';
import { TownVendorPresetBar } from '../components/TownVendorPresetBar.js';
import { StashRailCalibrator, StashRailIndicators } from '../components/StashRailOverlay.js';
import { useToolkitStore } from '../store/useToolkitStore.js';
import { defineRendererPlugin, type RendererPluginSettingsProps } from './types.js';

function RegexSearchSettingsTab({
  snapshot,
  onUpdateConfig,
  onResetConfig,
}: RendererPluginSettingsProps<RegexSearchPluginConfig>) {
  const {
    settings,
    stashSnapshot,
    stashSyncing,
    stashDetectingAccount,
    updateStashSearchConfig,
    detectStashAccount,
    syncPublicStash,
    setStashCalibrating,
    setActiveTab,
    loadStarterRegexPresets,
  } = useToolkitStore();

  const [accountDraft, setAccountDraft] = useState(settings.stashSearch.accountName);
  const cfg = snapshot.config;

  const handleSaveAccount = async () => {
    const trimmed = accountDraft.trim();
    if (trimmed !== settings.stashSearch.accountName) {
      await updateStashSearchConfig({ accountName: trimmed });
    }
  };

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 rounded-2xl border border-emerald-500/25 bg-obsidian-900/92 p-3.5">
        <div>
          <div className="flex items-center gap-2">
            <Regex className="h-4 w-4 text-emerald-400" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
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

      {/* Vendor & Town Automation */}
      <div className="rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Store className="h-3.5 w-3.5 text-emerald-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
              NPC Vendor &amp; Stash Automation
            </h4>
          </div>
          <div className="flex items-center gap-1.5 text-[11px]">
            <span className="text-zinc-400">Default Target:</span>
            <select
              aria-label="Default search target"
              value={cfg.defaultTarget}
              onChange={(e) =>
                void onUpdateConfig({ defaultTarget: e.target.value as 'vendor' | 'stash' })
              }
              className="rounded-lg border border-zinc-700 bg-obsidian-950 px-2 py-1 text-[11px] text-zinc-200 focus:border-amber-500/50 focus:outline-none"
            >
              <option value="vendor">NPC Vendor</option>
              <option value="stash">Player Stash</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
            <div>
              <div className="font-medium">Auto-Show Town / Vendor Preset Bar</div>
              <div className="text-[10px] text-zinc-500">
                Display hover-clickable quick preset pills in Towns &amp; Hideouts
              </div>
            </div>
            <input
              type="checkbox"
              checked={cfg.autoShowTownPresetBar}
              onChange={(e) => void onUpdateConfig({ autoShowTownPresetBar: e.target.checked })}
              className="h-4 w-4 shrink-0 accent-emerald-500"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
            <div>
              <div className="font-medium">Auto-Open on Vendor NPC Dialogue</div>
              <div className="text-[10px] text-zinc-500">
                Open Regex Search when Client.txt detects a vendor greeting
              </div>
            </div>
            <input
              type="checkbox"
              checked={cfg.autoOpenOnVendorDialogue}
              onChange={(e) => void onUpdateConfig({ autoOpenOnVendorDialogue: e.target.checked })}
              className="h-4 w-4 shrink-0 accent-emerald-500"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
            <div>
              <div className="font-medium">Show Stash Rail Overlay Arrows</div>
              <div className="text-[10px] text-zinc-500">
                Highlight matching public tabs on the right-side Stash menu
              </div>
            </div>
            <input
              type="checkbox"
              checked={cfg.showStashOverlayArrows}
              onChange={(e) => void onUpdateConfig({ showStashOverlayArrows: e.target.checked })}
              className="h-4 w-4 shrink-0 accent-amber-500"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
            <div>
              <div className="font-medium">Auto-Clear Arrows on Zone Leave</div>
              <div className="text-[10px] text-zinc-500">
                Clear active Stash Rail highlights when entering a combat area
              </div>
            </div>
            <input
              type="checkbox"
              checked={cfg.autoClearStashOnZoneLeave}
              onChange={(e) => void onUpdateConfig({ autoClearStashOnZoneLeave: e.target.checked })}
              className="h-4 w-4 shrink-0 accent-amber-500"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200 md:col-span-2">
            <div>
              <div className="font-medium">Auto-Sync Public Stash on Startup (10m SQLite TTL)</div>
              <div className="text-[10px] text-zinc-500">
                Refresh public stash index in the background when cached SQLite data expires
              </div>
            </div>
            <input
              type="checkbox"
              checked={cfg.autoSyncPublicStashOnStartup}
              onChange={(e) =>
                void onUpdateConfig({ autoSyncPublicStashOnStartup: e.target.checked })
              }
              className="h-4 w-4 shrink-0 accent-amber-500"
            />
          </label>
        </div>
      </div>

      {/* Public Stash Account & Calibration */}
      <div className="rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <FolderSync className="h-3.5 w-3.5 text-amber-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
              Public Stash Indexing &amp; Saved Presets
            </h4>
          </div>
          <span className="font-mono text-[10px] text-zinc-400">
            {stashSnapshot
              ? `${stashSnapshot.items.length} items · ${stashSnapshot.tabs.length} tabs`
              : 'Not synced yet'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="Public stash account"
            value={accountDraft}
            onChange={(e) => setAccountDraft(e.target.value)}
            onBlur={() => void handleSaveAccount()}
            placeholder="AccountName#1234 (optional — or click Auto-Detect)"
            className="min-w-[200px] flex-1 rounded-xl border border-zinc-800 bg-obsidian-950 px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-amber-500/50 focus:outline-none"
          />
          <button
            disabled={stashDetectingAccount}
            onClick={() => void detectStashAccount(true)}
            className="inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Auto-Detect
          </button>
          <button
            disabled={stashSyncing}
            onClick={() => void syncPublicStash(accountDraft.trim() || undefined, true)}
            className="inline-flex items-center gap-1 rounded-xl border border-zinc-700 bg-obsidian-850 px-3 py-1.5 text-xs text-zinc-200 hover:border-zinc-500 disabled:opacity-50"
          >
            <FolderSync className="h-3.5 w-3.5" />
            {stashSyncing ? 'Syncing...' : 'Sync Now'}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-[11px] text-zinc-400">
            Saved Presets:{' '}
            <strong className="text-zinc-200">{settings.savedRegexPresets.length}</strong>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void loadStarterRegexPresets()}
              className="rounded-lg border border-zinc-700 bg-obsidian-950 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-amber-500/40 hover:text-amber-200"
            >
              Restore Starter Presets
            </button>
            <button
              onClick={() => {
                setActiveTab('regex-builder');
                setStashCalibrating(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
            >
              <Crosshair className="h-3 w-3" />
              Calibrate Stash Rail
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export const regexSearchRendererPlugin = defineRendererPlugin<RegexSearchPluginConfig>({
  id: 'regex-builder',
  panelId: 'regex-builder',
  tabLabel: 'Regex',
  overlayTitle: 'Stash & Vendor Regex Search',
  hotkeyLabel: 'Open Stash & Vendor Regex',
  layoutLabel: 'Stash & Vendor Regex Builder',
  icon: Regex,
  PanelComponent: RegexBuilderPanel,
  SettingsTabComponent: RegexSearchSettingsTab,
  HudWidgetComponent: TownVendorPresetBar,
  OverlayBackdropWidgetComponent: StashRailIndicators,
  CalibrationOverlayComponent: StashRailCalibrator,
});
