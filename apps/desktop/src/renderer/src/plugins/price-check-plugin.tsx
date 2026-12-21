import { useState } from 'react';
import {
  Coins,
  LogIn,
  RefreshCw,
  RotateCcw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { PriceCheckPluginConfig } from '@poetoolkit/core';
import { PriceCheckPanel } from '../components/PriceCheckPanel.js';
import { useToolkitStore } from '../store/useToolkitStore.js';
import { defineRendererPlugin, type RendererPluginSettingsProps } from './types.js';

function PriceCheckSettingsTab({
  snapshot,
  onUpdateConfig,
  onResetConfig,
}: RendererPluginSettingsProps<PriceCheckPluginConfig>) {
  const {
    settings,
    availableLeagues,
    leagueDetection,
    economy,
    updateSettings,
    detectLeagueNow,
    refreshEconomy,
  } = useToolkitStore();

  const [detectingLeague, setDetectingLeague] = useState(false);
  const cfg = snapshot.config;

  const handleDetectLeague = async () => {
    setDetectingLeague(true);
    try {
      await detectLeagueNow();
    } finally {
      setDetectingLeague(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 rounded-2xl border border-amber-500/25 bg-obsidian-900/92 p-3.5">
        <div>
          <div className="flex items-center gap-2">
            <Coins className="h-4 w-4 text-amber-400" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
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

      {/* League & Live Trade2 Connection */}
      <div className="rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
            Path of Exile 2 League &amp; Market Feed
          </h4>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-300">
            <input
              type="checkbox"
              checked={settings.autoDetectLeague}
              onChange={(e) => void updateSettings({ autoDetectLeague: e.target.checked })}
              className="accent-amber-500"
            />
            Auto-Detect on Launch
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Price check league"
            value={settings.league}
            onChange={(e) =>
              void updateSettings({ league: e.target.value, autoDetectLeague: false })
            }
            className="flex-1 rounded-xl border border-zinc-800 bg-obsidian-950 px-3 py-2 text-xs font-medium text-zinc-100 focus:border-amber-500/50 focus:outline-none"
          >
            {availableLeagues.map((lg) => (
              <option key={lg} value={lg}>
                {lg}
              </option>
            ))}
            {!availableLeagues.includes(settings.league) && (
              <option value={settings.league}>{settings.league}</option>
            )}
          </select>

          <button
            onClick={() => void handleDetectLeague()}
            disabled={detectingLeague}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-60"
          >
            <Sparkles className={`h-3.5 w-3.5 ${detectingLeague ? 'animate-spin' : ''}`} />
            Auto-Detect
          </button>

          <button
            onClick={() => void refreshEconomy()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-obsidian-850 px-3 py-2 text-xs text-zinc-200 hover:border-zinc-500"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync poe.ninja ({economy.entriesCount})
          </button>
        </div>

        {leagueDetection.detail && (
          <div className="text-[11px] text-zinc-400">
            Status: <span className="text-emerald-300">{leagueDetection.detail}</span>
          </div>
        )}

        <div className="flex items-center justify-between rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2">
          <div>
            <div className="text-xs font-semibold text-zinc-200">GGG Trade2 Session Sign-In</div>
            <div className="text-[10px] text-zinc-400">
              Sign in via the visible GGG window if Cloudflare or Trade2 requests verification.
            </div>
          </div>
          <button
            onClick={() => void window.poetoolkit.openTradeLoginWindow()}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
          >
            <LogIn className="h-3.5 w-3.5" />
            Sign In
          </button>
        </div>
      </div>

      {/* Isolated Plugin Behavior Options */}
      <div className="rounded-2xl border border-zinc-800/90 bg-obsidian-900/92 p-3.5 space-y-2">
        <div className="flex items-center gap-1.5">
          <TrendingUp className="h-3.5 w-3.5 text-amber-400" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
            Price Check &amp; Affix Valuation Behavior
          </h4>
        </div>

        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
            <div>
              <div className="font-medium">Auto-run Live Trade2 Search on Capture</div>
              <div className="text-[10px] text-zinc-500">
                Immediately query Trade2 when pressing {settings.hotkeys.priceCheck}
              </div>
            </div>
            <input
              type="checkbox"
              checked={cfg.autoSearchOnCapture}
              onChange={(e) => void onUpdateConfig({ autoSearchOnCapture: e.target.checked })}
              className="h-4 w-4 shrink-0 accent-amber-500"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
            <div>
              <div className="font-medium">Online / Buyout Only by Default</div>
              <div className="text-[10px] text-zinc-500">
                Filter Trade2 searches to active online sellers
              </div>
            </div>
            <input
              type="checkbox"
              checked={cfg.defaultOnlineOnly}
              onChange={(e) => void onUpdateConfig({ defaultOnlineOnly: e.target.checked })}
              className="h-4 w-4 shrink-0 accent-amber-500"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
            <div>
              <div className="font-medium">Include Item Level Filter by Default</div>
              <div className="text-[10px] text-zinc-500">
                Automatically pre-check minimum iLvl on captured items
              </div>
            </div>
            <input
              type="checkbox"
              checked={cfg.includeItemLevelByDefault}
              onChange={(e) => void onUpdateConfig({ includeItemLevelByDefault: e.target.checked })}
              className="h-4 w-4 shrink-0 accent-amber-500"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
            <div>
              <div className="font-medium">Show Prefix / Suffix Tier Badges</div>
              <div className="text-[10px] text-zinc-500">
                Display compact P1–P10 and S1–S10 affix tier chips on listings
              </div>
            </div>
            <input
              type="checkbox"
              checked={cfg.showAffixTierBadges}
              onChange={(e) => void onUpdateConfig({ showAffixTierBadges: e.target.checked })}
              className="h-4 w-4 shrink-0 accent-amber-500"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200 md:col-span-2">
            <div>
              <div className="font-medium">Show Estimated Sell Value Banner</div>
              <div className="text-[10px] text-zinc-500">
                Combine poe.ninja rates, affix tier grading, and outlier-trimmed Trade2 listings
              </div>
            </div>
            <input
              type="checkbox"
              checked={cfg.showSellPriceEstimate}
              onChange={(e) => void onUpdateConfig({ showSellPriceEstimate: e.target.checked })}
              className="h-4 w-4 shrink-0 accent-amber-500"
            />
          </label>
        </div>
      </div>
    </div>
  );
}

export const priceCheckRendererPlugin = defineRendererPlugin<PriceCheckPluginConfig>({
  id: 'price-check',
  panelId: 'price-check',
  tabLabel: 'Price Check',
  overlayTitle: 'Price Check & Market',
  hotkeyLabel: 'Price Check Hovered Item',
  layoutLabel: 'Price Check Popover',
  icon: Coins,
  PanelComponent: PriceCheckPanel,
  SettingsTabComponent: PriceCheckSettingsTab,
});
