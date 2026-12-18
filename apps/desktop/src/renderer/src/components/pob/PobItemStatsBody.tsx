import type { PobItemModLine, PobParsedItemDetails } from '@poetoolkit/core';
import { cn } from '../../lib/utils.js';

interface PobItemStatsBodyProps {
  /** Parsed item properties, implicits, runes, prefixes, suffixes, and unique mods. */
  details: PobParsedItemDetails;
  /** Render tighter padding/spacing when embedded inside migration step cards. */
  compact?: boolean;
}

function ModTagPills({ mod }: { mod: PobItemModLine }) {
  return (
    <>
      {mod.tier && (
        <span className="ml-1 rounded bg-zinc-800/90 px-1 py-px font-mono text-[9px] text-zinc-300">
          {mod.tier}
        </span>
      )}
      {mod.crafted && (
        <span className="ml-1 rounded border border-sky-500/35 bg-sky-500/12 px-1 py-px text-[9px] font-medium text-sky-300">
          Crafted
        </span>
      )}
      {mod.fractured && (
        <span className="ml-1 rounded border border-amber-400/45 bg-amber-400/15 px-1 py-px text-[9px] font-medium text-amber-200">
          Fractured
        </span>
      )}
      {mod.desecrated && (
        <span className="ml-1 rounded border border-lime-500/40 bg-lime-500/15 px-1 py-px text-[9px] font-medium text-lime-200">
          Desecrated
        </span>
      )}
    </>
  );
}

/**
 * Displays structured Path of Building / PoE 2 item properties, enchants/runes, implicits,
 * prefixes, suffixes, and unique modifiers inside the Gear tab and Build Migration Guide.
 */
export function PobItemStatsBody({ details, compact = false }: PobItemStatsBodyProps) {
  const hasAnyStats =
    details.properties.length > 0 ||
    details.enchants.length > 0 ||
    details.runes.length > 0 ||
    details.implicits.length > 0 ||
    details.prefixes.length > 0 ||
    details.suffixes.length > 0 ||
    details.uniqueMods.length > 0 ||
    details.otherExplicits.length > 0;

  if (!hasAnyStats) {
    return (
      <div className="mt-1.5 border-t border-zinc-800/70 pt-1.5 text-[10px] italic text-zinc-500">
        No modifiers listed on this item.
      </div>
    );
  }

  const reqParts: string[] = [];
  if (details.levelReq) reqParts.push(`Lv ${details.levelReq}`);
  if (details.reqStr) reqParts.push(`${details.reqStr} Str`);
  if (details.reqDex) reqParts.push(`${details.reqDex} Dex`);
  if (details.reqInt) reqParts.push(`${details.reqInt} Int`);

  return (
    <div
      className={cn(
        'border-t border-zinc-800/80',
        compact ? 'mt-1.5 space-y-1.5 pt-1.5' : 'mt-2 space-y-2 pt-2',
      )}
    >
      {/* Weapon / defence properties + requirements */}
      {(details.properties.length > 0 || reqParts.length > 0 || details.sockets) && (
        <div className="flex flex-wrap items-center gap-1 text-[10px]">
          {details.properties.map((prop, i) => (
            <span
              key={`${prop.label}-${i}`}
              className="rounded border border-zinc-800 bg-obsidian-950/90 px-1.5 py-0.5 font-mono text-zinc-300"
            >
              <span className="text-zinc-500">{prop.label}:</span> {prop.value}
            </span>
          ))}
          {details.sockets && (
            <span className="rounded border border-zinc-800 bg-obsidian-950/90 px-1.5 py-0.5 font-mono text-zinc-300">
              <span className="text-zinc-500">Sockets:</span> {details.sockets}
            </span>
          )}
          {reqParts.length > 0 && (
            <span className="rounded border border-zinc-800/80 bg-obsidian-950/70 px-1.5 py-0.5 font-mono text-zinc-400">
              Req {reqParts.join(' · ')}
            </span>
          )}
        </div>
      )}

      {/* Enchants & Runes */}
      {(details.enchants.length > 0 || details.runes.length > 0) && (
        <div className="space-y-0.5">
          {details.enchants.map((mod, idx) => (
            <div key={`ench-${idx}`} className="flex items-start gap-1.5 text-[10.5px] leading-snug text-teal-200">
              <span className="mt-0.5 shrink-0 rounded border border-teal-500/35 bg-teal-500/15 px-1 py-px font-mono text-[8.5px] font-bold uppercase text-teal-300">
                Ench
              </span>
              <span className="min-w-0 break-words">
                {mod.text}
                <ModTagPills mod={mod} />
              </span>
            </div>
          ))}
          {details.runes.map((mod, idx) => (
            <div key={`rune-${idx}`} className="flex items-start gap-1.5 text-[10.5px] leading-snug text-emerald-200">
              <span className="mt-0.5 shrink-0 rounded border border-emerald-500/35 bg-emerald-500/15 px-1 py-px font-mono text-[8.5px] font-bold uppercase text-emerald-300">
                Rune
              </span>
              <span className="min-w-0 break-words">
                {mod.text}
                <ModTagPills mod={mod} />
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Implicits */}
      {details.implicits.length > 0 && (
        <div className="space-y-0.5">
          {details.implicits.map((mod, idx) => (
            <div key={`imp-${idx}`} className="flex items-start gap-1.5 text-[10.5px] leading-snug text-sky-200">
              <span className="mt-0.5 shrink-0 rounded border border-sky-500/35 bg-sky-500/15 px-1 py-px font-mono text-[8.5px] font-bold uppercase text-sky-300">
                Imp
              </span>
              <span className="min-w-0 break-words">
                {mod.text}
                <ModTagPills mod={mod} />
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Prefixes */}
      {details.prefixes.length > 0 && (
        <div className="space-y-0.5">
          <div className="text-[9px] font-bold uppercase tracking-wider text-amber-400/90">
            Prefixes ({details.prefixes.length})
          </div>
          {details.prefixes.map((mod, idx) => (
            <div key={`pre-${idx}`} className="flex items-start gap-1.5 text-[10.5px] leading-snug text-zinc-100">
              <span
                title={mod.affixName ? `Prefix "${mod.affixName}"` : 'Prefix'}
                className="mt-0.5 shrink-0 rounded border border-amber-500/40 bg-amber-500/15 px-1 py-px font-mono text-[8.5px] font-bold text-amber-300"
              >
                P
              </span>
              <span className="min-w-0 break-words">
                {mod.text}
                <ModTagPills mod={mod} />
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Suffixes */}
      {details.suffixes.length > 0 && (
        <div className="space-y-0.5">
          <div className="text-[9px] font-bold uppercase tracking-wider text-purple-300/90">
            Suffixes ({details.suffixes.length})
          </div>
          {details.suffixes.map((mod, idx) => (
            <div key={`suf-${idx}`} className="flex items-start gap-1.5 text-[10.5px] leading-snug text-zinc-100">
              <span
                title={mod.affixName ? `Suffix "${mod.affixName}"` : 'Suffix'}
                className="mt-0.5 shrink-0 rounded border border-purple-500/40 bg-purple-500/15 px-1 py-px font-mono text-[8.5px] font-bold text-purple-300"
              >
                S
              </span>
              <span className="min-w-0 break-words">
                {mod.text}
                <ModTagPills mod={mod} />
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Unique modifiers */}
      {details.uniqueMods.length > 0 && (
        <div className="space-y-0.5">
          <div className="text-[9px] font-bold uppercase tracking-wider text-orange-300/90">
            Unique Modifiers ({details.uniqueMods.length})
          </div>
          {details.uniqueMods.map((mod, idx) => (
            <div key={`uni-${idx}`} className="flex items-start gap-1.5 text-[10.5px] leading-snug text-orange-100/95">
              <span className="mt-0.5 shrink-0 rounded border border-orange-500/40 bg-orange-500/15 px-1 py-px font-mono text-[8.5px] font-bold text-orange-300">
                U
              </span>
              <span className="min-w-0 break-words">
                {mod.text}
                <ModTagPills mod={mod} />
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Fallback unclassified explicit modifiers */}
      {details.otherExplicits.length > 0 && (
        <div className="space-y-0.5">
          {(details.prefixes.length > 0 || details.suffixes.length > 0) && (
            <div className="text-[9px] font-bold uppercase tracking-wider text-zinc-400">
              Other Modifiers ({details.otherExplicits.length})
            </div>
          )}
          {details.otherExplicits.map((mod, idx) => (
            <div key={`exp-${idx}`} className="flex items-start gap-1.5 text-[10.5px] leading-snug text-zinc-200">
              <span className="mt-0.5 shrink-0 rounded border border-zinc-700 bg-zinc-800/80 px-1 py-px font-mono text-[8.5px] font-bold text-zinc-300">
                M
              </span>
              <span className="min-w-0 break-words">
                {mod.text}
                <ModTagPills mod={mod} />
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
