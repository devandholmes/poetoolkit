import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePoE2Item, POE2_SAMPLE_ITEMS } from '@poetoolkit/core';
import { createTestContext, economySnapshot, type TestContext } from '../testing/fake-context.js';
import {
  enrichParsedItem,
  ensureStaticRegistriesLoaded,
  hydrateServicesFromSqlite,
  refreshAndCacheEconomy,
} from './economy.js';

vi.mock('electron', () => import('../testing/electron-mock.js'));

let t: TestContext;
beforeEach(async () => {
  t = await createTestContext();
});
afterEach(() => t.cleanup());

describe('economy services', () => {
  it('caches poe.ninja snapshots but not fallbacks', async () => {
    await refreshAndCacheEconomy(t.ctx, 'Standard');
    expect(t.ctx.localDb.getCachedApi('economy:standard')).not.toBeNull();

    t.services.economy.refresh.mockResolvedValueOnce(economySnapshot('Hardcore', 'fallback'));
    await refreshAndCacheEconomy(t.ctx, 'Hardcore');
    expect(t.ctx.localDb.getCachedApi('economy:hardcore')).toBeNull();
  });

  it('hydrates services and the league list from SQLite', () => {
    expect(hydrateServicesFromSqlite(t.ctx, 'Standard')).toEqual({
      economyFresh: false,
      itemsFresh: false,
      statsFresh: false,
    });

    t.ctx.localDb.setCachedApi('economy:standard', 'economy', { snapshot: {}, entries: [] }, 60_000);
    t.ctx.localDb.setCachedApi('trade2:items', 'trade-static', [{ type: 'Ring', groupId: 'r' }], 60_000);
    t.ctx.localDb.setCachedApi('trade2:stats', 'trade-static', [{ id: 's' }], 60_000);
    t.ctx.localDb.setCachedApi('trade2:leagues', 'trade-static', ['Standard', 'Hardcore'], 60_000);
    t.services.economy.hydrateCache.mockReturnValueOnce(true);
    t.services.trade.hydrateItemRegistryCache.mockReturnValueOnce(1);
    t.services.trade.hydrateStatDictionaryCache.mockReturnValueOnce(1);

    expect(hydrateServicesFromSqlite(t.ctx, 'Standard')).toEqual({
      economyFresh: true,
      itemsFresh: true,
      statsFresh: true,
    });
    expect(t.ctx.state.availableLeagues).toEqual(['Standard', 'Hardcore']);
  });

  it('loads empty Trade2 registries and caches them', async () => {
    t.services.trade.loadItemRegistry.mockResolvedValueOnce(5);
    t.services.trade.loadStatDictionary.mockResolvedValueOnce(0);
    await ensureStaticRegistriesLoaded(t.ctx);
    expect(t.ctx.localDb.getCachedApi('trade2:items')).toEqual([{ type: 'Ring', groupId: 'rings' }]);
    expect(t.ctx.localDb.getCachedApi('trade2:stats')).toBeNull();

    t.services.trade.getKnownBaseTypes.mockReturnValue(['Ring']);
    t.services.trade.exportStatDictionaryCache.mockReturnValue([{ id: 's' }]);
    await ensureStaticRegistriesLoaded(t.ctx);
    expect(t.services.trade.loadItemRegistry).toHaveBeenCalledTimes(1);
    await ensureStaticRegistriesLoaded(t.ctx, true);
    expect(t.services.trade.loadItemRegistry).toHaveBeenCalledTimes(2);
  });

  it('enriches a parsed item with its canonical base, stat IDs, and links', async () => {
    expect(await enrichParsedItem(t.ctx, null)).toEqual({ item: null, matchedStatIds: {} });

    const item = parsePoE2Item(POE2_SAMPLE_ITEMS[0].clipboardText)!;
    t.services.trade.resolveCanonicalBaseType.mockReturnValueOnce({ baseType: 'Canonical Bow' });
    t.services.trade.matchTradeStat.mockReturnValue({ id: 'explicit.stat_1' } as never);
    const res = await enrichParsedItem(t.ctx, item);
    expect(res.item?.baseType).toBe('Canonical Bow');
    expect(Object.values(res.matchedStatIds)).toContain('explicit.stat_1');
    expect(res.links).toBeDefined();
    expect(res.estimate).toBeDefined();
  });
});
