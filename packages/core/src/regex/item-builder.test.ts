import { describe, expect, it } from 'vitest';
import { testPoE2RegexMatch } from './compiler.js';
import {
  compileItemSearchRegex,
  getStatsForSelectedBases,
  inferSlotFromBaseName,
  POE2_ITEM_STATS_CATALOG,
  searchPoE2BaseItems,
  suggestItemPresetName,
} from './item-builder.js';

describe('Item & Stat Regex Builder', () => {
  it('infers item slots across all PoE 2 base categories and searches curated + official bases', () => {
    expect(inferSlotFromBaseName('Rattling Sceptre')).toBe('sceptre');
    expect(inferSlotFromBaseName('Expert Lizardscale Boots')).toBe('boots');
    expect(inferSlotFromBaseName('Expert Dualstring Bow')).toBe('bow');
    expect(inferSlotFromBaseName('Expert Attuned Wand')).toBe('caster');
    expect(inferSlotFromBaseName('Expert Gothic Quarterstaff')).toBe('weapon');
    expect(inferSlotFromBaseName('Breach Ring')).toBe('jewellery');
    expect(inferSlotFromBaseName('Expert Waxed Jacket')).toBe('armour');
    expect(inferSlotFromBaseName('Waystone (Tier 15)')).toBe('waystone');
    expect(inferSlotFromBaseName('Breach Precursor Tablet')).toBe('tablet');
    expect(inferSlotFromBaseName('Mystery Orb')).toBe('all');
    expect(inferSlotFromBaseName('')).toBe('all');

    const defaultBases = searchPoE2BaseItems('', [], 6);
    expect(defaultBases).toHaveLength(6);

    const sceptres = searchPoE2BaseItems('rattling', ['Expert Rattling Sceptre', 'Rattling Sceptre', '']);
    expect(sceptres[0].name).toBe('Rattling Sceptre');
    expect(sceptres.some((s) => s.name === 'Expert Rattling Sceptre')).toBe(true);

    // Hint matching (e.g., searching "astramentis" finds Stellar Amulet!)
    const hintHits = searchPoE2BaseItems('astramentis');
    expect(hintHits[0].name).toBe('Stellar Amulet');
  });

  it('surfaces slot-recommended stats first and supports stat filtering', () => {
    const forBoots = getStatsForSelectedBases(['Any Boots']);
    expect(forBoots.recommended.some((s) => s.id === 'stat-move-speed')).toBe(true);
    expect(forBoots.other.some((s) => s.id === 'stat-ws-burning')).toBe(true);

    const forSceptre = getStatsForSelectedBases(['Rattling Sceptre'], 'minion');
    expect(forSceptre.recommended.some((s) => s.id === 'stat-minion-skills')).toBe(true);

    const noBase = getStatsForSelectedBases([]);
    expect(noBase.recommended).toEqual([]);
    expect(noBase.other.length).toBeGreaterThan(20);
  });

  it('compiles base items (OR) + stats with optional >= min numeric thresholds + exclusions cleanly', () => {
    // Rattling Sceptre OR Omen Sceptre WITH Spirit >= 120 AND +2 Minion Skills
    const sceptreRes = compileItemSearchRegex({
      baseItems: ['Rattling Sceptre', 'Omen Sceptre'],
      selectedStats: [
        { statId: 'stat-spirit', minValue: 120, intent: 'include' },
        { statId: 'stat-minion-skills', minValue: 2, intent: 'include' },
        { statId: 'stat-corrupted', intent: 'exclude' },
      ],
      includeMode: 'and',
    });

    expect(sceptreRes.status).toBe('ok');
    expect(sceptreRes.regex).toContain('"!corrup"');
    expect(sceptreRes.regex).toContain('"rattling sceptre|omen sceptre"');

    const matchingSceptre = `Rarity: Rare
Doom Sceptre
Rattling Sceptre
Spirit: 145
+3 to Level of all Minion Skills`;
    expect(testPoE2RegexMatch(sceptreRes.regex, matchingSceptre).matched).toBe(true);

    const lowSpiritSceptre = `Rarity: Rare
Weak Sceptre
Rattling Sceptre
Spirit: 100
+3 to Level of all Minion Skills`;
    expect(testPoE2RegexMatch(sceptreRes.regex, lowSpiritSceptre).matched).toBe(false);

    const corruptedSceptre = `${matchingSceptre}\nCorrupted`;
    expect(testPoE2RegexMatch(sceptreRes.regex, corruptedSceptre).matched).toBe(false);

    // Boots with Movement Speed >= 25% OR Maximum Life >= 80 + custom terms
    const bootsRes = compileItemSearchRegex({
      baseItems: ['Any Boots'],
      selectedStats: [
        { statId: 'stat-move-speed', minValue: 25, intent: 'include' },
        { statId: 'stat-max-life', minValue: 80, intent: 'include' },
        { statId: 'unknown-stat-id', intent: 'include' },
      ],
      customIncludes: ['energy shield'],
      customExcludes: ['mirrored'],
      includeMode: 'or',
    });
    expect(bootsRes.regex).toContain('"!mirrored"');
    expect(
      testPoE2RegexMatch(
        bootsRes.regex,
        'Rarity: Magic\nExpert Lizardscale Boots\n30% increased Movement Speed',
      ).matched,
    ).toBe(true);
    expect(
      testPoE2RegexMatch(
        bootsRes.regex,
        'Rarity: Magic\nExpert Lizardscale Boots\n15% increased Movement Speed',
      ).matched,
    ).toBe(false);

    // Warning and overflow states
    expect(
      compileItemSearchRegex({
        baseItems: [],
        selectedStats: [],
        customIncludes: ['a'.repeat(220)],
      }).status,
    ).toBe('warning');
    expect(
      compileItemSearchRegex({
        baseItems: [],
        selectedStats: [],
        customIncludes: ['a'.repeat(260)],
      }).status,
    ).toBe('overflow');

    // Auto-generated human-friendly preset names
    expect(
      suggestItemPresetName(
        ['Rattling Sceptre'],
        [
          { statId: 'stat-spirit', minValue: 120, intent: 'include' },
          { statId: 'stat-corrupted', intent: 'exclude' },
        ],
      ),
    ).toContain('Rattling Sceptre');
    expect(suggestItemPresetName(['Any Boots'], [])).toBe('Boots');
    expect(suggestItemPresetName([], [], ['dualstring'])).toBe('dualstring');
    expect(suggestItemPresetName([], [])).toBe('Custom Search Preset');

    // Verify every numeric stat template in the catalog compiles to a syntactically valid PoE 2 regex
    for (const stat of POE2_ITEM_STATS_CATALOG) {
      if (stat.supportsMin) {
        const res = compileItemSearchRegex({
          baseItems: [],
          selectedStats: [{ statId: stat.id, minValue: 25, intent: 'include' }],
        });
        expect(res.regex.length).toBeGreaterThan(0);
        expect(testPoE2RegexMatch(res.regex, 'sample text').error).toBeUndefined();
      }
    }
  });
});
