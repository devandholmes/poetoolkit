import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  ExternalLink,
  Loader2,
  LogIn,
  RefreshCw,
  Search,
  Sparkles,
  TrendingUp,
  Wand2,
} from 'lucide-react';
import {
  DEFAULT_PRICE_CHECK_PLUGIN_CONFIG,
  POB_PLUGIN,
  POE2_SAMPLE_ITEMS,
  selectPluginConfig,
  type PobItemDeltaResult,
  type PriceCheckPluginConfig,
  type SelectedModFilter,
  type SellPriceEstimate,
  type TradeListingItem,
} from '@poetoolkit/core';
import type { TradeSearchWithEstimateResult } from '../../../main/ipc-contract.js';
import { useToolkitStore } from '../store/useToolkitStore.js';
import { cn, formatRelativeTime, getRarityStyles } from '../lib/utils.js';
import { deltaToneClass, formatSignedDelta, formatSignedPct } from './pob/pob-format.js';

interface PriceCheckPanelProps {
  /** Compact floating popover mode used directly over Path of Exile 2 */
  compactOverlay?: boolean;
}

function ExpandableListingRow({
  listing,
  compact,
  showAffixTierBadges = true,
  onCopyWhisper,
}: {
  listing: TradeListingItem;
  compact?: boolean;
  showAffixTierBadges?: boolean;
  onCopyWhisper: (whisper: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const hasDetails =
    listing.prefixes.length > 0 ||
    listing.suffixes.length > 0 ||
    listing.implicits.length > 0 ||
    listing.otherMods.length > 0 ||
    listing.properties.length > 0;

  return (
    <div className="rounded-lg border border-zinc-800/80 bg-obsidian-950/70 transition hover:border-zinc-700">
      <div
        onClick={() => hasDetails && setExpanded((v) => !v)}
        className={cn(
          'flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs',
          hasDetails && 'cursor-pointer',
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {hasDetails ? (
            expanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            )
          ) : null}

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-bold text-amber-300">
                {listing.priceAmount} {listing.priceCurrency}
              </span>
              {listing.itemLevel !== undefined && (
                <span className="text-[10px] text-zinc-400">i{listing.itemLevel}</span>
              )}
              {listing.corrupted && (
                <span className="rounded bg-red-500/20 px-1 text-[9px] font-semibold text-red-300">
                  Corrupt
                </span>
              )}
              {/* Compact Prefix/Suffix tier summary chips */}
              {showAffixTierBadges &&
                listing.prefixes.slice(0, 3).map((p, idx) => (
                  <span
                    key={`p_${idx}`}
                    className="rounded bg-amber-500/15 px-1 text-[9px] font-semibold text-amber-300"
                    title={`${p.affixName ?? 'Prefix'}: ${p.text}`}
                  >
                    {p.tier ?? 'P'}
                  </span>
                ))}
              {showAffixTierBadges &&
                listing.suffixes.slice(0, 3).map((s, idx) => (
                  <span
                    key={`s_${idx}`}
                    className="rounded bg-purple-500/15 px-1 text-[9px] font-semibold text-purple-300"
                    title={`${s.affixName ?? 'Suffix'}: ${s.text}`}
                  >
                    {s.tier ?? 'S'}
                  </span>
                ))}
            </div>
            <div className="truncate text-[10px] text-zinc-400">
              {listing.characterName} · {formatRelativeTime(listing.indexedIso)}
              {!compact && listing.itemName !== listing.baseType ? ` · ${listing.itemName}` : ''}
            </div>
          </div>
        </div>

        {listing.whisper && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onCopyWhisper(listing.whisper!);
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded border border-zinc-700 bg-obsidian-900 px-2 py-0.5 text-[10px] text-zinc-200 hover:border-amber-500/50 hover:text-amber-200"
          >
            <Copy className="h-2.5 w-2.5" />
            Whisper
          </button>
        )}
      </div>

      {/* Expanded Detailed Prefix / Suffix / Property Breakdown */}
      {expanded && hasDetails && (
        <div className="space-y-1.5 border-t border-zinc-800/80 bg-obsidian-900/70 px-3 py-2 text-[11px]">
          {listing.properties.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pb-1">
              {listing.properties.map((prop, i) => (
                <span
                  key={i}
                  className="rounded bg-obsidian-950 px-1.5 py-0.5 text-[10px] text-zinc-300 ring-1 ring-zinc-800"
                >
                  <span className="text-zinc-500">{prop.name}:</span> {prop.value}
                </span>
              ))}
            </div>
          )}

          {listing.implicits.length > 0 && (
            <div className="space-y-0.5 border-b border-zinc-800/60 pb-1">
              {listing.implicits.map((m, i) => (
                <div key={`imp_${i}`} className="text-sky-300">
                  <span className="mr-1.5 rounded bg-sky-500/15 px-1 text-[9px] font-bold">IMP</span>
                  {m.text}
                </div>
              ))}
            </div>
          )}

          {listing.prefixes.length > 0 && (
            <div className="space-y-0.5">
              <div className="text-[9px] font-bold uppercase tracking-wider text-amber-400/80">
                Prefixes ({listing.prefixes.length})
              </div>
              {listing.prefixes.map((m, i) => (
                <div key={`pre_${i}`} className="flex items-baseline justify-between gap-2 text-zinc-200">
                  <span className="min-w-0">
                    <span className="mr-1.5 rounded bg-amber-500/20 px-1 font-mono text-[9px] font-bold text-amber-300">
                      {m.tier ?? 'P'}
                    </span>
                    {m.text}
                  </span>
                  {m.rangeText && (
                    <span className="shrink-0 font-mono text-[9px] text-zinc-500">[{m.rangeText}]</span>
                  )}
                </div>
              ))}
            </div>
          )}

          {listing.suffixes.length > 0 && (
            <div className="space-y-0.5">
              <div className="text-[9px] font-bold uppercase tracking-wider text-purple-400/80">
                Suffixes ({listing.suffixes.length})
              </div>
              {listing.suffixes.map((m, i) => (
                <div key={`suf_${i}`} className="flex items-baseline justify-between gap-2 text-zinc-200">
                  <span className="min-w-0">
                    <span className="mr-1.5 rounded bg-purple-500/20 px-1 font-mono text-[9px] font-bold text-purple-300">
                      {m.tier ?? 'S'}
                    </span>
                    {m.text}
                  </span>
                  {m.rangeText && (
                    <span className="shrink-0 font-mono text-[9px] text-zinc-500">[{m.rangeText}]</span>
                  )}
                </div>
              ))}
            </div>
          )}

          {listing.otherMods.length > 0 && (
            <div className="space-y-0.5 border-t border-zinc-800/60 pt-1">
              {listing.otherMods.map((m, i) => (
                <div key={`oth_${i}`} className="text-zinc-300">
                  <span className="mr-1.5 rounded bg-zinc-800 px-1 text-[9px] uppercase text-zinc-400">
                    {m.origin}
                  </span>
                  {m.text}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SellEstimateCard({
  estimate,
  onSelectRecommended,
}: {
  estimate: SellPriceEstimate;
  onSelectRecommended?: () => void;
}) {
  const { affixSummary } = estimate;
  const confStyle =
    estimate.confidence === 'high'
      ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/35'
      : estimate.confidence === 'medium'
        ? 'bg-amber-500/15 text-amber-300 ring-amber-500/35'
        : 'bg-zinc-800 text-zinc-300 ring-zinc-700';

  return (
    <div className="rounded-xl border border-amber-500/25 bg-gradient-to-br from-amber-500/8 to-obsidian-950/90 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <TrendingUp className="h-3.5 w-3.5 text-amber-400" />
          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-300">
            Estimated Sell Value
          </span>
        </div>
        <div className="flex items-center gap-1">
          <span className={cn('rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ring-1', confStyle)}>
            {estimate.confidence} conf
          </span>
          <span className="rounded bg-obsidian-900 px-1.5 py-0.5 font-mono text-[9px] font-bold text-amber-300 ring-1 ring-zinc-700">
            Grade {affixSummary.qualityGrade}
          </span>
        </div>
      </div>

      <div className="mt-1 flex items-baseline justify-between gap-2">
        <div className="text-base font-extrabold text-amber-300">
          {estimate.recommendedLabel}
        </div>
        {estimate.rangeLabel && (
          <div className="text-[11px] font-medium text-zinc-300">
            Range: <span className="text-zinc-100">{estimate.rangeLabel}</span>
          </div>
        )}
      </div>

      <p className="mt-0.5 text-[10px] leading-snug text-zinc-400">{estimate.reasoning}</p>

      {/* Affix Slot & Synergy Badges */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {(affixSummary.prefixCount > 0 || affixSummary.suffixCount > 0) && (
            <span className="rounded bg-obsidian-950 px-1.5 py-0.5 font-mono text-[9px] text-zinc-300 ring-1 ring-zinc-800">
              {affixSummary.prefixCount}P / {affixSummary.suffixCount}S
              {affixSummary.openPrefixes > 0 ? ` · +${affixSummary.openPrefixes} Open P` : ''}
              {affixSummary.openSuffixes > 0 ? ` · +${affixSummary.openSuffixes} Open S` : ''}
            </span>
          )}
          {affixSummary.highlights.slice(0, 3).map((hl) => (
            <span
              key={hl}
              className="rounded bg-emerald-500/12 px-1.5 py-0.5 text-[9px] font-medium text-emerald-300"
            >
              {hl}
            </span>
          ))}
        </div>

        {onSelectRecommended && affixSummary.recommendedModIds.length > 0 && (
          <button
            onClick={onSelectRecommended}
            className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/22"
            title="Auto-select top high-impact prefixes/suffixes for fast comparable pricing"
          >
            <Wand2 className="h-2.5 w-2.5" />
            Top {affixSummary.recommendedModIds.length} Mods
          </button>
        )}
      </div>
    </div>
  );
}

export function PriceCheckPanel({ compactOverlay = false }: PriceCheckPanelProps) {
  const {
    parsedItemResult,
    settings,
    plugins,
    economy,
    pobActiveBuild,
    isPluginEnabled,
    setActiveTab,
    pobEquipItem,
    parseItemText,
    captureClipboardItem,
    refreshEconomy,
    showToast,
  } = useToolkitStore();

  const pobEnabled = isPluginEnabled('pob');
  const pobShowInPriceCheck =
    pobEnabled && selectPluginConfig(plugins, POB_PLUGIN).showDeltaInPriceCheck;
  const [inlinePobDelta, setInlinePobDelta] = useState<PobItemDeltaResult | null>(null);
  const [inlinePobLoading, setInlinePobLoading] = useState(false);

  const pluginCfg: PriceCheckPluginConfig = useMemo(() => {
    const snap = plugins.find((p) => p.manifest.id === 'price-check');
    return (snap?.config as PriceCheckPluginConfig | undefined) ?? DEFAULT_PRICE_CHECK_PLUGIN_CONFIG;
  }, [plugins]);

  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteDraft, setPasteDraft] = useState('');
  const [modFilters, setModFilters] = useState<Record<string, SelectedModFilter>>({});
  const [includeBaseType, setIncludeBaseType] = useState(true);
  const [includeItemLevel, setIncludeItemLevel] = useState(pluginCfg.includeItemLevelByDefault);
  const [onlineOnly, setOnlineOnly] = useState(pluginCfg.defaultOnlineOnly);
  const [searching, setSearching] = useState(false);
  const [tradeResult, setTradeResult] = useState<TradeSearchWithEstimateResult | null>(null);

  const item = parsedItemResult?.item ?? null;
  const links = parsedItemResult?.links;
  const matchedStatIds = parsedItemResult?.matchedStatIds ?? {};
  const activeEstimate = tradeResult?.estimate ?? parsedItemResult?.estimate ?? null;

  useEffect(() => {
    setOnlineOnly(pluginCfg.defaultOnlineOnly);
    setIncludeItemLevel(pluginCfg.includeItemLevelByDefault);
  }, [pluginCfg.defaultOnlineOnly, pluginCfg.includeItemLevelByDefault]);

  // Soft PoB integration: compute inline upgrade delta for the price-checked item when both plugins are active
  useEffect(() => {
    if (!pobShowInPriceCheck || !pobActiveBuild || !item?.rawText) {
      setInlinePobDelta(null);
      setInlinePobLoading(false);
      return;
    }
    let cancelled = false;
    setInlinePobLoading(true);
    void window.poetoolkit
      .pobEvaluateItemDelta({ buildId: pobActiveBuild.id, rawItemText: item.rawText })
      .then((res) => {
        if (!cancelled) {
          setInlinePobDelta(res);
          setInlinePobLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setInlinePobDelta(null);
          setInlinePobLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [item?.rawText, pobActiveBuild, pobShowInPriceCheck]);

  useEffect(() => {
    if (!item) {
      setModFilters({});
      setTradeResult(null);
      return;
    }
    const next: Record<string, SelectedModFilter> = {};
    for (const mod of item.mods) {
      const firstVal = mod.values[0]?.value;
      next[mod.id] = {
        modId: mod.id,
        enabled:
          mod.origin === 'explicit' &&
          item.rarity === 'Rare' &&
          (mod.tier !== undefined ? mod.tier <= 3 : false),
        min: firstVal !== undefined ? Math.floor(firstVal * 0.85) : undefined,
        tradeStatId: matchedStatIds[mod.id],
      };
    }
    const nextIncludeBase =
      item.rarity !== 'Rare' || item.itemClass === 'Bows' || item.itemClass === 'Waystones';
    setModFilters(next);
    setIncludeBaseType(nextIncludeBase);
    setIncludeItemLevel(pluginCfg.includeItemLevelByDefault);
    setOnlineOnly(pluginCfg.defaultOnlineOnly);
    setTradeResult(null);

    if (compactOverlay && pluginCfg.autoSearchOnCapture) {
      let cancelled = false;
      setSearching(true);
      void window.poetoolkit
        .searchTrade2({
          item,
          modFilters: Object.values(next),
          includeBaseType: nextIncludeBase,
          includeItemLevel: pluginCfg.includeItemLevelByDefault,
          minItemLevel: item.itemLevel,
          includeRarity:
            item.rarity === 'Unique' || item.rarity === 'Rare' || item.rarity === 'Magic',
          corrupted: item.corrupted ? 'yes' : 'any',
          onlineOnly: pluginCfg.defaultOnlineOnly,
        })
        .then((res) => {
          if (!cancelled) setTradeResult(res);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [
    item,
    matchedStatIds,
    compactOverlay,
    pluginCfg.autoSearchOnCapture,
    pluginCfg.defaultOnlineOnly,
    pluginCfg.includeItemLevelByDefault,
  ]);

  const activeFilterCount = useMemo(
    () => Object.values(modFilters).filter((f) => f.enabled).length,
    [modFilters],
  );

  const handleToggleMod = (modId: string) => {
    setModFilters((prev) => {
      const cur = prev[modId];
      if (!cur) return prev;
      return { ...prev, [modId]: { ...cur, enabled: !cur.enabled } };
    });
  };

  const handleSelectRecommendedMods = () => {
    const rec = activeEstimate?.affixSummary.recommendedModIds ?? [];
    if (rec.length === 0) return;
    setModFilters((prev) => {
      const next: Record<string, SelectedModFilter> = {};
      for (const [id, f] of Object.entries(prev)) {
        next[id] = { ...f, enabled: rec.includes(id) };
      }
      return next;
    });
    showToast(`Selected top ${rec.length} highest-value modifiers`, 'info');
  };

  const handleModMinChange = (modId: string, raw: string) => {
    const parsed = raw.trim() === '' ? undefined : Number(raw);
    setModFilters((prev) => {
      const cur = prev[modId];
      if (!cur) return prev;
      return {
        ...prev,
        [modId]: {
          ...cur,
          min: parsed !== undefined && Number.isFinite(parsed) ? parsed : undefined,
        },
      };
    });
  };

  const handleLiveSearch = async () => {
    if (!item) return;
    setSearching(true);
    try {
      const res = await window.poetoolkit.searchTrade2({
        item,
        modFilters: Object.values(modFilters),
        includeBaseType,
        includeItemLevel,
        minItemLevel: item.itemLevel,
        includeRarity:
          item.rarity === 'Unique' || item.rarity === 'Rare' || item.rarity === 'Magic',
        corrupted: item.corrupted ? 'yes' : 'any',
        onlineOnly,
      });
      setTradeResult(res);
      if (res.error) showToast(res.error, 'warn');
    } finally {
      setSearching(false);
    }
  };

  const handleOpenExternal = async (url: string) => {
    const res = await window.poetoolkit.openExternalUrl(url);
    if (!res.ok && res.error) showToast(res.error, 'warn');
  };

  const rarityStyle = item ? getRarityStyles(item.rarity) : getRarityStyles('Normal');

  const bestPobComp = inlinePobDelta
    ? inlinePobDelta.comparisons.find((c) => c.slot === inlinePobDelta.bestSlot) ??
      inlinePobDelta.comparisons[0]
    : null;

  const pobDeltaStrip =
    pobShowInPriceCheck && pobActiveBuild && (inlinePobLoading || bestPobComp) ? (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/30 bg-sky-500/8 px-2.5 py-1.5 text-[11px]">
        {inlinePobLoading ? (
          <span className="inline-flex items-center gap-1.5 text-zinc-400">
            <Loader2 className="h-3 w-3 animate-spin text-sky-400" />
            Comparing against PoB ({pobActiveBuild.name})...
          </span>
        ) : bestPobComp && inlinePobDelta ? (
          <>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
              <span className="font-sans font-bold text-sky-300">
                PoB ({bestPobComp.slot}):
              </span>
              <span className={cn('font-bold', deltaToneClass(bestPobComp.delta.dpsDelta))}>
                DPS {formatSignedPct(bestPobComp.delta.dpsDeltaPct)}
              </span>
              <span className={cn('font-bold', deltaToneClass(bestPobComp.delta.ehpDelta))}>
                EHP {formatSignedPct(bestPobComp.delta.ehpDeltaPct)}
              </span>
              {Math.abs(bestPobComp.delta.spiritDelta) >= 0.5 && (
                <span className={deltaToneClass(bestPobComp.delta.spiritDelta)}>
                  Spirit {formatSignedDelta(bestPobComp.delta.spiritDelta)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  void pobEquipItem({
                    buildId: inlinePobDelta.buildId,
                    slot: bestPobComp.slot,
                    rawOrPobItemText: inlinePobDelta.pobItemText,
                    name: inlinePobDelta.itemName,
                    baseType: inlinePobDelta.itemBaseType,
                    rarity: inlinePobDelta.itemRarity,
                    itemClass: inlinePobDelta.itemClass,
                  })
                }
                className="rounded border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
              >
                Equip to PoB
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('pob')}
                className="rounded border border-zinc-700 bg-obsidian-900 px-2 py-0.5 text-[10px] text-zinc-300 hover:border-amber-500/50 hover:text-amber-200"
              >
                Open PoB
              </button>
            </div>
          </>
        ) : null}
      </div>
    ) : null;

  // ---- COMPACT FLOATING OVERLAY CONTENT (lives inside draggable/resizable FloatingOverlayCard) ----
  if (compactOverlay) {
    return (
      <div className="flex h-full flex-col gap-2 overflow-hidden">
        {!item ? (
          <div className="flex flex-1 items-center justify-center p-5 text-center text-xs text-zinc-400">
            Hover an item in Path of Exile 2 and press{' '}
            <kbd className="mx-1 rounded bg-zinc-800 px-1.5 py-0.5 text-amber-300">
              {settings.hotkeys.priceCheck}
            </kbd>
          </div>
        ) : (
          <>
            {/* Compact Item Header */}
            <div className={cn('rounded-xl border px-3 py-2', rarityStyle.border, rarityStyle.bg)}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className={cn('truncate text-sm font-bold leading-tight', rarityStyle.text)}>
                      {item.name}
                    </span>
                    {item.itemLevel !== undefined && (
                      <span className="shrink-0 rounded bg-obsidian-950/80 px-1.5 py-0.5 text-[10px] text-zinc-300">
                        i{item.itemLevel}
                      </span>
                    )}
                    {item.corrupted && (
                      <span className="shrink-0 rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-red-300">
                        Corrupt
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-300">
                    <span>{item.baseType}</span>
                    {item.weapon?.totalDps !== undefined && (
                      <span className="font-semibold text-amber-300">DPS {item.weapon.totalDps}</span>
                    )}
                    {item.waystone?.tier !== undefined && (
                      <span className="font-semibold text-amber-300">T{item.waystone.tier}</span>
                    )}
                    {item.defences?.spirit !== undefined && (
                      <span className="text-amber-200">Spirit {item.defences.spirit}</span>
                    )}
                  </div>
                </div>

                {/* Action Links + Live Search */}
                <div className="flex shrink-0 items-center gap-1">
                  {links && (
                    <>
                      <button
                        onClick={() =>
                          void handleOpenExternal(tradeResult?.browserUrl ?? links.tradeSearchUrl)
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/22"
                      >
                        <ExternalLink className="h-2.5 w-2.5" />
                        Trade2
                      </button>
                      <button
                        onClick={() => void handleOpenExternal(links.poe2dbUrl)}
                        className="rounded-md border border-zinc-700/80 bg-obsidian-900 px-1.5 py-1 text-[10px] text-zinc-300 hover:border-zinc-500"
                      >
                        DB
                      </button>
                      <button
                        onClick={() => void handleOpenExternal(links.poe2WikiUrl)}
                        className="rounded-md border border-zinc-700/80 bg-obsidian-900 px-1.5 py-1 text-[10px] text-zinc-300 hover:border-zinc-500"
                      >
                        Wiki
                      </button>
                    </>
                  )}
                  <button
                    disabled={searching}
                    onClick={() => void handleLiveSearch()}
                    className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-obsidian-950 hover:bg-amber-400 disabled:opacity-60"
                  >
                    {searching ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Search className="h-3 w-3" />
                    )}
                    Live
                  </button>
                </div>
              </div>
            </div>

            {/* Sell Price Estimate & Affix Summary */}
            {pluginCfg.showSellPriceEstimate && activeEstimate && (
              <SellEstimateCard
                estimate={activeEstimate}
                onSelectRecommended={
                  item.mods.length > 0 ? handleSelectRecommendedMods : undefined
                }
              />
            )}

            {pobDeltaStrip}

            {/* Quick Base / Online toggles */}
            <div className="flex items-center justify-between px-1 text-[11px] text-zinc-400">
              <div className="flex items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-1 text-zinc-300">
                  <input
                    type="checkbox"
                    checked={includeBaseType}
                    onChange={(e) => setIncludeBaseType(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Exact Base
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1 text-zinc-300">
                  <input
                    type="checkbox"
                    checked={onlineOnly}
                    onChange={(e) => setOnlineOnly(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Buyout / Online
                </label>
              </div>
              <span>{activeFilterCount} mod filters</span>
            </div>

            {/* Scrollable Modifiers + Expandable Live Trade Listings */}
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
              {item.mods.length > 0 && (
                <div className="space-y-1">
                  {item.mods.map((mod) => {
                    const filter = modFilters[mod.id];
                    const isEnabled = filter?.enabled ?? false;
                    const firstVal = mod.values[0];
                    return (
                      <div
                        key={mod.id}
                        onClick={() => handleToggleMod(mod.id)}
                        className={cn(
                          'flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2 py-1 text-xs transition',
                          isEnabled
                            ? 'border-amber-500/45 bg-amber-500/10'
                            : 'border-zinc-800/70 bg-obsidian-900/60 hover:border-zinc-700',
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={isEnabled}
                            onChange={() => handleToggleMod(mod.id)}
                            onClick={(e) => e.stopPropagation()}
                            className="h-3 w-3 accent-amber-500"
                          />
                          {mod.tier !== undefined && (
                            <span
                              className={cn(
                                'shrink-0 rounded px-1 text-[9px] font-bold',
                                mod.affixType === 'suffix'
                                  ? 'bg-purple-500/20 text-purple-300'
                                  : 'bg-amber-500/20 text-amber-300',
                              )}
                            >
                              {mod.affixType === 'prefix' ? 'P' : mod.affixType === 'suffix' ? 'S' : ''}
                              T{mod.tier}
                            </span>
                          )}
                          <span className="truncate text-[11px] text-zinc-100">
                            {mod.displayText}
                          </span>
                        </div>
                        {firstVal !== undefined && (
                          <input
                            type="number"
                            value={filter?.min ?? ''}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => handleModMinChange(mod.id, e.target.value)}
                            className="w-14 shrink-0 rounded border border-zinc-700/80 bg-obsidian-950 px-1.5 py-0.5 text-right text-[11px] text-zinc-100 focus:border-amber-500/60 focus:outline-none"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Live Results (click any row to inspect full Prefixes & Suffixes!) */}
              <div className="space-y-1.5 border-t border-zinc-800/80 pt-2">
                {tradeResult?.requiresBrowserAuth ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
                    <span>Sign in once for live Trade2 API</span>
                    <button
                      onClick={() => void window.poetoolkit.openTradeLoginWindow()}
                      className="inline-flex items-center gap-1 rounded bg-amber-500/25 px-2 py-1 font-semibold"
                    >
                      <LogIn className="h-3 w-3" />
                      Sign In
                    </button>
                  </div>
                ) : tradeResult?.error ? (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-[11px] text-red-200">
                    {tradeResult.error}
                  </div>
                ) : tradeResult && tradeResult.listings.length > 0 ? (
                  <>
                    <div className="flex items-center justify-between px-1 text-[10px] text-zinc-400">
                      <span>
                        {tradeResult.listings.length} of {tradeResult.total} listings (click row for Prefixes/Suffixes)
                      </span>
                    </div>
                    {tradeResult.listings.map((listing) => (
                      <ExpandableListingRow
                        key={listing.id}
                        listing={listing}
                        compact
                        showAffixTierBadges={pluginCfg.showAffixTierBadges}
                        onCopyWhisper={async (w) => {
                          await window.poetoolkit.copyText(w);
                          showToast('Copied whisper', 'success');
                        }}
                      />
                    ))}
                  </>
                ) : (
                  <div className="py-2 text-center text-[11px] text-zinc-500">
                    Click <strong className="text-zinc-300">Live</strong> to fetch comparable listings &amp; full Prefix/Suffix breakdowns.
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  // ---- STREAMLINED COMPANION MODE VIEW ----
  return (
    <div className="flex h-full flex-col gap-3 overflow-hidden">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            onClick={() => void captureClipboardItem()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            Read Clipboard
          </button>
          <button
            onClick={() => setPasteOpen((v) => !v)}
            className="rounded-lg border border-zinc-800 bg-obsidian-900 px-2.5 py-1.5 text-xs text-zinc-300 hover:border-zinc-600"
          >
            Paste Text
          </button>
          <button
            onClick={() => void refreshEconomy()}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-obsidian-900 px-2.5 py-1.5 text-xs text-zinc-400 hover:border-zinc-600 hover:text-amber-300"
            title={`Refresh poe.ninja prices for ${settings.league}`}
          >
            <RefreshCw className="h-3 w-3" />
            Sync ({economy.source})
          </button>
        </div>

        <select
          aria-label="Load sample PoE 2 item"
          defaultValue=""
          onChange={(e) => {
            const sample = POE2_SAMPLE_ITEMS.find((s) => s.id === e.target.value);
            if (sample) void parseItemText(sample.clipboardText);
          }}
          className="rounded-lg border border-zinc-800 bg-obsidian-900 px-2.5 py-1.5 text-xs text-zinc-300 focus:border-amber-500/50 focus:outline-none"
        >
          <option value="" disabled>
            Load sample PoE 2 item...
          </option>
          {POE2_SAMPLE_ITEMS.map((sample) => (
            <option key={sample.id} value={sample.id}>
              {sample.label}
            </option>
          ))}
        </select>
      </div>

      {pasteOpen && (
        <div className="rounded-xl border border-zinc-800 bg-obsidian-900/95 p-3">
          <textarea
            value={pasteDraft}
            onChange={(e) => setPasteDraft(e.target.value)}
            rows={4}
            placeholder="Paste Ctrl+Alt+C or Ctrl+C item text from Path of Exile 2..."
            className="w-full rounded-lg border border-zinc-800 bg-obsidian-950 p-2 font-mono text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-amber-500/50 focus:outline-none"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button
              onClick={() => setPasteOpen(false)}
              className="rounded-lg px-2.5 py-1 text-xs text-zinc-400 hover:text-zinc-200"
            >
              Cancel
            </button>
            <button
              onClick={async () => {
                await parseItemText(pasteDraft);
                setPasteOpen(false);
              }}
              className="rounded-lg bg-amber-500/20 px-3 py-1 text-xs font-semibold text-amber-200 ring-1 ring-amber-500/40"
            >
              Parse
            </button>
          </div>
        </div>
      )}

      {!item ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-obsidian-900/40 p-8 text-center">
          <Sparkles className="h-7 w-7 text-amber-400/70" />
          <p className="mt-2 text-xs text-zinc-400">
            Hover an item in PoE 2 and press <strong>{settings.hotkeys.priceCheck}</strong>, or pick a sample above.
          </p>
        </div>
      ) : (
        <>
          {pobDeltaStrip}
          <div className="grid min-h-0 flex-1 grid-cols-12 gap-3">
          {/* Left: Parsed Item & Mod Filter Selector */}
          <div className="col-span-6 flex min-h-0 flex-col overflow-hidden rounded-xl border border-zinc-800/90 bg-obsidian-900/80">
            <div className={cn('border-b px-3.5 py-2.5', rarityStyle.border, rarityStyle.bg)}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className={cn('text-sm font-bold leading-tight', rarityStyle.text)}>
                    {item.name}
                  </h2>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-300">
                    <span>{item.baseType}</span>
                    <span className="text-zinc-400">· {item.itemClass}</span>
                    {item.itemLevel !== undefined && <span>· iLvl {item.itemLevel}</span>}
                    {item.weapon?.totalDps !== undefined && (
                      <span className="font-semibold text-amber-300">
                        · {item.weapon.totalDps} DPS
                      </span>
                    )}
                    {item.waystone?.tier !== undefined && (
                      <span className="font-semibold text-amber-300">
                        · Tier {item.waystone.tier}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 text-[11px]">
                  <label className="inline-flex cursor-pointer items-center gap-1 text-zinc-300">
                    <input
                      type="checkbox"
                      checked={includeBaseType}
                      onChange={(e) => setIncludeBaseType(e.target.checked)}
                      className="accent-amber-500"
                    />
                    Base
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-zinc-300">
                    <input
                      type="checkbox"
                      checked={onlineOnly}
                      onChange={(e) => setOnlineOnly(e.target.checked)}
                      className="accent-amber-500"
                    />
                    Buyout
                  </label>
                </div>
              </div>
            </div>

            <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
              {item.mods.length === 0 ? (
                <div className="p-4 text-center text-xs text-zinc-500">
                  No modifiers — use instant poe.ninja estimate or live Trade2 search.
                </div>
              ) : (
                item.mods.map((mod) => {
                  const filter = modFilters[mod.id];
                  const isEnabled = filter?.enabled ?? false;
                  const firstRange = mod.values[0];
                  return (
                    <div
                      key={mod.id}
                      className={cn(
                        'flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 transition',
                        isEnabled
                          ? 'border-amber-500/45 bg-amber-500/10'
                          : 'border-zinc-800/70 bg-obsidian-950/50 hover:border-zinc-700',
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isEnabled}
                          onChange={() => handleToggleMod(mod.id)}
                          className="h-3.5 w-3.5 accent-amber-500"
                        />
                        {mod.tier !== undefined && (
                          <span
                            className={cn(
                              'rounded px-1 py-0.5 text-[9px] font-bold',
                              mod.affixType === 'suffix'
                                ? 'bg-purple-500/20 text-purple-300'
                                : 'bg-amber-500/20 text-amber-300',
                            )}
                          >
                            {mod.affixType === 'prefix' ? 'P' : mod.affixType === 'suffix' ? 'S' : ''}
                            T{mod.tier}
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs text-zinc-100">{mod.displayText}</div>
                          {firstRange?.min !== undefined && firstRange?.max !== undefined && (
                            <div className="text-[10px] text-zinc-500">
                              Range {firstRange.min}–{firstRange.max}
                            </div>
                          )}
                        </div>
                      </div>
                      {firstRange !== undefined && (
                        <input
                          type="number"
                          value={filter?.min ?? ''}
                          onChange={(e) => handleModMinChange(mod.id, e.target.value)}
                          placeholder="Min"
                          className="w-16 rounded border border-zinc-800 bg-obsidian-950 px-2 py-0.5 text-right text-xs text-zinc-200 focus:border-amber-500/60 focus:outline-none"
                        />
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Sell Price Estimator, External Links & Expandable Live Trade2 Listings */}
          <div className="col-span-6 flex min-h-0 flex-col gap-2.5 overflow-hidden">
            {pluginCfg.showSellPriceEstimate && activeEstimate && (
              <SellEstimateCard
                estimate={activeEstimate}
                onSelectRecommended={
                  item.mods.length > 0 ? handleSelectRecommendedMods : undefined
                }
              />
            )}

            {links && (
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  onClick={() =>
                    void handleOpenExternal(tradeResult?.browserUrl ?? links.tradeSearchUrl)
                  }
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/12 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/20"
                >
                  <ExternalLink className="h-3 w-3" />
                  Open Trade2
                </button>
                <button
                  onClick={() => void handleOpenExternal(links.poe2dbUrl)}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-zinc-800 bg-obsidian-900 py-1.5 text-[11px] text-zinc-300 hover:border-zinc-600"
                >
                  PoE2DB ({item.baseType.slice(0, 14)})
                </button>
                <button
                  onClick={() => void handleOpenExternal(links.poe2WikiUrl)}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-zinc-800 bg-obsidian-900 py-1.5 text-[11px] text-zinc-300 hover:border-zinc-600"
                >
                  PoE2 Wiki
                </button>
              </div>
            )}

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-zinc-800/90 bg-obsidian-900/80">
              <div className="flex items-center justify-between border-b border-zinc-800/80 px-3 py-2">
                <span className="text-xs font-semibold text-zinc-200">
                  Live Listings · {settings.league}
                </span>
                <button
                  disabled={searching}
                  onClick={() => void handleLiveSearch()}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-bold text-obsidian-950 hover:bg-amber-400 disabled:opacity-60"
                >
                  {searching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Search className="h-3.5 w-3.5" />
                  )}
                  Search Live
                </button>
              </div>

              <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
                {tradeResult?.requiresBrowserAuth && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                      PoE2 Trade Login Required
                    </div>
                    <button
                      onClick={() => void window.poetoolkit.openTradeLoginWindow()}
                      className="mt-2 inline-flex items-center gap-1 rounded bg-amber-500/25 px-2.5 py-1 text-[11px] font-semibold"
                    >
                      <LogIn className="h-3 w-3" />
                      Sign In Window
                    </button>
                  </div>
                )}

                {tradeResult && tradeResult.listings.length > 0 ? (
                  <>
                    <div className="px-0.5 text-[10px] text-zinc-400">
                      Showing {tradeResult.listings.length} of {tradeResult.total} — click any item to inspect full Prefixes &amp; Suffixes
                    </div>
                    {tradeResult.listings.map((listing) => (
                      <ExpandableListingRow
                        key={listing.id}
                        listing={listing}
                        showAffixTierBadges={pluginCfg.showAffixTierBadges}
                        onCopyWhisper={async (w) => {
                          await window.poetoolkit.copyText(w);
                          showToast('Copied trade whisper', 'success');
                        }}
                      />
                    ))}
                  </>
                ) : (
                  <div className="flex h-full items-center justify-center text-center text-xs text-zinc-500">
                    {tradeResult?.error ||
                      'Click Search Live to fetch comparable items, full Prefix/Suffix rolls, and a trimmed sell-price estimate.'}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        </>
      )}
    </div>
  );
}
