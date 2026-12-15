/**
 * IPC: economy refresh, item parsing and capture, Trade2 search, and rate-limit status
 * (`market:*`).
 *
 * @module
 */
import { clipboard } from 'electron';
import { estimateItemSellPrice, parsePoE2Item } from '@poetoolkit/core';
import type { MainContext } from '../context.js';
import type { TradeSearchRequest, TradeSearchWithEstimateResult } from '../ipc-contract.js';
import { enrichParsedItem, refreshAndCacheEconomy } from '../services/economy.js';
import { createHandleIpc } from './handle-ipc.js';

/**
 * Registers `market:refreshEconomy`, `market:parseItem`, `market:captureClipboardItem`,
 * `market:searchTrade2`, and `market:getRateLimit`.
 *
 * @param ctx - Host context.
 */
export function registerMarketHandlers(ctx: MainContext): void {
  const handleIpc = createHandleIpc(ctx);
  const { settings, nativeBridge } = ctx;
  const { economy, trade } = ctx.services;

  handleIpc(
    'market:refreshEconomy',
    async (_ev, league?: string) => {
      const targetLeague = league ?? settings.get().league;
      return refreshAndCacheEconomy(ctx, targetLeague);
    },
    (league) => ({ league }),
  );

  handleIpc('market:parseItem', async (_ev, rawText: string) => {
    return enrichParsedItem(ctx, parsePoE2Item(rawText));
  });

  handleIpc('market:captureClipboardItem', async () => {
    const raw = await nativeBridge.input.captureHoveredItemText(clipboard, true);
    return enrichParsedItem(ctx, raw ? parsePoE2Item(raw) : null);
  });

  handleIpc(
    'market:searchTrade2',
    async (_ev, req: TradeSearchRequest): Promise<TradeSearchWithEstimateResult> => {
      const league = settings.get().league;
      const result = await trade.search({
        league,
        item: req.item,
        modFilters: req.modFilters,
        includeItemLevel: req.includeItemLevel,
        minItemLevel: req.minItemLevel,
        includeRarity: req.includeRarity,
        includeBaseType: req.includeBaseType,
        corrupted: req.corrupted,
        onlineOnly: req.onlineOnly,
      });

      const activeModFilterCount = req.modFilters.filter((f) => f.enabled).length;
      const instantPrice = economy.lookupItem(req.item);
      const estimate = estimateItemSellPrice({
        item: req.item,
        listings: result.listings,
        instantPrice,
        economy,
        activeModFilterCount,
      });

      ctx.log('info', 'MARKET', 'searchTrade2:result', {
        league,
        baseType: req.item.baseType,
        total: result.total,
        listings: result.listings.length,
        activeModFilterCount,
        requiresBrowserAuth: Boolean(result.requiresBrowserAuth),
        error: result.error,
      });

      return {
        ...result,
        estimate,
      };
    },
    (req) => ({
      baseType: req.item.baseType,
      rarity: req.item.rarity,
      enabledMods: req.modFilters.filter((f) => f.enabled).length,
    }),
  );

  handleIpc('market:getRateLimit', async () => trade.getRateLimitSnapshot());
}
