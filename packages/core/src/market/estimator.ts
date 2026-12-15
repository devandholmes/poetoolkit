/**
 * Sell-price estimation: currency normalization, affix grading, and outlier-trimmed comparables.
 *
 * @module
 */
import type { ParsedItem } from '../types/item.js';
import type { EconomyPriceEntry, PoeNinjaEconomyService } from './poe-ninja.js';
import type { TradeListingItem } from './trade2-client.js';

/** Affix analysis of a rare item: open slots, high-tier rolls, and a quality grade from `S` to `C`. */
export interface AffixValuationSummary {
  prefixCount: number;
  suffixCount: number;
  openPrefixes: number;
  openSuffixes: number;
  highTierCount: number;
  highlights: string[];
  recommendedModIds: string[];
  qualityGrade: 'S' | 'A' | 'B' | 'C';
}

/**
 * Suggested sell price with its basis and confidence.
 *
 * `source` says what the estimate rests on: an instant poe.ninja price, outlier-trimmed Trade2
 * comparables, or (with no listings) an affix-quality heuristic.
 */
export interface SellPriceEstimate {
  source: 'poe.ninja' | 'trade-comparables' | 'affix-heuristic';
  confidence: 'high' | 'medium' | 'low';
  quickSellExalted?: number;
  fairValueExalted?: number;
  highValueExalted?: number;
  fairValueDivine?: number;
  divineToExaltedRate: number;
  sampleCount: number;
  trimmedOutliers: number;
  recommendedLabel: string;
  rangeLabel?: string;
  reasoning: string;
  affixSummary: AffixValuationSummary;
}

const TRADE_CURRENCY_ALIAS_MAP: Record<string, string> = {
  exalted: 'Exalted Orb',
  exa: 'Exalted Orb',
  divine: 'Divine Orb',
  div: 'Divine Orb',
  chaos: 'Chaos Orb',
  annul: 'Orb of Annulment',
  alch: 'Orb of Alchemy',
  alchemy: 'Orb of Alchemy',
  regal: 'Regal Orb',
  vaal: 'Vaal Orb',
  chance: 'Orb of Chance',
  mirror: 'Mirror of Kalandra',
  'perfect-jewellers-orb': "Perfect Jeweller's Orb",
  'greater-jewellers-orb': "Greater Jeweller's Orb",
};

const HIGH_DEMAND_MOD_PATTERNS: Array<{ re: RegExp; label: string; weight: number }> = [
  { re: /to level of all .*skills|to level of .*skills/i, label: '+Skill Levels', weight: 40 },
  { re: /to spirit|% increased spirit/i, label: 'Spirit', weight: 32 },
  { re: /increased movement speed/i, label: 'Movement Speed', weight: 30 },
  { re: /increased rarity of items found/i, label: 'Item Rarity (MF)', weight: 26 },
  { re: /to all elemental resistances/i, label: 'All Elemental Res', weight: 22 },
  { re: /to chaos resistance/i, label: 'Chaos Resistance', weight: 22 },
  { re: /increased physical damage|adds # to # physical damage/i, label: 'Physical Scaling', weight: 24 },
  { re: /increased attack speed|increased cast speed/i, label: 'Attack/Cast Speed', weight: 22 },
  { re: /critical hit chance|critical damage bonus/i, label: 'Critical Scaling', weight: 22 },
  { re: /to maximum life|to maximum energy shield/i, label: 'Life / ES Pool', weight: 18 },
  { re: /minions deal .*increased damage|allies in your presence/i, label: 'Minion / Presence', weight: 24 },
  { re: /to (fire|cold|lightning) resistance/i, label: 'Elemental Res', weight: 12 },
];

/**
 * Normalizes a Trade2 listing price (in any currency tag) into Exalted Orbs using
 * live `poe.ninja` exchange rates (with safe fallback ratio if a currency isn't listed).
 */
export function normalizeCurrencyToExalted(
  amount: number,
  currencyTag: string,
  economy?: Pick<PoeNinjaEconomyService, 'getSnapshot' | 'lookupByName'>,
): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const tag = currencyTag.trim().toLowerCase();
  const snap = economy?.getSnapshot();
  const divToEx = snap?.divineToExalted && snap.divineToExalted > 0 ? snap.divineToExalted : 120;

  if (tag === 'exalted' || tag === 'exa') return amount;
  if (tag === 'divine' || tag === 'div') return amount * divToEx;

  const lookupName = TRADE_CURRENCY_ALIAS_MAP[tag] ?? currencyTag;
  const entry = economy?.lookupByName(lookupName);
  if (entry) {
    if (entry.exaltedValue !== undefined && entry.exaltedValue > 0) {
      return amount * entry.exaltedValue;
    }
    if (entry.divineValue !== undefined && entry.divineValue > 0) {
      return amount * entry.divineValue * divToEx;
    }
    if (entry.primaryCurrency === 'exalted' && entry.primaryValue > 0) {
      return amount * entry.primaryValue;
    }
    if (entry.primaryCurrency === 'divine' && entry.primaryValue > 0) {
      return amount * entry.primaryValue * divToEx;
    }
  }

  // Reasonable fallback ratios for common PoE 2 trade currencies when offline
  if (tag === 'chaos') return amount * 2;
  if (tag === 'annul') return amount * 8;
  if (tag === 'vaal') return amount * 1.2;
  if (tag === 'chance') return amount * 5;
  if (tag === 'alch' || tag === 'alchemy') return amount * 0.4;
  if (tag === 'regal') return amount * 0.25;
  if (tag === 'aug' || tag === 'transmute') return amount * 0.05;
  return null;
}

/**
 * Formats an Exalted Orb amount for display, switching to Divine Orbs once it reaches about 85%
 * of one Divine.
 *
 * @param exaltedAmount - Value in Exalted Orbs.
 * @param divToEx - Exalted Orbs per Divine Orb (falls back to 120 when not positive).
 * @returns A short label such as `45 ex` or `1.3 div`.
 */
export function formatExaltedOrDivine(exaltedAmount: number, divToEx: number): string {
  const safeDivRate = divToEx > 0 ? divToEx : 120;
  if (exaltedAmount >= safeDivRate * 0.85) {
    const divVal = exaltedAmount / safeDivRate;
    return `${divVal >= 10 ? divVal.toFixed(1) : divVal.toFixed(2)} Div`;
  }
  if (exaltedAmount >= 10) {
    return `${Math.round(exaltedAmount)} Ex`;
  }
  return `${Number(exaltedAmount.toFixed(1))} Ex`;
}

function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const idx = (sortedAsc.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

/**
 * Evaluates an item's parsed Prefix/Suffix structure, open crafting slots, high-tier count,
 * and build-synergy modifiers to guide price filtering and crafting value.
 */
export function analyzeItemAffixes(item: ParsedItem): AffixValuationSummary {
  const explicitMods = item.mods.filter(
    (m) => m.origin === 'explicit' || m.origin === 'fractured' || m.origin === 'desecrated',
  );

  const prefixCount = explicitMods.filter((m) => m.affixType === 'prefix').length;
  const suffixCount = explicitMods.filter((m) => m.affixType === 'suffix').length;
  const maxSlots = item.rarity === 'Magic' ? 1 : item.rarity === 'Rare' ? 3 : 0;

  // Only claim known open slots if Ctrl+Alt+C affix types were parsed (or total explicits < max)
  const knownTypes = prefixCount + suffixCount > 0;
  const openPrefixes = knownTypes ? Math.max(0, maxSlots - prefixCount) : 0;
  const openSuffixes = knownTypes ? Math.max(0, maxSlots - suffixCount) : 0;

  const scoredMods: Array<{ modId: string; score: number }> = [];
  const highlightSet = new Set<string>();
  let highTierCount = 0;

  for (const mod of explicitMods) {
    let modScore = 0;
    if (mod.tier !== undefined) {
      if (mod.tier === 1) {
        modScore += 45;
        highTierCount += 1;
      } else if (mod.tier === 2) {
        modScore += 32;
        highTierCount += 1;
      } else if (mod.tier === 3) {
        modScore += 20;
        highTierCount += 1;
      } else if (mod.tier <= 5) {
        modScore += 10;
      }
    }

    for (const pattern of HIGH_DEMAND_MOD_PATTERNS) {
      if (pattern.re.test(mod.template) || pattern.re.test(mod.displayText)) {
        modScore += pattern.weight;
        highlightSet.add(pattern.label);
      }
    }

    scoredMods.push({ modId: mod.id, score: modScore });
  }

  scoredMods.sort((a, b) => b.score - a.score);
  const recommendedModIds = scoredMods
    .filter((m) => m.score >= 18)
    .slice(0, 3)
    .map((m) => m.modId);

  if (knownTypes && openPrefixes > 0 && item.rarity === 'Rare' && highTierCount >= 2) {
    highlightSet.add(`Open Prefix (${openPrefixes})`);
  }
  if (knownTypes && openSuffixes > 0 && item.rarity === 'Rare' && highTierCount >= 2) {
    highlightSet.add(`Open Suffix (${openSuffixes})`);
  }

  const totalScore = scoredMods.reduce((sum, m) => sum + m.score, 0);
  const qualityGrade: 'S' | 'A' | 'B' | 'C' =
    totalScore >= 130 || highTierCount >= 4
      ? 'S'
      : totalScore >= 80 || highTierCount >= 2
        ? 'A'
        : totalScore >= 40
          ? 'B'
          : 'C';

  return {
    prefixCount,
    suffixCount,
    openPrefixes,
    openSuffixes,
    highTierCount,
    highlights: Array.from(highlightSet).slice(0, 5),
    recommendedModIds,
    qualityGrade,
  };
}

/**
 * Estimates a realistic sell price for an item by combining:
 * 1. `poe.ninja` instant market pricing (for Currencies, Uniques, Runes, Omens, Essences)
 * 2. Outlier-trimmed live Trade2 comparable listings normalized via `poe.ninja` exchange rates
 * 3. Prefix/Suffix tier & open-slot craftability analysis
 */
export function estimateItemSellPrice(options: {
  item: ParsedItem;
  listings?: TradeListingItem[];
  instantPrice?: EconomyPriceEntry;
  economy?: Pick<PoeNinjaEconomyService, 'getSnapshot' | 'lookupByName'>;
  activeModFilterCount?: number;
}): SellPriceEstimate {
  const { item, listings = [], instantPrice, economy } = options;
  const snap = economy?.getSnapshot();
  const divToEx = snap?.divineToExalted && snap.divineToExalted > 0 ? snap.divineToExalted : 120;
  const affixSummary = analyzeItemAffixes(item);

  // 1. Live comparable Trade2 listings take priority for Rare/Magic/Modded items (and verify Uniques)
  const normalizedPrices: number[] = [];
  for (const listing of listings) {
    const ex = normalizeCurrencyToExalted(listing.priceAmount, listing.priceCurrency, economy);
    if (ex !== null && ex > 0) {
      normalizedPrices.push(ex);
    }
  }

  if (normalizedPrices.length >= 2) {
    normalizedPrices.sort((a, b) => a - b);
    const originalCount = normalizedPrices.length;

    // Anti-price-fixer trim: drop bottom 10% (min 1) when >= 5 listings, plus >3x median extreme highs
    let trimmed = [...normalizedPrices];
    if (trimmed.length >= 5) {
      const dropLow = Math.max(1, Math.floor(trimmed.length * 0.1));
      trimmed = trimmed.slice(dropLow);
    }
    const prelimMedian = percentile(trimmed, 0.5);
    if (prelimMedian > 0 && trimmed.length >= 4) {
      const withoutExtremeHighs = trimmed.filter((p) => p <= prelimMedian * 3.2);
      if (withoutExtremeHighs.length >= 2) {
        trimmed = withoutExtremeHighs;
      }
    }

    const trimmedOutliers = originalCount - trimmed.length;
    const p25 = percentile(trimmed, 0.25);
    const p50 = percentile(trimmed, 0.5);
    const p75 = percentile(trimmed, 0.75);
    const spreadRatio = p50 > 0 ? (p75 - p25) / p50 : 1;

    const confidence: 'high' | 'medium' | 'low' =
      trimmed.length >= 5 && spreadRatio <= 0.75
        ? 'high'
        : trimmed.length >= 3
          ? 'medium'
          : 'low';

    const fairDiv = Number((p50 / divToEx).toFixed(2));
    const fairStr = formatExaltedOrDivine(p50, divToEx);
    const rangeStr = `${formatExaltedOrDivine(p25, divToEx)} – ${formatExaltedOrDivine(p75, divToEx)}`;
    const filterNote =
      options.activeModFilterCount && options.activeModFilterCount > 0
        ? ` matching ${options.activeModFilterCount} selected mod filter${options.activeModFilterCount === 1 ? '' : 's'}`
        : '';

    return {
      source: 'trade-comparables',
      confidence,
      quickSellExalted: Number(p25.toFixed(1)),
      fairValueExalted: Number(p50.toFixed(1)),
      highValueExalted: Number(p75.toFixed(1)),
      fairValueDivine: fairDiv,
      divineToExaltedRate: divToEx,
      sampleCount: originalCount,
      trimmedOutliers,
      recommendedLabel: `~${fairStr}`,
      rangeLabel: rangeStr,
      reasoning: `Trimmed median across ${originalCount} live listings${filterNote} (normalized at 1 Div = ${divToEx} Ex${trimmedOutliers > 0 ? `, ${trimmedOutliers} outlier${trimmedOutliers === 1 ? '' : 's'} excluded` : ''}).`,
      affixSummary,
    };
  }

  // 2. Instant poe.ninja market price (Currencies, Uniques, Runes, Omens, Essences)
  if (instantPrice) {
    const unitEx =
      instantPrice.exaltedValue ??
      (instantPrice.divineValue !== undefined
        ? instantPrice.divineValue * divToEx
        : normalizeCurrencyToExalted(instantPrice.primaryValue, instantPrice.primaryCurrency, economy) ?? 0);
    const stackMult = item.stackSize && item.stackSize > 1 ? item.stackSize : 1;
    const totalEx = unitEx * stackMult;
    const fairStr = formatExaltedOrDivine(totalEx, divToEx);

    return {
      source: 'poe.ninja',
      confidence: instantPrice.source === 'poe.ninja' ? 'high' : 'low',
      quickSellExalted: Number((totalEx * 0.95).toFixed(1)),
      fairValueExalted: Number(totalEx.toFixed(1)),
      highValueExalted: Number((totalEx * 1.05).toFixed(1)),
      fairValueDivine: Number((totalEx / divToEx).toFixed(2)),
      divineToExaltedRate: divToEx,
      sampleCount: instantPrice.volume ?? 1,
      trimmedOutliers: 0,
      recommendedLabel: `~${fairStr}`,
      reasoning:
        stackMult > 1
          ? `Based on ${instantPrice.source} unit price (${instantPrice.primaryValue} ${instantPrice.primaryCurrency}) × stack of ${stackMult}.`
          : `Live ${instantPrice.source} market price for ${instantPrice.name}.`,
      affixSummary,
    };
  }

  // 3. Single comparable listing fallback
  if (normalizedPrices.length === 1) {
    const onlyEx = normalizedPrices[0];
    return {
      source: 'trade-comparables',
      confidence: 'low',
      quickSellExalted: Number((onlyEx * 0.85).toFixed(1)),
      fairValueExalted: Number(onlyEx.toFixed(1)),
      highValueExalted: Number((onlyEx * 1.15).toFixed(1)),
      fairValueDivine: Number((onlyEx / divToEx).toFixed(2)),
      divineToExaltedRate: divToEx,
      sampleCount: 1,
      trimmedOutliers: 0,
      recommendedLabel: `~${formatExaltedOrDivine(onlyEx, divToEx)}`,
      reasoning: 'Only 1 comparable listing found — broaden mod filters slightly for a stronger price range.',
      affixSummary,
    };
  }

  // 4. Pre-search affix-quality guidance (before clicking Search Live, or 0 exact comparables)
  const gradeNotes: Record<AffixValuationSummary['qualityGrade'], string> = {
    S: 'Strong multi-high-tier affix combination — click Search Live (or Top 3 Mods) to price accurately.',
    A: 'Solid affix synergy — select 2–4 core prefixes/suffixes and click Search Live for market comparables.',
    B: 'Moderate roll profile — compare top 2–3 modifiers via Search Live.',
    C: 'Low-tier or crafting-base roll — check base iLvl value via Search Live.',
  };

  return {
    source: 'affix-heuristic',
    confidence: 'low',
    divineToExaltedRate: divToEx,
    sampleCount: 0,
    trimmedOutliers: 0,
    recommendedLabel: `Grade ${affixSummary.qualityGrade} Affixes`,
    reasoning: gradeNotes[affixSummary.qualityGrade],
    affixSummary,
  };
}
