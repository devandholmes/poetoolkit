/**
 * Economy and item-pricing services: poe.ninja snapshots, the Trade2 static registries, and
 * enrichment of a parsed item with prices, matched stat IDs, and trade links. Every network
 * result is cached in SQLite so restarts are instant and offline-capable.
 *
 * @module
 */
import {
  buildLinksForItem,
  estimateItemSellPrice,
  type EconomyPriceEntry,
  type EconomySnapshot,
  type ParsedItem,
  type TradeStatEntry,
} from '@poetoolkit/core';
import { ECONOMY_CACHE_TTL_MS, TRADE_STATIC_TTL_MS } from '../constants.js';
import type { MainContext } from '../context.js';
import type { ParsedItemResponse } from '../ipc-contract.js';

/** Which SQLite caches were fresh enough to hydrate the services at startup. */
export interface SqliteHydrationResult {
  /** The poe.ninja snapshot for the league was cached. */
  economyFresh: boolean;
  /** The Trade2 item registry (`/data/items`) was cached. */
  itemsFresh: boolean;
  /** The Trade2 stat dictionary (`/data/stats`) was cached. */
  statsFresh: boolean;
}

/**
 * Hydrates poe.ninja, GGG `/data/items`, GGG `/data/stats`, and the league list from SQLite
 * (in under 15 ms) so the app is ready offline and avoids duplicate API requests on restart.
 *
 * @param ctx - Host context.
 * @param league - League whose economy snapshot to load.
 * @returns Which caches were fresh; stale ones are refreshed by the startup tasks.
 */
export function hydrateServicesFromSqlite(ctx: MainContext, league: string): SqliteHydrationResult {
  const { localDb } = ctx;
  const { economy, trade } = ctx.services;
  let economyFresh = false;
  let itemsFresh = false;
  let statsFresh = false;

  const cachedEconomy = localDb.getCachedApi<{
    snapshot: EconomySnapshot;
    entries: EconomyPriceEntry[];
  }>(`economy:${league.toLowerCase()}`);
  if (cachedEconomy && economy.hydrateCache(cachedEconomy)) {
    economyFresh = true;
  }

  const cachedItems = localDb.getCachedApi<Array<{ type: string; groupId: string }>>('trade2:items');
  if (cachedItems && trade.hydrateItemRegistryCache(cachedItems) > 0) {
    itemsFresh = true;
  }

  const cachedStats = localDb.getCachedApi<TradeStatEntry[]>('trade2:stats');
  if (cachedStats && trade.hydrateStatDictionaryCache(cachedStats) > 0) {
    statsFresh = true;
  }

  const cachedLeagues = localDb.getCachedApi<string[]>('trade2:leagues');
  if (cachedLeagues && cachedLeagues.length > 0) {
    ctx.state.availableLeagues = cachedLeagues;
  }

  return { economyFresh, itemsFresh, statsFresh };
}

/**
 * Fetches a fresh poe.ninja snapshot and, when it really came from poe.ninja, caches it.
 *
 * @param ctx - Host context.
 * @param league - League to price.
 * @returns The new snapshot (possibly a fallback when poe.ninja is unreachable).
 */
export async function refreshAndCacheEconomy(
  ctx: MainContext,
  league: string,
): Promise<EconomySnapshot> {
  const economy = ctx.services.economy;
  const snapshot = await economy.refresh(league);
  if (snapshot.source === 'poe.ninja') {
    ctx.localDb.setCachedApi(
      `economy:${league.toLowerCase()}`,
      'economy',
      economy.exportCache(),
      ECONOMY_CACHE_TTL_MS,
    );
  }
  return snapshot;
}

/**
 * Loads the Trade2 item registry and stat dictionary when they are empty (or always when
 * `force`), caching each in SQLite.
 *
 * @param ctx - Host context.
 * @param force - Reload even when already loaded.
 */
export async function ensureStaticRegistriesLoaded(ctx: MainContext, force = false): Promise<void> {
  const { localDb } = ctx;
  const trade = ctx.services.trade;
  if (force || trade.getKnownBaseTypes().length === 0) {
    const count = await trade.loadItemRegistry();
    if (count > 0) {
      localDb.setCachedApi(
        'trade2:items',
        'trade-static',
        trade.exportItemRegistryCache(),
        TRADE_STATIC_TTL_MS,
      );
    }
  }
  if (force || trade.exportStatDictionaryCache().length === 0) {
    const count = await trade.loadStatDictionary();
    if (count > 0) {
      localDb.setCachedApi(
        'trade2:stats',
        'trade-static',
        trade.exportStatDictionaryCache(),
        TRADE_STATIC_TTL_MS,
      );
    }
  }
}

/**
 * Turns a parsed item into the price-check payload: canonical base type, poe.ninja instant
 * price, sell estimate, Trade2 stat IDs for each mod, and external links.
 *
 * @param ctx - Host context.
 * @param item - Parsed item, or `null` when nothing was captured.
 * @returns The enriched item, or `{ item: null, matchedStatIds: {} }` for `null`.
 */
export async function enrichParsedItem(
  ctx: MainContext,
  item: ParsedItem | null,
): Promise<ParsedItemResponse> {
  if (!item) {
    return { item: null, matchedStatIds: {} };
  }
  const { economy, trade } = ctx.services;
  if (!process.env.POETOOLKIT_SMOKE_TEST && !process.env.POETOOLKIT_CAPTURE_DIR) {
    await ensureStaticRegistriesLoaded(ctx, false);
  }
  const resolved = trade.resolveCanonicalBaseType(item);
  const normalizedItem: ParsedItem =
    resolved.baseType && resolved.baseType !== item.baseType
      ? { ...item, baseType: resolved.baseType }
      : item;

  const league = ctx.settings.get().league;
  const instantPrice = economy.lookupItem(normalizedItem);
  const matchedStatIds: Record<string, string> = {};
  for (const mod of normalizedItem.mods) {
    const match = trade.matchTradeStat(mod);
    if (match) {
      matchedStatIds[mod.id] = match.id;
    }
  }
  const queryPayload = trade.buildQueryPayload({
    league,
    item: normalizedItem,
    includeBaseType: true,
    includeRarity: true,
  });
  const estimate = estimateItemSellPrice({
    item: normalizedItem,
    listings: [],
    instantPrice,
    economy,
    activeModFilterCount: 0,
  });
  return {
    item: normalizedItem,
    instantPrice,
    estimate,
    links: buildLinksForItem(normalizedItem, league, queryPayload),
    matchedStatIds,
  };
}
