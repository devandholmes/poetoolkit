import { describe, expect, it } from 'vitest';
import { GggDynamicRateLimiter } from '../market/rate-limiter.js';
import {
  buildSearchableStashItemText,
  buildTabRowMapFromPublicSlots,
  evaluateRegexAgainstStash,
  mergePublicTabOrder,
  mergeStashTabOrder,
  parseAccountNameFromPoeHtml,
  parseAccountNameFromPoeProfileUrl,
  parseImportedStashSnapshotJson,
  parseTabOrderInput,
  resolveStashTabRowIndex,
  Trade2PublicStashProvider,
  type IndexedStashItem,
} from './indexer.js';

function makeHeaders(record: Record<string, string> = {}) {
  const lower = new Map(Object.entries(record).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    get(name: string) {
      return lower.get(name.toLowerCase()) ?? null;
    },
  };
}

describe('Stash Indexer & Cross-Tab Regex Evaluator', () => {
  it('reconstructs PoE 2 tooltip-faithful searchable text from Trade2 items', () => {
    expect(buildSearchableStashItemText(undefined)).toBe('');

    const text = buildSearchableStashItemText({
      rarity: 'Rare',
      name: 'Blighted Crucible',
      typeLine: 'Waystone (Tier 15)',
      baseType: 'Waystone',
      ilvl: 82,
      corrupted: true,
      note: '~b/o 5 exalted',
      properties: [
        { name: '[Waystone] Tier:', values: [['15', 0]] },
        { name: 'Unidentified' },
      ],
      enchantMods: ['10% increased Monster Pack Size'],
      runeMods: ['20% increased Physical Damage'],
      implicitMods: ['Area has increased [Rarity|Rarity]'],
      fracturedMods: ['+80 to maximum Life'],
      explicitMods: [
        { description: 'Area contains patches of [Burning Ground|Burning Ground]' },
        'Monsters deal 25% of Damage as Extra Cold Damage',
        { description: '' },
      ],
      desecratedMods: ['Area is Desecrated'],
    });

    expect(text).toContain('Rarity: Rare');
    expect(text).toContain('Blighted Crucible');
    expect(text).toContain('Waystone (Tier 15)');
    expect(text).toContain('Waystone Tier: 15');
    expect(text).toContain('Item Level: 82');
    expect(text).toContain('Area contains patches of Burning Ground');
    expect(text).toContain('Corrupted');
    expect(text).toContain('~b/o 5 exalted');
  });

  it('parses and merges right-side stash tab orders while preserving repeated non-public placeholders', () => {
    const parsed = parseTabOrderInput('Cur, Gem, -, -, private, 1, 2, 1, Trade1');
    expect(parsed).toEqual(['Cur', 'Gem', '-', '-', '-', '1', '2', 'Trade1']);

    const merged = mergeStashTabOrder(['Cur', '-', 'Q1'], ['q1', 'Map', 'Uniq', '']);
    expect(merged).toEqual(['Cur', '-', 'Q1', 'Map', 'Uniq']);

    // Regression: public tab "Trade1" behind 19 non-public tabs resolves to Row 20 (index 19), NEVER Row 0!
    expect(resolveStashTabRowIndex('Trade1', [], { Trade1: 19 })).toEqual({
      index: 19,
      canonicalName: 'Trade1',
    });
    // tabRowMap overrides stale index-0 tabOrder
    expect(resolveStashTabRowIndex('trade1', ['Trade1'], { Trade1: 19 })).toEqual({
      index: 19,
      canonicalName: 'Trade1',
    });
    // Non-public placeholders `-` shift public tabs down accurately without being matchable
    expect(resolveStashTabRowIndex('Trade1', ['-', '-', '-', 'Trade1'])).toEqual({
      index: 3,
      canonicalName: 'Trade1',
    });
    // Unmapped public tab returns null (never assumes index 0!)
    expect(resolveStashTabRowIndex('Trade1', [])).toBeNull();
    expect(resolveStashTabRowIndex('', ['Trade1'])).toBeNull();

    // Public vs Non-Public row selector: sorted Public rows zip 1-to-1 with ordered Public tabs
    expect(
      buildTabRowMapFromPublicSlots([22, 19, 20, 19, -1], ['Trade1', 'Q1', 'Q2', 'q1', '']),
    ).toEqual({
      Trade1: 19,
      Q1: 20,
      Q2: 22,
    });
    expect(mergePublicTabOrder(['Trade1', 'Q1'], ['q1', 'Q2', 'Map', ''])).toEqual([
      'Trade1',
      'Q1',
      'Q2',
      'Map',
    ]);
    expect(
      resolveStashTabRowIndex('Q2', [], undefined, {
        publicRowIndices: [19, 20, 22],
        publicTabOrder: ['Trade1', 'Q1', 'Q2'],
      }),
    ).toEqual({ index: 22, canonicalName: 'Q2' });
  });

  it('evaluates regex across tabs, maps visible/scrolled/unmapped rows, and returns empty when not found', () => {
    const items: IndexedStashItem[] = [
      {
        id: '1',
        tabName: 'Map',
        name: 'Safe Waystone',
        baseType: 'Waystone (Tier 15)',
        rarity: 'Rare',
        searchableText: 'Rarity: Rare\nSafe Waystone\nWaystone (Tier 15)\nWaystone Tier: 15\n+80% Item Rarity',
      },
      {
        id: '2',
        tabName: 'Map',
        name: 'Burning Waystone',
        baseType: 'Waystone (Tier 15)',
        rarity: 'Rare',
        searchableText:
          'Rarity: Rare\nBurning Waystone\nWaystone (Tier 15)\nWaystone Tier: 15\nArea contains patches of Burning Ground',
      },
      {
        id: '3',
        tabName: 'q1',
        name: 'Spirit Sceptre',
        baseType: 'Rattling Sceptre',
        rarity: 'Rare',
        searchableText: 'Rarity: Rare\nSpirit Sceptre\nRattling Sceptre\nSpirit: 165\n+30% Movement Speed',
      },
      {
        id: '4',
        tabName: 'DumpExtra',
        name: 'Rattling Sceptre',
        baseType: 'Rattling Sceptre',
        rarity: 'Magic',
        searchableText: 'Rarity: Magic\nRattling Sceptre\nSpirit: 120',
      },
    ];

    const tabOrder = ['Cur', 'Gem', 'Aug', 'Q1', 'Map'];

    // Blank regex or empty stash returns 0 matches (overlay displays nothing!)
    expect(evaluateRegexAgainstStash('', items, tabOrder).totalMatches).toBe(0);
    expect(evaluateRegexAgainstStash('"spirit"', [], tabOrder).totalMatches).toBe(0);

    // Invalid regex returns syntax error and 0 matches
    const bad = evaluateRegexAgainstStash('"[broken("', items, tabOrder);
    expect(bad.totalMatches).toBe(0);
    expect(bad.error).toBeDefined();

    // Non-matching item returns 0 matches (displays nothing!)
    const none = evaluateRegexAgainstStash('"headhunter"', items, tabOrder);
    expect(none.totalMatches).toBe(0);
    expect(none.matchingTabs).toEqual([]);
    expect(none.unmappedMatchingTabs).toEqual([]);

    // Waystone safe regex matches only Safe Waystone in Map tab (row 4)
    const wsEval = evaluateRegexAgainstStash('"!burning" "tier: 15"', items, tabOrder);
    expect(wsEval.totalMatches).toBe(1);
    expect(wsEval.matchingTabs).toEqual([
      {
        tabName: 'Map',
        tabIndex: 4,
        visibleRowIndex: 4,
        matchCount: 1,
        sampleItems: ['Safe Waystone (Waystone (Tier 15))'],
      },
    ]);

    // Spirit query matches mapped tab Q1 (case-insensitive) AND unmapped tab DumpExtra
    const spiritEval = evaluateRegexAgainstStash('"spirit"', items, tabOrder, {
      scrollOffset: 0,
      maxVisibleRows: 26,
    });
    expect(spiritEval.totalMatches).toBe(2);
    expect(spiritEval.matchingTabs[0]).toMatchObject({
      tabName: 'Q1',
      tabIndex: 3,
      visibleRowIndex: 3,
      matchCount: 1,
    });
    expect(spiritEval.unmappedMatchingTabs[0]).toMatchObject({
      tabName: 'DumpExtra',
      tabIndex: -1,
      visibleRowIndex: null,
      matchCount: 1,
      sampleItems: ['Rattling Sceptre'],
    });

    // When scrolled down past Q1, visibleRowIndex becomes null cleanly
    const scrolled = evaluateRegexAgainstStash('"spirit"', items, tabOrder, {
      scrollOffset: 4,
      maxVisibleRows: 2,
    });
    expect(scrolled.matchingTabs[0].visibleRowIndex).toBeNull();

    // Regression: when tabOrder is empty and tabRowMap pins "Trade1" at Row 20 (index 19),
    // Trade1 points at visibleRowIndex 19 (accounting for 19 non-public tabs above it),
    // and unmapped public tabs stay in unmappedMatchingTabs instead of pointing at Row 0!
    const trade1Item: IndexedStashItem = {
      id: 'f1',
      tabName: 'Trade1',
      name: 'Rattling Sceptre',
      baseType: 'Rattling Sceptre',
      rarity: 'Rare',
      searchableText: 'Rarity: Rare\nRattling Sceptre\nSpirit: 180',
    };
    const unpinnedTrade1 = evaluateRegexAgainstStash('"spirit"', [trade1Item], []);
    expect(unpinnedTrade1.matchingTabs).toEqual([]);
    expect(unpinnedTrade1.unmappedMatchingTabs[0]).toMatchObject({
      tabName: 'Trade1',
      tabIndex: -1,
      visibleRowIndex: null,
      matchCount: 1,
    });

    const pinnedTrade1 = evaluateRegexAgainstStash('"spirit"', [trade1Item], [], {
      tabRowMap: { Trade1: 19 },
      maxVisibleRows: 26,
    });
    expect(pinnedTrade1.unmappedMatchingTabs).toEqual([]);
    expect(pinnedTrade1.matchingTabs[0]).toMatchObject({
      tabName: 'Trade1',
      tabIndex: 19,
      visibleRowIndex: 19,
      matchCount: 1,
    });

    // Multi-public-tab placement using Public/Non-Public row toggles (`publicRowIndices` + `publicTabOrder`)
    const q2Item: IndexedStashItem = {
      id: 'q2_1',
      tabName: 'Q2',
      name: 'Spirit Amulet',
      baseType: 'Stellar Amulet',
      rarity: 'Rare',
      searchableText: 'Rarity: Rare\nStellar Amulet\n+42 to Spirit',
    };
    const multiPublicEval = evaluateRegexAgainstStash('"spirit"', [trade1Item, q2Item], [], {
      publicRowIndices: [19, 20, 21],
      publicTabOrder: ['Trade1', 'Q1', 'Q2'],
      maxVisibleRows: 26,
    });
    expect(multiPublicEval.matchingTabs.map((t) => [t.tabName, t.visibleRowIndex])).toEqual([
      ['Trade1', 19],
      ['Q2', 21],
    ]);
  });

  it('parses imported local JSON snapshots in both items[] and tabs[] formats', () => {
    const fromItems = parseImportedStashSnapshotJson(
      JSON.stringify({
        accountName: 'Exile#1234',
        league: 'Conquerors of Wraeclast',
        items: [
          {
            id: 'a1',
            tabName: 'Q1',
            name: 'Doom Bow',
            baseType: 'Dualstring Bow',
            rarity: 'Rare',
            itemLevel: 81,
            mods: ['150% increased Physical Damage'],
          },
          { tabName: 'EmptyTab', name: '', baseType: '' },
        ],
      }),
    );
    expect(fromItems.source).toBe('local-snapshot');
    expect(fromItems.items).toHaveLength(1);
    expect(fromItems.tabs).toEqual(['Q1']);
    expect(fromItems.items[0].searchableText).toContain('150% increased Physical Damage');

    const fromTabs = parseImportedStashSnapshotJson(
      JSON.stringify({
        tabs: [
          {
            name: 'Uniq',
            items: [
              {
                name: 'Ingenuity',
                typeLine: 'Utility Belt',
                rarity: 'Unique',
                explicitMods: ['75% increased bonuses gained from Equipped Rings'],
              },
            ],
          },
        ],
      }),
      'Standard',
    );
    expect(fromTabs.league).toBe('Standard');
    expect(fromTabs.tabs).toEqual(['Uniq']);
    expect(fromTabs.items[0].name).toBe('Ingenuity');

    expect(() => parseImportedStashSnapshotJson(JSON.stringify({ invalid: true }))).toThrow(
      'JSON must contain',
    );
  });

  it('syncs public stash tabs in batches via Trade2PublicStashProvider and handles API errors cleanly', async () => {
    const fastLimiter = new GggDynamicRateLimiter({ safetyBufferMs: 0 });
    const ids = Array.from({ length: 12 }, (_, i) => `id_${i}`);

    const provider = new Trade2PublicStashProvider(async (url) => {
      if (url.includes('/api/trade2/search/poe2/')) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({ id: 'qid_acc', result: ids, total: 25 }),
          text: async () => '',
        };
      }
      if (url.includes('/api/trade2/fetch/')) {
        const chunkIds = url.split('/fetch/')[1].split('?')[0].split(',');
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({
            result: chunkIds.map((cid, idx) => ({
              id: cid,
              listing: {
                stash: { name: idx % 2 === 0 ? 'Q1' : 'Map', x: idx, y: 0 },
                price: idx === 0 ? { amount: 2, currency: 'divine' } : undefined,
              },
              item: {
                name: `Item ${cid}`,
                typeLine: 'Rattling Sceptre',
                baseType: 'Rattling Sceptre',
                rarity: 'Rare',
                ilvl: 80,
                explicitMods: ['+30% to Fire Resistance'],
              },
            })),
          }),
          text: async () => '',
        };
      }
      return { ok: false, status: 404, headers: makeHeaders({}), json: async () => ({}), text: async () => '' };
    }, fastLimiter);

    // Happy path with multi-pass discovery (totalReported > primaryIds -> triggers extra asc/category passes!)
    let searchPassCount = 0;
    const multiPassProvider = new Trade2PublicStashProvider(async (url, init) => {
      if (url.includes('/api/trade2/search/poe2/')) {
        searchPassCount += 1;
        const body = String(init?.body ?? '');
        if (body.includes('"indexed":"asc"')) {
          return {
            ok: true,
            status: 200,
            headers: makeHeaders({}),
            json: async () => ({ id: 'qid_asc', result: ['old_tab_item_1', 'id_0'], total: 25 }),
            text: async () => '',
          };
        }
        if (body.includes('"category"')) {
          return {
            ok: true,
            status: 200,
            headers: makeHeaders({}),
            json: async () => ({ id: 'qid_cat', result: ['cat_item_1'], total: 1 }),
            text: async () => '',
          };
        }
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({ id: 'qid_acc', result: ids, total: 25 }),
          text: async () => '',
        };
      }
      if (url.includes('/api/trade2/fetch/')) {
        const chunkIds = url.split('/fetch/')[1].split('?')[0].split(',');
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({
            result: chunkIds.map((cid, idx) => ({
              id: cid,
              listing: {
                stash: {
                  name: cid.startsWith('old_')
                    ? 'Q2'
                    : cid.startsWith('cat_')
                      ? 'Map'
                      : idx % 2 === 0
                        ? 'Trade1'
                        : 'Q1',
                  x: idx,
                  y: 0,
                },
                price: idx === 0 ? { amount: 2, currency: 'divine' } : undefined,
              },
              item: {
                name: `Item ${cid}`,
                typeLine: 'Rattling Sceptre',
                baseType: 'Rattling Sceptre',
                rarity: 'Rare',
                ilvl: 80,
                explicitMods: ['+30% to Fire Resistance'],
              },
            })),
          }),
          text: async () => '',
        };
      }
      return { ok: false, status: 404, headers: makeHeaders({}), json: async () => ({}), text: async () => '' };
    }, new GggDynamicRateLimiter({ safetyBufferMs: 0 }));

    // Blank account returns validation error without HTTP
    const blankRes = await provider.syncStash({ accountName: '   ', league: 'Standard' });
    expect(blankRes.error).toContain('Account Name');

    // Happy path with multi-pass discovery finding Trade1, Q1, Q2, and Map across >primaryIds total
    const snap = await multiPassProvider.syncStash({
      accountName: 'Exile#1234',
      league: 'Conquerors of Wraeclast',
      maxItems: 20,
    });
    expect(snap.source).toBe('trade2-public');
    expect(snap.items).toHaveLength(14); // 12 primary + 1 asc (id_0 deduped!) + 1 category
    expect(snap.tabs).toEqual(['Trade1', 'Q1', 'Q2', 'Map']);
    expect(snap.truncated).toBe(true);
    expect(snap.items[0].priceText).toBe('2 divine');
    expect(searchPassCount).toBeGreaterThan(2);
    expect(multiPassProvider.getRateLimitSnapshot().isThrottled).toBe(false);

    // Empty result set
    const emptyProvider = new Trade2PublicStashProvider(async () => ({
      ok: true,
      status: 200,
      headers: makeHeaders({}),
      json: async () => ({ id: 'empty', result: [], total: 0 }),
      text: async () => '',
    }));
    const emptySnap = await emptyProvider.syncStash({ accountName: 'Empty#0001', league: 'Standard' });
    expect(emptySnap.items).toEqual([]);
    expect(emptySnap.error).toBeUndefined();

    // 403 auth, 429 rate-limit, 500 error, network throw
    const authProvider = new Trade2PublicStashProvider(async () => ({
      ok: false,
      status: 403,
      headers: makeHeaders({}),
      json: async () => ({}),
      text: async () => 'Forbidden',
    }));
    expect(
      (await authProvider.syncStash({ accountName: 'A#1', league: 'Standard' })).requiresBrowserAuth,
    ).toBe(true);

    const rateProvider = new Trade2PublicStashProvider(async () => ({
      ok: false,
      status: 429,
      headers: makeHeaders({}),
      json: async () => ({}),
      text: async () => '',
    }));
    expect((await rateProvider.syncStash({ accountName: 'A#1', league: 'Standard' })).error).toContain(
      'rate limit',
    );

    const errProvider = new Trade2PublicStashProvider(async () => ({
      ok: false,
      status: 500,
      headers: makeHeaders({}),
      json: async () => ({}),
      text: async () => 'Internal Error',
    }));
    expect((await errProvider.syncStash({ accountName: 'A#1', league: 'Standard' })).error).toContain(
      'HTTP 500',
    );

    // Partial sync: first batch succeeds, second batch fails -> returns partial items cleanly
    let fetchAttempt = 0;
    const partialProvider = new Trade2PublicStashProvider(async (url) => {
      if (url.includes('/search/')) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({ id: 'q_part', result: ids, total: 12 }),
          text: async () => '',
        };
      }
      fetchAttempt += 1;
      if (fetchAttempt === 1) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({
            result: [{ id: 'x1', listing: { stash: { name: 'Q1' } }, item: { typeLine: 'Bow' } }],
          }),
          text: async () => '',
        };
      }
      return { ok: false, status: 502, headers: makeHeaders({}), json: async () => ({}), text: async () => '' };
    }, new GggDynamicRateLimiter({ safetyBufferMs: 0 }));

    const partial = await partialProvider.syncStash({ accountName: 'A#1', league: 'Standard' });
    expect(partial.items).toHaveLength(1);
    expect(partial.truncated).toBe(true);
    expect(partial.error).toContain('Partial sync');

    // First fetch batch failure -> clean error
    const firstFetchFail = new Trade2PublicStashProvider(async (url) => {
      if (url.includes('/search/')) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({ id: 'q_fail', result: ['id_0'], total: 1 }),
          text: async () => '',
        };
      }
      return { ok: false, status: 503, headers: makeHeaders({}), json: async () => ({}), text: async () => '' };
    });
    expect(
      (await firstFetchFail.syncStash({ accountName: 'A#1', league: 'Standard' })).error,
    ).toContain('HTTP 503');

    const throwProvider = new Trade2PublicStashProvider(async () => {
      throw new Error('offline');
    });
    expect((await throwProvider.syncStash({ accountName: 'A#1', league: 'Standard' })).error).toBe(
      'offline',
    );
  });

  it('extracts AccountName#1234 from official pathofexile.com profile URLs and HTML headers', () => {
    expect(
      parseAccountNameFromPoeProfileUrl('https://www.pathofexile.com/account/view-profile/ExileHero-4821'),
    ).toBe('ExileHero#4821');
    expect(
      parseAccountNameFromPoeProfileUrl('https://www.pathofexile.com/account/view-profile/Exile%239999'),
    ).toBe('Exile#9999');
    expect(
      parseAccountNameFromPoeProfileUrl('https://www.pathofexile.com/account/view-profile/LegacyName'),
    ).toBe('LegacyName');
    expect(parseAccountNameFromPoeProfileUrl('https://www.pathofexile.com/login')).toBeNull();

    // Header .profile-link with href + discriminator span
    expect(
      parseAccountNameFromPoeHtml(
        '<span class="profile-link"><a href="/account/view-profile/ShadowPoE-1234">ShadowPoE<span class="discriminator">#1234</span></a></span>',
      ),
    ).toBe('ShadowPoE#1234');

    // Header .profile-link without href
    expect(
      parseAccountNameFromPoeHtml(
        '<span class="profile-link">PlainExile<span class="discriminator">#5678</span></span>',
      ),
    ).toBe('PlainExile#5678');

    // loggedInStatus href fallback
    expect(
      parseAccountNameFromPoeHtml(
        '<div id="loggedInStatus"><a href="/account/view-profile/WitchOne-7777">Profile</a></div>',
      ),
    ).toBe('WitchOne#7777');

    // Embedded JSON fallbacks
    expect(parseAccountNameFromPoeHtml('{"accountName":"MonkTwo#0420"}')).toBe('MonkTwo#0420');
    expect(parseAccountNameFromPoeHtml('{"name":"MercThree","discriminator":"3141"}')).toBe(
      'MercThree#3141',
    );
    expect(parseAccountNameFromPoeHtml('<html><body>Log in</body></html>')).toBeNull();
    expect(parseAccountNameFromPoeHtml('')).toBeNull();
  });
});
