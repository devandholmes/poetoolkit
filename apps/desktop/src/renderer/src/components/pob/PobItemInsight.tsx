import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { POB_PLUGIN, selectPluginConfig, type PobItemDeltaResult } from '@poetoolkit/core';
import type { RendererItemInsightProps } from '../../plugins/types.js';
import { useToolkitStore } from '../../store/useToolkitStore.js';
import { cn } from '../../lib/utils.js';
import { deltaToneClass, formatSignedDelta, formatSignedPct } from './pob-format.js';

/**
 * PoB's `ItemInsightComponent`: a compact DPS/EHP/Spirit upgrade strip for an item shown by another
 * plugin (e.g. the Price Check panel), comparing it against the active PoB build.
 *
 * Rendered by the host inside PoB's own `PluginErrorBoundary`, so a failure here can never be
 * attributed to (or disable) the plugin that is displaying the item.
 */
export function PobItemInsight({ rawItemText }: RendererItemInsightProps) {
  const { plugins, pobActiveBuild, pobEquipItem, setActiveTab } = useToolkitStore();
  const enabled = selectPluginConfig(plugins, POB_PLUGIN).showDeltaInPriceCheck;
  const [delta, setDelta] = useState<PobItemDeltaResult | null>(null);
  const [loading, setLoading] = useState(false);

  const activeBuildId = pobActiveBuild?.id ?? null;
  const activeBuildUpdatedAt = pobActiveBuild?.updatedAtMs ?? 0;

  useEffect(() => {
    if (!enabled || !activeBuildId || !rawItemText) {
      setDelta(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void window.poetoolkit
      .pobEvaluateItemDelta({ buildId: activeBuildId, rawItemText })
      .then((res) => {
        if (!cancelled) {
          setDelta(res);
          setLoading(false);
        }
      })
      .catch(() => {
        // Superseded (a newer item replaced this request) or the runtime is unavailable.
        if (!cancelled) {
          setDelta(null);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rawItemText, activeBuildId, activeBuildUpdatedAt, enabled]);

  if (!enabled || !pobActiveBuild) return null;
  const best = delta
    ? (delta.comparisons.find((c) => c.slot === delta.bestSlot) ?? delta.comparisons[0])
    : null;
  if (!loading && !best) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/30 bg-sky-500/8 px-2.5 py-1.5 text-[11px]">
      {loading ? (
        <span className="inline-flex items-center gap-1.5 text-zinc-400">
          <Loader2 className="h-3 w-3 animate-spin text-sky-400" />
          Comparing against PoB ({pobActiveBuild.name})...
        </span>
      ) : best && delta ? (
        <>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
            <span className="font-sans font-bold text-sky-300">PoB ({best.slot}):</span>
            <span className={cn('font-bold', deltaToneClass(best.delta.dpsDelta))}>
              DPS {formatSignedPct(best.delta.dpsDeltaPct)}
            </span>
            <span className={cn('font-bold', deltaToneClass(best.delta.ehpDelta))}>
              EHP {formatSignedPct(best.delta.ehpDeltaPct)}
            </span>
            {Math.abs(best.delta.spiritDelta) >= 0.5 && (
              <span className={deltaToneClass(best.delta.spiritDelta)}>
                Spirit {formatSignedDelta(best.delta.spiritDelta)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                void pobEquipItem({
                  buildId: delta.buildId,
                  slot: best.slot,
                  rawOrPobItemText: delta.pobItemText,
                  name: delta.itemName,
                  baseType: delta.itemBaseType,
                  rarity: delta.itemRarity,
                  itemClass: delta.itemClass,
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
  );
}
