import { describe, expect, it } from 'vitest';
import { PoeNinjaEconomyService, type FetchLike } from './poe-ninja.js';
import { parsePoE2Item } from '../item-parser/parser.js';
import { POE2_SAMPLE_ITEMS } from '../item-parser/samples.js';

function makeRes(ok: boolean, status: number, body: unknown) {
  return {
    ok,
    status,
    headers: { get: () => null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

describe('PoeNinjaEconomyService', () => {
  it('seeds fallback entries immediately and searches/matches currencies and uniques', () => {
    const svc = new PoeNinjaEconomyService(async () => makeRes(false, 503, {}));
    const snap = svc.getSnapshot();
    expect(snap.source).toBe('fallback');
    expect(snap.entriesCount).toBeGreaterThan(5);

    const divine = svc.lookupByName('Divine Orb');
    expect(divine?.primaryCurrency).toBe('divine');
    expect(svc.lookupByName('')).toBeUndefined();

    const bow = parsePoE2Item(POE2_SAMPLE_ITEMS[0].clipboardText)!;
    expect(svc.lookupItem(bow)).toBeUndefined(); // Rare items skip instant cache

    const unique = parsePoE2Item(POE2_SAMPLE_ITEMS[1].clipboardText)!;
    expect(svc.lookupItem(unique)?.name).toBe('Ingenuity');

    expect(svc.searchEntries('').length).toBeGreaterThan(0);
    expect(svc.searchEntries('divine')[0].name).toBe('Divine Orb');
  });

  it('ingests live poe.ninja exchange and stash item overviews', async () => {
    const fetcher: FetchLike = async (url) => {
      if (url.includes('/exchange/current/overview') && url.includes('type=Currency')) {
        return makeRes(true, 200, {
          core: { primary: 'exalted', rates: { divine: 0.008 } },
          items: [
            { id: 'divine', name: 'Divine Orb', image: 'https://cdn/div.png' },
            { id: 'chaos', name: 'Chaos Orb', image: 'https://cdn/chaos.png' },
          ],
          lines: [
            { id: 'divine', primaryValue: 125, volumePrimaryValue: 9000, sparkline: { data: [120, 125], totalChange: 4.1 } },
            { id: 'chaos', primaryValue: 2.5, volumePrimaryValue: 4000 },
          ],
        });
      }
      if (url.includes('/stash/current/item/overview') && url.includes('type=UniqueAccessories')) {
        return makeRes(true, 200, {
          lines: [
            {
              id: 42,
              name: 'Astramentis',
              divineValue: 155,
              exaltedValue: 19375,
              sparkline: { data: [150, 155], totalChange: 3.3 },
              listingCount: 18,
            },
            {
              id: 43,
              name: 'Cheap Unique Ring',
              exaltedValue: 12,
            },
            {
              id: 44,
              name: 'Chaos Unique Ring',
              chaosValue: 6,
            },
          ],
        });
      }
      return makeRes(false, 404, {});
    };

    const svc = new PoeNinjaEconomyService(fetcher);
    const snap = await svc.refresh('Dawn of the Hunt');

    expect(snap.source).toBe('poe.ninja');
    expect(snap.league).toBe('Dawn of the Hunt');
    expect(snap.divineToExalted).toBe(125);
    expect(svc.lookupByName('Divine Orb')?.exaltedValue).toBe(125);
    expect(svc.lookupByName('Astramentis')?.primaryCurrency).toBe('divine');
    expect(svc.lookupByName('Cheap Unique Ring')?.primaryCurrency).toBe('exalted');
    expect(svc.lookupByName('Chaos Unique Ring')?.primaryCurrency).toBe('chaos');
  });

  it('handles divine-primary and chaos-primary exchange responses cleanly', async () => {
    const fetcher: FetchLike = async (url) => {
      if (url.includes('type=Currency')) {
        return makeRes(true, 200, {
          core: { primary: 'divine', rates: {} },
          items: [{ id: 'mirror', name: 'Mirror of Kalandra' }],
          lines: [{ id: 'mirror', primaryValue: 900 }],
        });
      }
      if (url.includes('type=Runes')) {
        return makeRes(true, 200, {
          core: { primary: 'chaos', rates: {} },
          items: [{ id: 'iron-rune', name: 'Iron Rune' }],
          lines: [{ id: 'iron-rune', primaryValue: 3 }],
        });
      }
      return makeRes(false, 404, {});
    };

    const svc = new PoeNinjaEconomyService(fetcher);
    const snap = await svc.refresh('');
    expect(snap.league).toBe('Standard');
    expect(svc.lookupByName('Mirror of Kalandra')?.divineValue).toBe(900);
    expect(svc.lookupByName('Iron Rune')?.chaosValue).toBe(3);
    expect(svc.searchEntries('runes').length).toBeGreaterThan(0);
  });

  it('retains fallback snapshot and reports error gracefully when offline', async () => {
    const svc = new PoeNinjaEconomyService(async () => {
      throw new Error('ECONNREFUSED');
    });
    const snap = await svc.refresh('Standard');
    expect(snap.source).toBe('fallback');
    expect(snap.error).toContain('ECONNREFUSED');
  });

  it('exports and hydrates economy snapshots from local SQLite cache', () => {
    const svcA = new PoeNinjaEconomyService(async () => makeRes(false, 503, {}));
    const exported = svcA.exportCache();
    expect(exported.entries.length).toBeGreaterThan(5);

    const svcB = new PoeNinjaEconomyService(async () => {
      throw new Error('Should not fetch');
    });
    expect(svcB.hydrateCache(null as unknown as ReturnType<PoeNinjaEconomyService['exportCache']>)).toBe(false);
    expect(
      svcB.hydrateCache({
        snapshot: {
          league: 'Conquerors of Wraeclast',
          updatedAtMs: 1_700_000_000_000,
          entriesCount: 1,
          divineToExalted: 140,
          source: 'poe.ninja',
        },
        entries: [
          {
            id: 'divine',
            name: 'Divine Orb',
            category: 'Currency',
            primaryValue: 140,
            primaryCurrency: 'exalted',
            exaltedValue: 140,
            divineValue: 1,
          },
        ],
      }),
    ).toBe(true);

    expect(svcB.getSnapshot().league).toBe('Conquerors of Wraeclast');
    expect(svcB.getSnapshot().divineToExalted).toBe(140);
    expect(svcB.lookupByName('Divine Orb')?.exaltedValue).toBe(140);
  });
});
