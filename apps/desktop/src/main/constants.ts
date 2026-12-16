/**
 * Fallback league list and cache lifetimes shared by the Main-process services and IPC handlers.
 *
 * The TTLs protect the GGG and poe.ninja APIs from redundant requests: responses are cached in
 * the SQLite `api_cache` table and served from there until they expire.
 *
 * @module
 */

/** Leagues offered before the live GGG Trade2 league list has been fetched or cached. */
export const DEFAULT_LEAGUES: readonly string[] = [
  'Conquerors of Wraeclast',
  'HC Conquerors of Wraeclast',
  'Standard',
  'Hardcore',
];

/** Lifetime of a cached poe.ninja economy snapshot (`economy:<league>`): 15 minutes. */
export const ECONOMY_CACHE_TTL_MS = 15 * 60_000;
/** Lifetime of the cached Trade2 league list (`trade2:leagues`): 30 minutes. */
export const LEAGUES_CACHE_TTL_MS = 30 * 60_000;
/** Lifetime of the cached Trade2 item and stat registries (`trade2:items`, `trade2:stats`): 24 hours. */
export const TRADE_STATIC_TTL_MS = 24 * 60 * 60_000;
/** Age below which a synced public stash is served from SQLite instead of re-synced: 10 minutes. */
export const STASH_AUTO_SYNC_TTL_MS = 10 * 60_000;
/** Lifetime of a cached poe2wiki.net search result (`wiki:search:<query>`): 2 hours. */
export const WIKI_SEARCH_TTL_MS = 2 * 60 * 60_000;
/** Lifetime of a cached poe2wiki.net article summary (`wiki:summary:<title>`): 6 hours. */
export const WIKI_SUMMARY_TTL_MS = 6 * 60 * 60_000;
/** Minimum interval between automatic GitHub release checks (`updater:lastCheck`): 4 hours. */
export const UPDATE_CHECK_TTL_MS = 4 * 60 * 60_000;
