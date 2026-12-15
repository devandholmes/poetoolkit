/**
 * League list and league auto-detection.
 *
 * @module
 */
import type { EconomyPriceEntry, EconomySnapshot } from '@poetoolkit/core';
import { detectActivePoE2League } from '@poetoolkit/native-os';
import { LEAGUES_CACHE_TTL_MS } from '../constants.js';
import { sendToRenderer, type MainContext } from '../context.js';
import type { LeagueSyncPayload } from '../ipc-contract.js';
import { refreshAndCacheEconomy } from './economy.js';

/**
 * Returns the PoE 2 league IDs, from the SQLite cache unless `force`, otherwise live from
 * Trade2 (cached on success). Updates `ctx.state.availableLeagues`.
 *
 * @param ctx - Host context.
 * @param force - Skip the cache.
 * @returns The league IDs (unchanged when the live fetch returns nothing).
 */
export async function fetchPoe2Leagues(ctx: MainContext, force = false): Promise<string[]> {
  const { localDb, state } = ctx;
  if (!force) {
    const cached = localDb.getCachedApi<string[]>('trade2:leagues');
    if (cached && cached.length > 0) {
      state.availableLeagues = cached;
      return state.availableLeagues;
    }
  }
  const live = await ctx.services.trade.fetchLeagues();
  if (live.length > 0) {
    state.availableLeagues = live.map((l) => l.id);
    localDb.setCachedApi('trade2:leagues', 'trade-static', state.availableLeagues, LEAGUES_CACHE_TTL_MS);
  }
  return state.availableLeagues;
}

/**
 * Fetches the league list, detects the active league from `poe2_production_Config.ini` and
 * `Client.txt`, switches `settings.league` when auto-detect is on (or `forceUpdate`), loads that
 * league's economy, and pushes the result as `event:leagueSync`.
 *
 * @param ctx - Host context.
 * @param forceUpdate - Bypass caches and apply the detected league even when auto-detect is off.
 * @returns The payload also sent to the renderer.
 */
export async function syncAndAutoDetectLeague(
  ctx: MainContext,
  forceUpdate = false,
): Promise<LeagueSyncPayload> {
  const { settings, nativeBridge, localDb } = ctx;
  const economyService = ctx.services.economy;
  const leagues = await fetchPoe2Leagues(ctx, forceUpdate);
  const currentSettings = settings.get();
  const detected = detectActivePoE2League({
    configIniPath: nativeBridge.paths.getGameConfigPath(),
    clientLogPath: currentSettings.clientLogPath || nativeBridge.paths.findDefaultClientLogPath(),
    knownLeagues: leagues,
  });
  ctx.state.leagueDetection = detected;

  let nextSettings = currentSettings;
  if ((forceUpdate || currentSettings.autoDetectLeague) && detected.league) {
    if (detected.league !== currentSettings.league) {
      nextSettings = settings.update({ league: detected.league });
    }
  }

  let economy: EconomySnapshot | undefined;
  const cachedEcon = !forceUpdate
    ? localDb.getCachedApi<{ snapshot: EconomySnapshot; entries: EconomyPriceEntry[] }>(
        `economy:${nextSettings.league.toLowerCase()}`,
      )
    : null;

  if (cachedEcon && economyService.hydrateCache(cachedEcon)) {
    economy = economyService.getSnapshot();
  } else {
    economy = await refreshAndCacheEconomy(ctx, nextSettings.league);
  }

  const payload: LeagueSyncPayload = {
    availableLeagues: leagues,
    leagueDetection: detected,
    settings: nextSettings,
    economy,
  };

  sendToRenderer(ctx, 'event:leagueSync', payload);
  return payload;
}
