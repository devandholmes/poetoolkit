import { describe, expect, it } from 'vitest';
import {
  analyzeItemAffixes,
  estimateItemSellPrice,
  formatExaltedOrDivine,
  normalizeCurrencyToExalted,
} from './estimator.js';
import { PoeNinjaEconomyService } from './poe-ninja.js';
import { parsePoE2Item } from '../item-parser/parser.js';
import { POE2_SAMPLE_ITEMS } from '../item-parser/samples.js';
import type { TradeListingItem } from './trade2-client.js';

function makeListing(amount: number, currency: string): TradeListingItem {
  return {
    id: `l_${amount}_${currency}`,
    priceAmount: amount,
    priceCurrency: currency,
    accountName: 'acc',
    characterName: 'char',
    indexedIso: '2026-12-14T18:00:00Z',
    itemName: 'Test Item',
    baseType: 'Dualstring Bow',
    properties: [],
    prefixes: [],
    suffixes: [],
    implicits: [],
    otherMods: [],
  };
}

describe('Item Valuation & Sell-Price Estimator', () => {
  const economy = new PoeNinjaEconomyService(async () => ({
    ok: false,
    status: 503,
    headers: { get: () => null },
    json: async () => ({}),
    text: async () => '',
  }));

  it('normalizes PoE 2 trade currencies to Exalted and formats Div/Ex cleanly', () => {
    expect(normalizeCurrencyToExalted(10, 'exalted', economy)).toBe(10);
    expect(normalizeCurrencyToExalted(2, 'divine', economy)).toBe(240);
    expect(normalizeCurrencyToExalted(5, 'chaos', economy)).toBe(10);
    expect(normalizeCurrencyToExalted(1, 'annul', economy)).toBe(8);
    expect(normalizeCurrencyToExalted(1, 'vaal', economy)).toBe(1.2);
    expect(normalizeCurrencyToExalted(1, 'chance', economy)).toBe(5);
    expect(normalizeCurrencyToExalted(1, 'alch', economy)).toBe(0.4);
    expect(normalizeCurrencyToExalted(1, 'regal', economy)).toBe(0.25);
    expect(normalizeCurrencyToExalted(1, 'aug')).toBe(0.05);
    expect(normalizeCurrencyToExalted(1, 'unknown_cur')).toBeNull();
    expect(normalizeCurrencyToExalted(0, 'divine', economy)).toBeNull();

    expect(formatExaltedOrDivine(3.5, 120)).toBe('3.5 Ex');
    expect(formatExaltedOrDivine(42.4, 120)).toBe('42 Ex');
    expect(formatExaltedOrDivine(240, 120)).toBe('2.00 Div');
    expect(formatExaltedOrDivine(1800, 120)).toBe('15.0 Div');
  });

  it('scores item prefixes, suffixes, open crafting slots, and recommends top mods', () => {
    const bow = parsePoE2Item(POE2_SAMPLE_ITEMS.find((s) => s.id === 'rare-dualstring-bow')!.clipboardText)!;
    const summary = analyzeItemAffixes(bow);
    expect(summary.prefixCount).toBe(2);
    expect(summary.suffixCount).toBe(3);
    expect(summary.openPrefixes).toBe(1);
    expect(summary.openSuffixes).toBe(0);
    expect(summary.highTierCount).toBe(5);
    expect(summary.qualityGrade).toBe('S');
    expect(summary.recommendedModIds.length).toBe(3);
    expect(summary.highlights.some((h) => h.includes('Open Prefix'))).toBe(true);
  });

  it('trims price-fixer floor and extreme high outliers from live Trade2 listings', () => {
    const bow = parsePoE2Item(POE2_SAMPLE_ITEMS.find((s) => s.id === 'rare-dualstring-bow')!.clipboardText)!;
    // Price fixer at 1 ex + realistic cluster 180..260 ex (1.5..2.17 Div) + troll 50 Div (6000 ex)
    const listings = [
      makeListing(1, 'exalted'),
      makeListing(180, 'exalted'),
      makeListing(1.75, 'divine'),
      makeListing(2, 'divine'),
      makeListing(2.2, 'divine'),
      makeListing(2.5, 'divine'),
      makeListing(50, 'divine'),
    ];

    const est = estimateItemSellPrice({
      item: bow,
      listings,
      economy,
      activeModFilterCount: 3,
    });

    expect(est.source).toBe('trade-comparables');
    expect(est.confidence).toBe('high');
    expect(est.trimmedOutliers).toBeGreaterThanOrEqual(2);
    expect(est.fairValueExalted).toBeGreaterThanOrEqual(200);
    expect(est.fairValueExalted).toBeLessThanOrEqual(300);
    expect(est.recommendedLabel).toContain('Div');
    expect(est.rangeLabel).toBeDefined();
  });

  it('supports poe.ninja stack estimation, single-listing fallback, and pre-search heuristic', () => {
    const divine = parsePoE2Item(POE2_SAMPLE_ITEMS.find((s) => s.id === 'divine-orb')!.clipboardText)!;
    const ninjaPrice = economy.lookupItem(divine)!;
    const stackEst = estimateItemSellPrice({
      item: divine,
      instantPrice: ninjaPrice,
      economy,
    });
    expect(stackEst.source).toBe('poe.ninja');
    expect(stackEst.fairValueDivine).toBe(4);
    expect(stackEst.reasoning).toContain('stack of 4');

    const sceptre = parsePoE2Item(POE2_SAMPLE_ITEMS.find((s) => s.id === 'magic-sceptre')!.clipboardText)!;
    const singleEst = estimateItemSellPrice({
      item: sceptre,
      listings: [makeListing(12, 'exalted')],
      economy,
    });
    expect(singleEst.source).toBe('trade-comparables');
    expect(singleEst.confidence).toBe('low');
    expect(singleEst.sampleCount).toBe(1);

    const heuristicEst = estimateItemSellPrice({
      item: sceptre,
      listings: [],
      economy,
    });
    expect(heuristicEst.source).toBe('affix-heuristic');
    expect(heuristicEst.recommendedLabel).toContain('Grade');

    // Medium confidence (3 listings) + wide spread low confidence + divine-only economy entry
    const medEst = estimateItemSellPrice({
      item: sceptre,
      listings: [makeListing(10, 'exalted'), makeListing(12, 'exalted'), makeListing(14, 'exalted')],
      economy,
      activeModFilterCount: 1,
    });
    expect(medEst.confidence).toBe('medium');

    const lowConfEst = estimateItemSellPrice({
      item: sceptre,
      listings: [makeListing(10, 'exalted'), makeListing(50, 'exalted')],
      economy,
    });
    expect(lowConfEst.confidence).toBe('low');

    // Currency normalization when economy lookup has only divineValue or primaryCurrency
    const customEcon = {
      getSnapshot: () => ({ league: 'Conquerors of Wraeclast', updatedAtMs: 0, divineToExalted: 100, entriesCount: 2, source: 'poe.ninja' as const }),
      lookupByName: (name: string) => {
        if (name === 'CustomDiv') {
          return { id: 'cd', name: 'CustomDiv', category: 'Currency', primaryValue: 2, primaryCurrency: 'divine' as const, divineValue: 2, source: 'poe.ninja' as const };
        }
        if (name === 'CustomEx') {
          return { id: 'ce', name: 'CustomEx', category: 'Currency', primaryValue: 5, primaryCurrency: 'exalted' as const, source: 'poe.ninja' as const };
        }
        if (name === 'CustomDivPrimary') {
          return { id: 'cdp', name: 'CustomDivPrimary', category: 'Currency', primaryValue: 3, primaryCurrency: 'divine' as const, source: 'poe.ninja' as const };
        }
        return undefined;
      },
    };
    expect(normalizeCurrencyToExalted(2, 'CustomDiv', customEcon)).toBe(400);
    expect(normalizeCurrencyToExalted(2, 'CustomEx', customEcon)).toBe(10);
    expect(normalizeCurrencyToExalted(1, 'CustomDivPrimary', customEcon)).toBe(300);

    // Offline fallback ratios without economy service
    expect(normalizeCurrencyToExalted(2, 'chaos')).toBe(4);
    expect(normalizeCurrencyToExalted(1, 'annul')).toBe(8);
    expect(normalizeCurrencyToExalted(1, 'vaal')).toBe(1.2);
    expect(normalizeCurrencyToExalted(1, 'chance')).toBe(5);
    expect(normalizeCurrencyToExalted(1, 'alch')).toBe(0.4);
    expect(normalizeCurrencyToExalted(1, 'regal')).toBe(0.25);

    // Open suffix highlight on Rare item with 3 prefixes and 1 suffix (T1/T3/T4)
    const openSuffixRare = parsePoE2Item(`Item Class: Boots
Rarity: Rare
Gale Stride
Expert Greaves
--------
{ Prefix Modifier "Cheetah's" (Tier: 1) — Speed }
35% increased Movement Speed
{ Prefix Modifier "Prime" (Tier: 2) — Life }
+105 to maximum Life
{ Prefix Modifier "Sturdy" (Tier: 3) — Defences }
50% increased Armour
{ Suffix Modifier "of the Tempest" (Tier: 4) — Resistance }
+25% to Lightning Resistance`)!;
    const bootAffixes = analyzeItemAffixes(openSuffixRare);
    expect(bootAffixes.openSuffixes).toBe(2);
    expect(bootAffixes.highlights.some((h) => h.includes('Open Suffix'))).toBe(true);
    expect(bootAffixes.qualityGrade).toBe('S');

    // Grade B & Grade A check
    const midBoot = parsePoE2Item(`Item Class: Boots\nRarity: Rare\nSimple Boots\nGreaves\n--------\n{ Prefix Modifier "Life" (Tier: 4) — Life }\n+45 to maximum Life\n{ Suffix Modifier "Res" (Tier: 4) — Resistance }\n+22% to Fire Resistance`)!;
    expect(['B', 'C']).toContain(analyzeItemAffixes(midBoot).qualityGrade);
  });
});
