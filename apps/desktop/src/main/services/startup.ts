/**
 * Background tasks run once after a normal (non-test) startup.
 *
 * @module
 */
import { UPDATE_CHECK_TTL_MS } from '../constants.js';
import type { MainContext } from '../context.js';
import { detectPoeAccountSilent } from './account.js';
import { ensureStaticRegistriesLoaded, type SqliteHydrationResult } from './economy.js';
import { syncAndAutoDetectLeague } from './leagues.js';
import { syncStashWithSqliteCache } from './stash.js';

/**
 * Zero-friction startup automation, fire-and-forget: detects the league (refreshing an expired
 * economy cache), then detects the account name or background-syncs a stale public stash; loads
 * expired Trade2 registries; and runs the throttled GitHub release check.
 *
 * @param ctx - Host context.
 * @param hydration - Which SQLite caches were fresh at startup.
 */
export function runZeroFrictionStartupAutomation(
  ctx: MainContext,
  hydration: Pick<SqliteHydrationResult, 'itemsFresh' | 'statsFresh'>,
): void {
  const { settings, localDb } = ctx;
  void syncAndAutoDetectLeague(ctx, false).then(() => {
    const cfg = settings.get();
    if (!cfg.stashSearch.accountName) {
      void detectPoeAccountSilent(ctx);
    } else if (cfg.stashSearch.autoSyncOnStartup) {
      void syncStashWithSqliteCache(ctx, cfg.stashSearch.accountName, false);
    }
  });

  if (!hydration.itemsFresh || !hydration.statsFresh) {
    void ensureStaticRegistriesLoaded(ctx, false);
  }

  const updateCfg = settings.get().updates;
  if (updateCfg.autoCheckOnStartup && !localDb.getCachedApi('updater:lastCheck')) {
    void ctx.services.updater.checkForUpdates().then(() => {
      localDb.setCachedApi(
        'updater:lastCheck',
        'updater',
        { checkedAtMs: Date.now() },
        UPDATE_CHECK_TTL_MS,
      );
    });
  }
}
