import { describe, expect, it } from 'vitest';
import { GggDynamicRateLimiter } from './rate-limiter.js';
import { stripPoeMarkup, Trade2Client } from './trade2-client.js';
import { parsePoE2Item } from '../item-parser/parser.js';
import { POE2_SAMPLE_ITEMS } from '../item-parser/samples.js';
import {
  buildCraftOfExile2Url,
  buildLinksForItem,
  buildMaxrollGuideSearchUrl,
  buildMobalyticsGuideSearchUrl,
  buildPoe2DbSearchUrl,
  buildPoe2DbUrl,
  buildPoe2WikiSearchUrl,
  buildPoe2WikiUrl,
  buildPoeNinjaUrl,
  buildTrade2BrowserUrl,
} from './urls.js';

function makeHeaders(record: Record<string, string>) {
  const lower = new Map(Object.entries(record).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    get(name: string) {
      return lower.get(name.toLowerCase()) ?? null;
    },
  };
}

describe('GggDynamicRateLimiter', () => {
  it('parses GGG X-Rate-Limit headers, active penalties, gentle pacing, and window decay', async () => {
    const limiter = new GggDynamicRateLimiter({ safetyBufferMs: 100 });
    const now = 100_000;

    // Gentle pacing when 1 hit remains (4 of 5)
    limiter.updateFromHeaders(
      makeHeaders({
        'X-Rate-Limit-Policy': 'trade-search',
        'X-Rate-Limit-Rules': 'Ip',
        'X-Rate-Limit-Ip': '5:10:60',
        'X-Rate-Limit-Ip-State': '4:10:0',
      }),
      200,
      now,
    );
    expect(limiter.computeWaitMs(now)).toBe(1000);

    // Exhausted window (5 of 5)
    limiter.updateFromHeaders(
      makeHeaders({
        'X-Rate-Limit-Policy': 'trade-search',
        'X-Rate-Limit-Rules': 'Ip',
        'X-Rate-Limit-Ip': '5:10:60,15:60:300',
        'X-Rate-Limit-Ip-State': '5:10:0,5:60:0',
      }),
      200,
      now,
    );
    expect(limiter.computeWaitMs(now)).toBe(2100);

    // Active penalty from server
    limiter.updateFromHeaders(
      makeHeaders({
        'X-Rate-Limit-Ip': '5:10:60',
        'X-Rate-Limit-Ip-State': '6:10:30',
      }),
      200,
      now,
    );
    expect(limiter.computeWaitMs(now)).toBe(30_100);

    // After period expires, decayed hits return to 0
    const decayed = limiter.getSnapshot(now + 120_000);
    expect(decayed.isThrottled).toBe(false);
    expect(decayed.windows.every((w) => w.currentHits === 0)).toBe(true);

    // schedule() runs serialized tasks cleanly
    const immediate = new GggDynamicRateLimiter({ safetyBufferMs: 0 });
    const val = await immediate.schedule(async () => 42);
    expect(val).toBe(42);
  });

  it('honors Retry-After on HTTP 429', () => {
    const limiter = new GggDynamicRateLimiter({ safetyBufferMs: 100 });
    const now = 50_000;

    limiter.updateFromHeaders(makeHeaders({ 'Retry-After': '12' }), 429, now);
    expect(limiter.computeWaitMs(now)).toBe(12_100);
  });
});

describe('Trade2Client & URLs', () => {
  it('loads stat dictionary, matches mods, executes full live search + fetch, and caches 90s', async () => {
    let searchCalls = 0;
    const mockFetch = async (url: string) => {
      if (url.includes('/api/trade2/data/stats')) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({
            result: [
              {
                id: 'explicit',
                label: 'Explicit',
                entries: [
                  {
                    id: 'explicit.stat_1509134228',
                    text: '#% increased Physical Damage',
                    type: 'explicit',
                  },
                ],
              },
            ],
          }),
          text: async () => '',
        };
      }
      if (url.includes('/api/trade2/search/poe2/')) {
        searchCalls += 1;
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({
            'X-Rate-Limit-Rules': 'Ip',
            'X-Rate-Limit-Ip': '5:10:60',
            'X-Rate-Limit-Ip-State': '1:10:0',
          }),
          json: async () => ({ id: 'q12345', result: ['itemA'], total: 42 }),
          text: async () => '',
        };
      }
      if (url.includes('/api/trade2/fetch/itemA')) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({
            result: [
              {
                id: 'itemA',
                listing: {
                  indexed: '2026-12-14T18:00:00Z',
                  whisper: '@Seller Hi I would like to buy your Bow',
                  price: { amount: 5, currency: 'divine' },
                  account: { name: 'Acc1', lastCharacterName: 'RangerOne' },
                },
                item: {
                  name: 'Doom Volley',
                  typeLine: 'Dualstring Bow',
                  baseType: 'Dualstring Bow',
                  rarity: 'Rare',
                  ilvl: 81,
                  corrupted: false,
                  sockets: [{ group: 0 }, { group: 0 }],
                  properties: [{ name: '[Spirit]', values: [['128', 1]] }],
                  implicitMods: ['Bow Attacks fire an additional Arrow'],
                  explicitMods: [
                    {
                      description: '162% increased [Physical|Physical] Damage',
                      domain: 'explicit',
                      mods: [{ name: 'Tyrannical', tier: 'P2', magnitudes: [{ min: '155', max: '169' }] }],
                    },
                    {
                      description: '24% increased [Attack Speed|Attack Speed]',
                      domain: 'explicit',
                      mods: [{ name: 'of Celebration', tier: 'S1', magnitudes: [{ min: '23', max: '25' }] }],
                    },
                    { description: '' },
                  ],
                  enchantMods: ['10% increased Skill Speed'],
                  fracturedMods: ['+100 to maximum Life'],
                  runeMods: ['40% increased Physical Damage'],
                },
              },
            ],
          }),
          text: async () => '',
        };
      }
      if (url.includes('/api/trade2/data/leagues')) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({
            result: [
              { id: 'Conquerors of Wraeclast', realm: 'poe2', text: 'Conquerors of Wraeclast' },
              { id: 'Standard', realm: 'poe2', text: 'Standard' },
            ],
          }),
          text: async () => '',
        };
      }
      return { ok: false, status: 404, headers: makeHeaders({}), json: async () => ({}), text: async () => '' };
    };

    const client = new Trade2Client(mockFetch);
    const bow = parsePoE2Item(POE2_SAMPLE_ITEMS[0].clipboardText)!;
    const physMod = bow.mods.find((m) => m.affixName === 'Tyrannical')!;

    const first = await client.search({
      league: 'Standard',
      item: bow,
      includeItemLevel: true,
      includeRarity: true,
      includeBaseType: true,
      corrupted: 'no',
      modFilters: [{ modId: physMod.id, enabled: true, min: 150, max: 180 }],
    });

    expect(first.total).toBe(42);
    expect(first.fromCache).toBe(false);
    expect(first.queryId).toBe('q12345');
    expect(first.listings[0].priceAmount).toBe(5);
    expect(first.listings[0].characterName).toBe('RangerOne');
    expect(first.listings[0].prefixes[0]).toMatchObject({
      tier: 'P2',
      affixName: 'Tyrannical',
      text: '162% increased Physical Damage',
      rangeText: '155–169',
    });
    expect(first.listings[0].suffixes[0]).toMatchObject({
      tier: 'S1',
      affixName: 'of Celebration',
      text: '24% increased Attack Speed',
    });
    expect(first.listings[0].implicits[0].text).toBe('Bow Attacks fire an additional Arrow');
    expect(first.listings[0].otherMods.map((m) => m.origin)).toEqual(['fractured', 'enchant', 'rune']);
    expect(first.listings[0].properties[0]).toEqual({ name: 'Spirit', value: '128' });
    expect(first.browserUrl).toContain('/q12345');

    const leagues = await client.fetchLeagues();
    expect(leagues[0].id).toBe('Conquerors of Wraeclast');
    expect(stripPoeMarkup('28% increased [Spirit|Spirit]')).toBe('28% increased Spirit');

    // Second identical search hits 90s cache
    const second = await client.search({
      league: 'Standard',
      item: bow,
      includeItemLevel: true,
      includeRarity: true,
      includeBaseType: true,
      corrupted: 'no',
      modFilters: [{ modId: physMod.id, enabled: true, min: 150, max: 180 }],
    });
    expect(second.fromCache).toBe(true);
    expect(searchCalls).toBe(1);
    expect(client.getRateLimitSnapshot().windows.length).toBe(1);
  });

  it('handles 403 auth, 429 rate-limit, 500 error, empty results, fetch error, and network throw', async () => {
    const item = parsePoE2Item(POE2_SAMPLE_ITEMS[1].clipboardText)!;

    const client403 = new Trade2Client(async () => ({
      ok: false, status: 403, headers: makeHeaders({}), json: async () => ({}), text: async () => 'Forbidden',
    }));
    expect((await client403.search({ league: 'Standard', item })).requiresBrowserAuth).toBe(true);

    const client429 = new Trade2Client(async (url) => {
      if (url.includes('/api/trade2/data/items')) {
        return { ok: true, status: 200, headers: makeHeaders({}), json: async () => ({ result: [] }), text: async () => '' };
      }
      return {
        ok: false, status: 429, headers: makeHeaders({ 'Retry-After': '5' }), json: async () => ({}), text: async () => '',
      };
    });
    expect((await client429.search({ league: 'Standard', item })).error).toContain('rate limit');

    const client500 = new Trade2Client(async () => ({
      ok: false, status: 500, headers: makeHeaders({}), json: async () => ({}), text: async () => 'Oops',
    }));
    expect((await client500.search({ league: 'Standard', item })).error).toContain('HTTP 500');

    const clientEmpty = new Trade2Client(async () => ({
      ok: true, status: 200, headers: makeHeaders({}), json: async () => ({ id: 'empty1', result: [], total: 0 }), text: async () => '',
    }));
    const emptyRes = await clientEmpty.search({ league: 'Standard', item, corrupted: 'yes', onlineOnly: false });
    expect(emptyRes.total).toBe(0);
    expect(emptyRes.listings).toEqual([]);

    const clientFetchFail = new Trade2Client(async (url) => {
      if (url.includes('/search/')) {
        return { ok: true, status: 200, headers: makeHeaders({}), json: async () => ({ id: 'q2', result: ['a'], total: 1 }), text: async () => '' };
      }
      return { ok: false, status: 502, headers: makeHeaders({}), json: async () => ({}), text: async () => '' };
    });
    expect((await clientFetchFail.search({ league: 'Standard', item })).error).toContain('HTTP 502');

    const clientThrow = new Trade2Client(async () => {
      throw new Error('Offline');
    });
    expect((await clientThrow.search({ league: 'Standard', item })).error).toBe('Offline');
    expect(await clientThrow.loadStatDictionary()).toBe(0);

    // Verify stat matching across implicit, enchant, rune, fractured origins + Waystone/Currency payloads
    const multiStatClient = new Trade2Client(async () => ({
      ok: true,
      status: 200,
      headers: makeHeaders({}),
      json: async () => ({
        result: [
          {
            id: 'all',
            label: 'All',
            entries: [
              { id: 'implicit.s1', text: 'Bow Attacks fire an additional Arrow', type: 'implicit' },
              { id: 'enchant.s2', text: '#% increased Skill Speed', type: 'enchant' },
              { id: 'rune.s3', text: '#% increased Physical Damage', type: 'rune' },
              { id: 'fractured.s4', text: '+# to maximum Life', type: 'fractured' },
            ],
          },
        ],
      }),
      text: async () => '',
    }));
    expect(await multiStatClient.loadStatDictionary()).toBe(4);
    expect(await multiStatClient.loadStatDictionary()).toBe(4); // hits cached branch

    const bow = parsePoE2Item(POE2_SAMPLE_ITEMS[0].clipboardText)!;
    const implicitMod = bow.mods.find((m) => m.origin === 'implicit')!;
    const runeMod = bow.mods.find((m) => m.origin === 'rune')!;
    expect(multiStatClient.matchTradeStat(implicitMod)?.id).toBe('implicit.s1');
    expect(multiStatClient.matchTradeStat(runeMod)?.id).toBe('rune.s3');
    expect(
      multiStatClient.matchTradeStat({
        ...runeMod,
        origin: 'enchant',
        template: '#% increased Skill Speed',
      })?.id,
    ).toBe('enchant.s2');
    expect(
      multiStatClient.matchTradeStat({
        ...runeMod,
        origin: 'fractured',
        template: '# to maximum Life',
      })?.id,
    ).toBe('fractured.s4');

    const ws = parsePoE2Item(POE2_SAMPLE_ITEMS.find((s) => s.id === 'waystone-t15')!.clipboardText)!;
    const wsPayload = multiStatClient.buildQueryPayload({ league: 'Standard', item: ws });
    expect(JSON.stringify(wsPayload)).toContain('map_tier');
    expect(JSON.stringify(wsPayload)).toContain('map_filters');

    const cur = parsePoE2Item(POE2_SAMPLE_ITEMS.find((s) => s.id === 'divine-orb')!.clipboardText)!;
    const curPayload = multiStatClient.buildQueryPayload({ league: 'Standard', item: cur });
    expect(JSON.stringify(curPayload)).toContain('Divine Orb');
  });

  it('resolves Magic/Superior base types via /api/trade2/data/items and falls back to Trade2 category for unknown bases', async () => {
    const registryClient = new Trade2Client(async (url) => {
      if (url.includes('/api/trade2/data/items')) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({
            result: [
              {
                id: 'weapon',
                entries: [
                  { type: 'Rattling Sceptre' },
                  { type: 'Sceptre' },
                  { type: 'Dualstring Bow' },
                ],
              },
            ],
          }),
          text: async () => '',
        };
      }
      return { ok: false, status: 404, headers: makeHeaders({}), json: async () => ({}), text: async () => '' };
    });

    expect(await registryClient.loadItemRegistry()).toBe(3);
    expect(await registryClient.loadItemRegistry()).toBe(3); // cached
    expect(registryClient.getKnownBaseTypes()).toContain('Rattling Sceptre');

    // Plain Ctrl+C Magic item with non-possessive prefix ("Heavy Rattling Sceptre")
    const plainHeavyMagic = parsePoE2Item(`Item Class: Sceptres
Rarity: Magic
Heavy Rattling Sceptre
--------
Spirit: 100
--------
Minions deal 30% increased Damage`)!;

    const resolved = registryClient.resolveCanonicalBaseType(plainHeavyMagic);
    expect(resolved).toEqual({
      baseType: 'Rattling Sceptre',
      verified: true,
      category: 'weapon.sceptre',
    });

    const payload = registryClient.buildQueryPayload({
      league: 'Standard',
      item: plainHeavyMagic,
      includeBaseType: true,
      includeRarity: true,
    }) as { query: Record<string, unknown> };

    expect(payload.query.type).toBe('Rattling Sceptre');
    expect(payload.query.status).toEqual({ option: 'available' });
    expect(JSON.stringify(payload)).toContain('"nonunique"');

    // When Exact Base is unchecked OR base is unknown to Trade2, emit category filter instead of invalid query.type!
    const unknownBase = parsePoE2Item(`Item Class: Sceptres
Rarity: Magic
BrandNewUnreleased SceptreBase
--------
Spirit: 100`)!;
    const fallbackPayload = registryClient.buildQueryPayload({
      league: 'Standard',
      item: unknownBase,
      includeBaseType: true,
    }) as { query: Record<string, unknown> };
    expect(fallbackPayload.query.type).toBeUndefined();
    expect(JSON.stringify(fallbackPayload)).toContain('weapon.sceptre');

    // Verify PoE2DB & Wiki URLs target the base item ("Rattling Sceptre") and NOT "Taskmaster's Rattling Sceptre"
    const magicSceptre = parsePoE2Item(POE2_SAMPLE_ITEMS.find((s) => s.id === 'magic-sceptre')!.clipboardText)!;
    const magicLinks = buildLinksForItem(magicSceptre, 'Standard');
    expect(magicLinks.poe2dbUrl).toBe('https://poe2db.tw/us/Rattling_Sceptre');
    expect(magicLinks.poe2WikiUrl).toBe('https://www.poe2wiki.net/wiki/Rattling_Sceptre');

    // Concurrent loadItemRegistry deduplication & non-ok/throw resilience + unknown itemClass resolution
    let itemFetchCount = 0;
    const dedupClient = new Trade2Client(async () => {
      itemFetchCount += 1;
      return {
        ok: true,
        status: 200,
        headers: makeHeaders({}),
        json: async () => ({
          result: [{ id: 'weapon', entries: [{ type: 'Rattling Sceptre' }, { type: '' }] }],
        }),
        text: async () => '',
      };
    });
    const [c1, c2] = await Promise.all([dedupClient.loadItemRegistry(), dedupClient.loadItemRegistry()]);
    expect(c1).toBe(1);
    expect(c2).toBe(1);
    expect(itemFetchCount).toBe(1);

    const unknownClassItem = parsePoE2Item(`Item Class: UnknownClass\nRarity: Magic\nHeavy Rattling Sceptre\n--------\nSpirit: 50`)!;
    expect(dedupClient.resolveCanonicalBaseType(unknownClassItem).baseType).toBe('Rattling Sceptre');

    const failRegistry = new Trade2Client(async () => ({
      ok: false, status: 500, headers: makeHeaders({}), json: async () => ({}), text: async () => '',
    }));
    expect(await failRegistry.loadItemRegistry()).toBe(0);
    expect(await failRegistry.fetchLeagues()).toEqual([]);

    const throwLeagues = new Trade2Client(async () => {
      throw new Error('network down');
    });
    expect(await throwLeagues.fetchLeagues()).toEqual([]);
  });

  it('builds valid external links across all helper variants', () => {
    const unique = parsePoE2Item(POE2_SAMPLE_ITEMS[1].clipboardText)!;
    const links = buildLinksForItem(unique, 'Standard');
    expect(links.poe2dbUrl).toBe('https://poe2db.tw/us/Ingenuity');
    expect(links.poe2WikiUrl).toBe('https://www.poe2wiki.net/wiki/Ingenuity');
    expect(links.tradeSearchUrl).toContain('pathofexile.com/trade2/search/poe2/Standard');

    const rareBow = parsePoE2Item(POE2_SAMPLE_ITEMS[0].clipboardText)!;
    const rareLinks = buildLinksForItem(rareBow, 'Standard', { query: {} }, 'liveId9');
    expect(rareLinks.poe2dbUrl).toBe('https://poe2db.tw/us/Dualstring_Bow');
    expect(rareLinks.tradeSearchUrl).toContain('/liveId9');

    expect(buildTrade2BrowserUrl('Standard')).toBe('https://www.pathofexile.com/trade2/search/poe2/Standard');
    expect(buildTrade2BrowserUrl('Standard', { term: 'Divine Orb' })).toContain('Divine%20Orb');
    expect(buildPoe2DbUrl('')).toBe('https://poe2db.tw/us/');
    expect(buildPoe2DbSearchUrl('Waystone')).toBe('https://poe2db.tw/us/search?q=Waystone');
    expect(buildPoe2WikiUrl('')).toBe('https://www.poe2wiki.net/wiki/Path_of_Exile_2_Wiki');
    expect(buildPoe2WikiSearchUrl('')).toBe('https://www.poe2wiki.net/wiki/Path_of_Exile_2_Wiki');
    expect(buildPoe2WikiSearchUrl('Venom Draught')).toBe(
      'https://www.poe2wiki.net/w/index.php?search=Venom%20Draught',
    );
    expect(buildMaxrollGuideSearchUrl('')).toBe('https://maxroll.gg/poe2');
    expect(buildMaxrollGuideSearchUrl('Act 2 Boss')).toContain('site%3Amaxroll.gg%2Fpoe2');
    expect(buildMobalyticsGuideSearchUrl('')).toBe('https://mobalytics.gg/poe-2/guides');
    expect(buildMobalyticsGuideSearchUrl('Arbiter of Ash')).toContain('site%3Amobalytics.gg%2Fpoe-2');
    expect(buildCraftOfExile2Url()).toBe('https://www.craftofexile.com/?game=poe2');
    expect(buildPoeNinjaUrl('Dawn of the Hunt')).toContain('dawn-of-the-hunt');
    expect(buildPoeNinjaUrl('Standard', 'Divine Orb')).toContain('name=Divine%20Orb');
  });

  it('exports and hydrates item registry and stat dictionary caches with zero network calls', () => {
    const client = new Trade2Client(async () => {
      throw new Error('Should not hit network during cache hydration');
    });

    expect(client.hydrateItemRegistryCache([])).toBe(0);
    expect(client.hydrateStatDictionaryCache([])).toBe(0);

    const itemCount = client.hydrateItemRegistryCache([
      { type: 'Rattling Sceptre', groupId: 'sceptre' },
      { type: 'Rattling Sceptre', groupId: 'sceptre' }, // duplicate ignored
      { type: 'Dualstring Bow', groupId: 'bow' },
      { type: '', groupId: 'invalid' },
    ]);
    expect(itemCount).toBe(2);
    expect(client.getKnownBaseTypes()).toContain('Rattling Sceptre');
    expect(client.exportItemRegistryCache()).toHaveLength(2);

    const statCount = client.hydrateStatDictionaryCache([
      {
        id: 'explicit.stat_1509134228',
        text: '#% increased Physical Damage',
        type: 'explicit',
        normalizedTemplate: '#% increased physical damage',
      },
      {
        id: 'implicit.stat_123',
        text: 'Grants Skill: Level # Skeletal Warrior',
        type: 'implicit',
        normalizedTemplate: '',
      },
      {
        id: '',
        text: '',
        type: 'explicit',
        normalizedTemplate: '',
      },
    ]);
    expect(statCount).toBe(2);
    const exportedStats = client.exportStatDictionaryCache();
    expect(exportedStats).toHaveLength(2);

    const bow = parsePoE2Item(POE2_SAMPLE_ITEMS[0].clipboardText)!;
    const physMod = bow.mods.find((m) => m.template.includes('Physical Damage'))!;
    expect(client.matchTradeStat(physMod)?.id).toBe('explicit.stat_1509134228');
  });
});
