/**
 * Public stash snapshots: loading at startup (with migration of the pre-SQLite JSON file) and
 * TTL-aware syncing from GGG into SQLite.
 *
 * @module
 */
import fs from 'node:fs';
import path from 'node:path';
import { mergePublicTabOrder, type StashSyncSnapshot } from '@poetoolkit/core';
import { STASH_AUTO_SYNC_TTL_MS } from '../constants.js';
import { sendToRenderer, type MainContext } from '../context.js';

/**
 * Loads the active stash snapshot from SQLite, migrating any legacy
 * `poetoolkit-stash-snapshot.json` left over from pre-SQLite installs.
 *
 * @param ctx - Host context.
 * @param userDataDir - Directory that may hold the legacy JSON file.
 * @param league - Preferred league; falls back to the latest snapshot of any league.
 * @returns The snapshot, or `null` when there is none.
 */
export function loadInitialStashSnapshot(
  ctx: Pick<MainContext, 'localDb'>,
  userDataDir: string,
  league: string,
): StashSyncSnapshot | null {
  const { localDb } = ctx;
  const fromDb = localDb.getLatestStashSnapshot(league) ?? localDb.getLatestStashSnapshot();
  if (fromDb) return fromDb;

  const legacyPath = path.join(userDataDir, 'poetoolkit-stash-snapshot.json');
  try {
    if (fs.existsSync(legacyPath)) {
      const parsed = JSON.parse(fs.readFileSync(legacyPath, 'utf8')) as StashSyncSnapshot;
      if (parsed && Array.isArray(parsed.items) && Array.isArray(parsed.tabs)) {
        localDb.saveStashSnapshot(parsed);
        fs.unlinkSync(legacyPath);
        return parsed;
      }
    }
  } catch {
    // Non-fatal legacy migration failure
  }
  return null;
}

/**
 * Syncs public stash tabs into SQLite, serving the cached snapshot instead while it is younger
 * than `STASH_AUTO_SYNC_TTL_MS`, unless `force`. A successful sync updates
 * `ctx.state.stashSnapshot`, merges new tabs into `stashSearch.publicTabOrder`, and pushes
 * `event:stashSynced`.
 *
 * @param ctx - Host context.
 * @param accountNameOverride - Account to sync (saved to settings when it differs); defaults to
 *   `stashSearch.accountName`.
 * @param force - Ignore the cache.
 * @returns The snapshot (with `error` set when the sync failed).
 */
export async function syncStashWithSqliteCache(
  ctx: MainContext,
  accountNameOverride?: string,
  force = true,
): Promise<StashSyncSnapshot> {
  const { settings, localDb, state } = ctx;
  const current = settings.get();
  const accountName = (accountNameOverride ?? current.stashSearch.accountName).trim();
  const league = current.league;

  if (accountName && accountName !== current.stashSearch.accountName) {
    settings.update({
      stashSearch: {
        ...current.stashSearch,
        accountName,
      },
    });
  }

  // Serve directly from SQLite when fresh and not explicitly forced
  if (!force && accountName && localDb.isStashFresh(accountName, league, STASH_AUTO_SYNC_TTL_MS)) {
    const cached = localDb.getStashSnapshot(accountName, league);
    if (cached) {
      state.stashSnapshot = cached;
      return cached;
    }
  }

  const snapshot = await ctx.services.stash.syncStash({
    accountName,
    league,
    maxItems: 180,
  });

  if (!snapshot.error || snapshot.items.length > 0) {
    state.stashSnapshot = snapshot;
    localDb.saveStashSnapshot(snapshot);
    if (snapshot.tabs.length > 0) {
      const latest = settings.get();
      const mergedPublic = mergePublicTabOrder(
        latest.stashSearch.publicTabOrder,
        snapshot.tabs,
      );
      if (mergedPublic.length !== latest.stashSearch.publicTabOrder.length) {
        settings.update({
          stashSearch: {
            ...latest.stashSearch,
            publicTabOrder: mergedPublic,
          },
        });
      }
    }
    sendToRenderer(ctx, 'event:stashSynced', snapshot);
  }
  return snapshot;
}
