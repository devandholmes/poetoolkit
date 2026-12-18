import { describe, expect, it } from 'vitest';
import {
  buildMinNumberRegex,
  POE2_REGEX_MAX_LENGTH,
  testPoE2RegexMatch,
} from './compiler.js';
import {
  DEFAULT_STARTER_REGEX_PRESETS,
  detectPoE2VendorNpcFromLogLine,
  isPoE2VendorHubZone,
} from './vendor.js';
import { searchCodex } from '../codex/catalog.js';
import { validateSingleActionChatCommand } from '../tos/guardrails.js';
import { AppSettingsSchema, BUILTIN_TOOL_MODULES } from '../modules/manifest.js';
import { POE2_SAMPLE_ITEMS } from '../item-parser/samples.js';

describe('Regex Engine & Stash/Vendor Matching', () => {
  it('evaluates Waystone exclusions, inclusions, empty strings, and invalid regex diagnostics', () => {
    const sampleWs = POE2_SAMPLE_ITEMS.find((s) => s.id === 'waystone-t15')!.clipboardText;
    const safeRegex = '"!rning g|mporal|a chaos" "tier: 1[56]"';

    expect(testPoE2RegexMatch(safeRegex, sampleWs).matched).toBe(false);

    const safeWs = sampleWs
      .replace('Area contains patches of Burning Ground', '')
      .replace('Players are Cursed with Temporal Chains', '')
      .replace('Monsters deal 28% of Damage as Extra Chaos Damage', '');
    expect(testPoE2RegexMatch(safeRegex, safeWs).matched).toBe(true);

    expect(testPoE2RegexMatch('', 'anything').matched).toBe(true);
    expect(testPoE2RegexMatch('"" "!"', 'anything').matched).toBe(true);
    expect(testPoE2RegexMatch('"[invalid("', 'abc').error).toBeDefined();
  });

  it('generates working numeric threshold regexes across single, double, and triple digits', () => {
    expect(buildMinNumberRegex(0)).toBe('\\d+');
    expect(new RegExp(`^${buildMinNumberRegex(5, 8)}$`).test('7')).toBe(true);
    expect(new RegExp(`^${buildMinNumberRegex(5, 8)}$`).test('4')).toBe(false);
    expect(new RegExp(`^${buildMinNumberRegex(5, 50)}$`).test('12')).toBe(true);

    const ge30 = new RegExp(`^${buildMinNumberRegex(30, 99)}$`);
    expect(ge30.test('29')).toBe(false);
    expect(ge30.test('30')).toBe(true);
    expect(ge30.test('99')).toBe(true);

    const ge85 = new RegExp(`^${buildMinNumberRegex(85, 99)}$`);
    expect(ge85.test('84')).toBe(false);
    expect(ge85.test('92')).toBe(true);

    const ge90 = new RegExp(`^${buildMinNumberRegex(90, 99)}$`);
    expect(ge90.test('95')).toBe(true);

    const ge100 = new RegExp(`^${buildMinNumberRegex(100, 299)}$`);
    expect(ge100.test('99')).toBe(false);
    expect(ge100.test('145')).toBe(true);

    const ge125 = new RegExp(`^${buildMinNumberRegex(125, 299)}$`);
    expect(ge125.test('124')).toBe(false);
    expect(ge125.test('125')).toBe(true);
    expect(ge125.test('210')).toBe(true);
  });
});

describe('Codex Search, ToS Guardrails & Manifest', () => {
  it('ranks exact, prefix, substring, tag, multi-word, and quest/boss/guide matches cleanly', () => {
    expect(searchCodex('Divine Orb', { league: 'Standard' })[0].score).toBe(120);
    expect(searchCodex('Omen of', { league: 'Standard', category: 'Omen' }).length).toBeGreaterThan(2);
    expect(searchCodex('whittling', { league: 'Standard' })[0].name).toBe('Omen of Whittling');
    expect(searchCodex('stat stack', { league: 'Standard' }).length).toBeGreaterThan(0);
    expect(searchCodex('salvage', { league: 'Standard' })[0].category).toBe('Quest & Bonus');
    expect(searchCodex('zzzznonexistent', { league: 'Standard' }).length).toBe(0);
    expect(searchCodex('6-link', { league: 'Standard' })[0].name).toBe("Perfect Jeweller's Orb");

    const spiritQuest = searchCodex('act 1 spirit', { league: 'Conquerors of Wraeclast' })[0];
    expect(spiritQuest.name).toContain('King in the Mists');
    expect(spiritQuest.guideSteps?.length).toBeGreaterThan(2);
    expect(spiritQuest.links.tradeSearchUrl).toBeUndefined();
    expect(spiritQuest.links.maxrollSearchUrl).toContain('maxroll.gg');
    expect(spiritQuest.links.mobalyticsSearchUrl).toContain('mobalytics.gg');

    const geonor = searchCodex('Count Geonor', { league: 'Conquerors of Wraeclast', category: 'Boss' })[0];
    expect(geonor.name).toContain('Count Geonor');
    expect(geonor.location).toContain('Ogham Manor');

    const breachGuide = searchCodex('reforging bench', { league: 'Standard', category: 'Guide & Mechanic' });
    expect(breachGuide.length).toBeGreaterThan(0);

    const divineWithPrice = searchCodex('Divine Orb', {
      league: 'Standard',
      priceLookup: (name) =>
        name === 'Divine Orb'
          ? { name, exaltedValue: 115, divineValue: 1, category: 'Currency' }
          : undefined,
    })[0];
    expect(divineWithPrice.price?.exaltedValue).toBe(115);
    expect(divineWithPrice.links.tradeSearchUrl).toContain('Divine%20Orb');

    const allBrowse = searchCodex('', { league: 'Standard', limit: 100 });
    expect(allBrowse[0].category).toBe('Quest & Bonus');
    expect(allBrowse.some((r) => r.category === 'Boss')).toBe(true);
    expect(allBrowse.some((r) => r.category === 'Guide & Mechanic')).toBe(true);
    expect(allBrowse.some((r) => r.category === 'Currency')).toBe(true);
  });

  it('enforces GGG ToS 1-action-per-input rules', () => {
    expect(validateSingleActionChatCommand('').allowed).toBe(false);
    expect(validateSingleActionChatCommand('a'.repeat(251)).allowed).toBe(false);
    expect(validateSingleActionChatCommand('/hideout').allowed).toBe(true);
    expect(validateSingleActionChatCommand('/invite ExileName').allowed).toBe(true);
    expect(validateSingleActionChatCommand('ty ss').allowed).toBe(true);
    expect(validateSingleActionChatCommand('/hideout\n/remaining').allowed).toBe(false);
    expect(validateSingleActionChatCommand('/unknownmacro').allowed).toBe(false);
  });

  it('validates default settings schema and 3-pillar module registry', () => {
    const parsed = AppSettingsSchema.parse({});
    expect(parsed.league).toBe('Conquerors of Wraeclast');
    expect(parsed.autoDetectLeague).toBe(true);
    expect(parsed.preferredBrowserId).toBe('system-default');
    expect(parsed.hotkeys.priceCheck).toBe('Ctrl+D');
    expect(parsed.hotkeys.openSettings).toBe('Shift+F10');
    expect(parsed.panelLayouts['price-check'].anchor).toBe('right-of-cursor');
    expect(parsed.panelLayouts['regex-builder'].anchor).toBe('right-of-stash');
    expect(parsed.stashSearch.showOverlayArrows).toBe(true);
    expect(parsed.stashSearch.autoSyncOnStartup).toBe(true);
    expect(parsed.stashSearch.rail.arrowSide).toBe('right');
    expect(parsed.stashSearch.rail.maxVisibleRows).toBe(28);
    expect(parsed.vendorAutomation.autoShowTownPresetBar).toBe(true);
    expect(parsed.vendorAutomation.autoOpenOnVendorDialogue).toBe(true);
    expect(parsed.updates.autoCheckOnStartup).toBe(true);
    expect(parsed.updates.githubRepo).toBe('edwardyliu/poetoolkit');
    expect(BUILTIN_TOOL_MODULES.map((m) => m.id)).toEqual([
      'price-check',
      'regex-builder',
      'item-lookup',
      'pob',
      'settings',
    ]);
  });

  it('detects PoE 2 vendor hubs, NPC vendor dialogue lines, and valid starter presets', () => {
    expect(isPoE2VendorHubZone('Clearfell Encampment')).toBe(true);
    expect(isPoE2VendorHubZone('The Ardura Caravan')).toBe(true);
    expect(isPoE2VendorHubZone('Ziggurat Refuge')).toBe(true);
    expect(isPoE2VendorHubZone("Exile's Hideout")).toBe(true);
    expect(isPoE2VendorHubZone('Ogham Manor')).toBe(false);
    expect(isPoE2VendorHubZone('')).toBe(false);
    expect(isPoE2VendorHubZone(null)).toBe(false);

    expect(
      detectPoE2VendorNpcFromLogLine(
        '2026/12/14 19:00:00 100 abc [INFO Client 1] Renly: Need some steel?',
      ),
    ).toBe('Renly');
    expect(
      detectPoE2VendorNpcFromLogLine(
        '2026/12/14 19:00:00 100 abc [INFO Client 1] Beira of the Rotten Pack: Sleep in ice.',
      ),
    ).toBeNull();
    expect(
      detectPoE2VendorNpcFromLogLine(
        '2026/12/14 19:00:00 100 abc [INFO Client 1] #GlobalPlayer: Renly is great',
      ),
    ).toBeNull();

    expect(DEFAULT_STARTER_REGEX_PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const preset of DEFAULT_STARTER_REGEX_PRESETS) {
      expect(preset.regex.length).toBeLessThanOrEqual(POE2_REGEX_MAX_LENGTH);
      expect(testPoE2RegexMatch(preset.regex, 'sample').error).toBeUndefined();
    }
  });
});
