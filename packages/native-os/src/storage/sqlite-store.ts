/**
 * Local SQLite persistence on Node's built-in `node:sqlite` (`DatabaseSync`): settings and UI
 * drafts (`kv_state`), TTL-guarded API caches (`api_cache`), and indexed stash snapshots.
 *
 * Never replace it with a native addon such as `better-sqlite3`.
 *
 * @module
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { IndexedStashItem, StashIndexSource, StashSyncSnapshot } from '@poetoolkit/core';

/** Schema version stored in the `meta` table; bump it when changing tables. */
export const SQLITE_SCHEMA_VERSION = 1;

/** Size and freshness statistics shown in Settings → Storage. */
export interface LocalDatabaseStats {
  dbPath: string;
  schemaVersion: number;
  stashItemCount: number;
  stashTabCount: number;
  apiCacheCount: number;
  kvKeyCount: number;
  lastStashSyncMs: number | null;
  fileSizeBytes: number;
}

interface StashMetaRow {
  account_name: string;
  league: string;
  source: string;
  synced_at_ms: number;
  tabs_json: string;
  total_reported: number;
  truncated: number;
}

interface StashItemRow {
  id: string;
  tab_name: string;
  x: number | null;
  y: number | null;
  name: string;
  base_type: string;
  rarity: string;
  item_level: number | null;
  corrupted: number;
  searchable_text: string;
  price_text: string | null;
}

/**
 * Lightweight, zero-native-build local SQLite database powered by Node 22 / Electron 35's
 * built-in `node:sqlite` (`DatabaseSync`) module.
 *
 * Responsibilities:
 * 1. **Indexed Stash Cache (`stash_items`, `stash_sync_meta`)**: Stores synced Public &
 *    imported stash items locally so regex filtering runs in <1ms and GGG Trade2 API rate
 *    limits are protected by TTL freshness guards.
 * 2. **TTL API Cache (`api_cache`)**: Persists `poe.ninja` economy data, GGG `/data/items`
 *    (~3,500 base types), GGG `/data/stats`, league lists, and PoE2 Wiki summaries across restarts.
 * 3. **Persistent Key-Value State (`kv_state`)**: Stores application settings, active search
 *    drafts, and background-automation timestamps atomically across sessions & upgrades.
 */
export class LocalSqliteStore {
  private readonly db: DatabaseSync;
  private closed = false;

  /** @param dbPath - Database file (created with WAL journaling), or `:memory:` for tests. */
  constructor(public readonly dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.initializeSchema();
  }

  private initializeSchema(): void {
    if (this.dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS kv_state (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS stash_sync_meta (
        account_name TEXT NOT NULL,
        league TEXT NOT NULL,
        source TEXT NOT NULL,
        synced_at_ms INTEGER NOT NULL,
        tabs_json TEXT NOT NULL,
        total_reported INTEGER NOT NULL,
        truncated INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (account_name, league)
      );

      CREATE TABLE IF NOT EXISTS stash_items (
        id TEXT NOT NULL,
        account_name TEXT NOT NULL,
        league TEXT NOT NULL,
        tab_name TEXT NOT NULL,
        x INTEGER,
        y INTEGER,
        name TEXT NOT NULL,
        base_type TEXT NOT NULL,
        rarity TEXT NOT NULL,
        item_level INTEGER,
        corrupted INTEGER NOT NULL DEFAULT 0,
        searchable_text TEXT NOT NULL,
        price_text TEXT,
        updated_at_ms INTEGER NOT NULL,
        PRIMARY KEY (account_name, league, id)
      );

      CREATE INDEX IF NOT EXISTS idx_stash_items_acct_league_tab
        ON stash_items (account_name, league, tab_name);

      CREATE TABLE IF NOT EXISTS api_cache (
        cache_key TEXT PRIMARY KEY,
        namespace TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        expires_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_api_cache_expires
        ON api_cache (expires_at_ms);
    `);

    this.db
      .prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)')
      .run('schema_version', String(SQLITE_SCHEMA_VERSION));
  }

  // ======================== KEY-VALUE PERSISTENCE ========================

  /**
   * Reads a JSON value from `kv_state`.
   *
   * Namespace plugin keys with the plugin ID, for example `plugin:session-tracker:history`.
   *
   * @typeParam T - Expected value type (not validated; validate with Zod if it crosses a trust boundary).
   * @param key - State key.
   * @returns The parsed value, or `null` when missing or unparsable.
   */
  getJson<T>(key: string): T | null {
    const row = this.db
      .prepare('SELECT value_json FROM kv_state WHERE key = ?')
      .get(key) as { value_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  /**
   * Atomically upserts a JSON value into `kv_state`.
   *
   * @param key - State key.
   * @param value - JSON-serializable value.
   * @param nowMs - Update timestamp (injectable for tests).
   */
  setJson(key: string, value: unknown, nowMs = Date.now()): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO kv_state (key, value_json, updated_at_ms) VALUES (?, ?, ?)',
      )
      .run(key, JSON.stringify(value), nowMs);
  }

  /** Removes a key from `kv_state`. */
  deleteKey(key: string): void {
    this.db.prepare('DELETE FROM kv_state WHERE key = ?').run(key);
  }

  // ======================== STASH INDEX & CACHE ========================

  /**
   * Atomically replaces all cached stash items for `(snapshot.accountName, snapshot.league)`.
   */
  saveStashSnapshot(snapshot: StashSyncSnapshot): void {
    const account = snapshot.accountName.trim();
    const league = snapshot.league.trim() || 'Standard';
    const nowMs = snapshot.syncedAtMs || Date.now();

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('DELETE FROM stash_items WHERE account_name = ? AND league = ?')
        .run(account, league);

      this.db
        .prepare(
          `INSERT OR REPLACE INTO stash_sync_meta
            (account_name, league, source, synced_at_ms, tabs_json, total_reported, truncated)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          account,
          league,
          snapshot.source,
          nowMs,
          JSON.stringify(snapshot.tabs),
          snapshot.totalReportedByApi,
          snapshot.truncated ? 1 : 0,
        );

      const insertItem = this.db.prepare(
        `INSERT OR REPLACE INTO stash_items
          (id, account_name, league, tab_name, x, y, name, base_type, rarity, item_level, corrupted, searchable_text, price_text, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      for (const item of snapshot.items) {
        insertItem.run(
          item.id,
          account,
          league,
          item.tabName,
          item.x ?? null,
          item.y ?? null,
          item.name,
          item.baseType,
          item.rarity,
          item.itemLevel ?? null,
          item.corrupted ? 1 : 0,
          item.searchableText,
          item.priceText ?? null,
          nowMs,
        );
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Loads the cached stash snapshot of an account in a league, or `null`. */
  getStashSnapshot(accountName: string, league: string): StashSyncSnapshot | null {
    const meta = this.db
      .prepare('SELECT * FROM stash_sync_meta WHERE account_name = ? AND league = ?')
      .get(accountName.trim(), league.trim() || 'Standard') as StashMetaRow | undefined;
    if (!meta) return null;
    return this.hydrateStashSnapshot(meta);
  }

  /** Loads the most recently synced snapshot, optionally restricted to a league. */
  getLatestStashSnapshot(league?: string): StashSyncSnapshot | null {
    const meta = (
      league
        ? this.db
            .prepare(
              'SELECT * FROM stash_sync_meta WHERE league = ? ORDER BY synced_at_ms DESC LIMIT 1',
            )
            .get(league.trim())
        : this.db
            .prepare('SELECT * FROM stash_sync_meta ORDER BY synced_at_ms DESC LIMIT 1')
            .get()
    ) as StashMetaRow | undefined;

    if (!meta) return null;
    return this.hydrateStashSnapshot(meta);
  }

  /**
   * Returns `true` if a cached stash snapshot for `(accountName, league)` exists and is
   * younger than `ttlMs`, preventing redundant GGG Trade2 API requests.
   */
  isStashFresh(accountName: string, league: string, ttlMs: number, nowMs = Date.now()): boolean {
    const row = this.db
      .prepare(
        'SELECT synced_at_ms FROM stash_sync_meta WHERE account_name = ? AND league = ?',
      )
      .get(accountName.trim(), league.trim() || 'Standard') as { synced_at_ms: number } | undefined;
    if (!row) return false;
    return nowMs - row.synced_at_ms < ttlMs;
  }

  /** Deletes cached stash data for one account and league, or for everything when either is omitted. */
  clearStash(accountName?: string, league?: string): void {
    if (accountName && league) {
      this.db
        .prepare('DELETE FROM stash_items WHERE account_name = ? AND league = ?')
        .run(accountName.trim(), league.trim());
      this.db
        .prepare('DELETE FROM stash_sync_meta WHERE account_name = ? AND league = ?')
        .run(accountName.trim(), league.trim());
    } else {
      this.db.exec('DELETE FROM stash_items; DELETE FROM stash_sync_meta;');
    }
  }

  private hydrateStashSnapshot(meta: StashMetaRow): StashSyncSnapshot {
    const rows = this.db
      .prepare(
        'SELECT id, tab_name, x, y, name, base_type, rarity, item_level, corrupted, searchable_text, price_text FROM stash_items WHERE account_name = ? AND league = ?',
      )
      .all(meta.account_name, meta.league) as unknown as StashItemRow[];

    let tabs: string[] = [];
    try {
      const parsed = JSON.parse(meta.tabs_json);
      if (Array.isArray(parsed)) tabs = parsed.map(String);
    } catch {
      tabs = [];
    }

    const items: IndexedStashItem[] = rows.map((row) => ({
      id: row.id,
      tabName: row.tab_name,
      x: row.x ?? undefined,
      y: row.y ?? undefined,
      name: row.name,
      baseType: row.base_type,
      rarity: row.rarity,
      itemLevel: row.item_level ?? undefined,
      corrupted: row.corrupted === 1,
      searchableText: row.searchable_text,
      priceText: row.price_text ?? undefined,
    }));

    return {
      source: meta.source as StashIndexSource,
      accountName: meta.account_name,
      league: meta.league,
      syncedAtMs: meta.synced_at_ms,
      tabs,
      items,
      totalReportedByApi: meta.total_reported,
      truncated: meta.truncated === 1,
    };
  }

  // ======================== TTL API CACHE ========================

  /**
   * Reads a cached API payload, deleting and ignoring it once expired.
   *
   * @typeParam T - Expected payload type.
   * @param cacheKey - Cache key, for example `wiki:summary:<title>`.
   * @param nowMs - Current time (injectable for tests).
   * @returns The payload, or `null` when missing, expired, or unparsable.
   */
  getCachedApi<T>(cacheKey: string, nowMs = Date.now()): T | null {
    const row = this.db
      .prepare('SELECT payload_json, expires_at_ms FROM api_cache WHERE cache_key = ?')
      .get(cacheKey) as { payload_json: string; expires_at_ms: number } | undefined;

    if (!row) return null;
    if (row.expires_at_ms <= nowMs) {
      this.db.prepare('DELETE FROM api_cache WHERE cache_key = ?').run(cacheKey);
      return null;
    }

    try {
      return JSON.parse(row.payload_json) as T;
    } catch {
      return null;
    }
  }

  /**
   * Caches an API payload with a time-to-live.
   *
   * @param cacheKey - Cache key; prefix it with the namespace, for example `my-plugin:lookup:<q>`.
   * @param namespace - Group used by {@link LocalSqliteStore.clearApiCache} and stats.
   * @param payload - JSON-serializable payload.
   * @param ttlMs - Time to live in milliseconds (minimum 1 s).
   * @param nowMs - Current time (injectable for tests).
   */
  setCachedApi(
    cacheKey: string,
    namespace: string,
    payload: unknown,
    ttlMs: number,
    nowMs = Date.now(),
  ): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO api_cache (cache_key, namespace, payload_json, expires_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(cacheKey, namespace, JSON.stringify(payload), nowMs + Math.max(1000, ttlMs), nowMs);
  }

  /** Deletes every expired API cache row and returns how many were removed. */
  pruneExpiredApiCache(nowMs = Date.now()): number {
    const result = this.db
      .prepare('DELETE FROM api_cache WHERE expires_at_ms <= ?')
      .run(nowMs);
    return Number(result.changes ?? 0);
  }

  /** Clears cached API payloads of one namespace, or all of them. */
  clearApiCache(namespace?: string): void {
    if (namespace) {
      this.db.prepare('DELETE FROM api_cache WHERE namespace = ?').run(namespace);
    } else {
      this.db.exec('DELETE FROM api_cache;');
    }
  }

  // ======================== DIAGNOSTICS & LIFECYCLE ========================

  /** Computes size and freshness statistics. */
  getStats(): LocalDatabaseStats {
    const itemCountRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM stash_items')
      .get() as { cnt: number };
    const tabCountRow = this.db
      .prepare('SELECT COUNT(DISTINCT tab_name) AS cnt FROM stash_items')
      .get() as { cnt: number };
    const apiCountRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM api_cache WHERE expires_at_ms > ?')
      .get(Date.now()) as { cnt: number };
    const kvCountRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM kv_state')
      .get() as { cnt: number };
    const latestSyncRow = this.db
      .prepare('SELECT MAX(synced_at_ms) AS latest FROM stash_sync_meta')
      .get() as { latest: number | null };

    let fileSizeBytes = 0;
    if (this.dbPath !== ':memory:') {
      try {
        fileSizeBytes = fs.statSync(this.dbPath).size;
      } catch {
        fileSizeBytes = 0;
      }
    }

    return {
      dbPath: this.dbPath,
      schemaVersion: SQLITE_SCHEMA_VERSION,
      stashItemCount: Number(itemCountRow.cnt ?? 0),
      stashTabCount: Number(tabCountRow.cnt ?? 0),
      apiCacheCount: Number(apiCountRow.cnt ?? 0),
      kvKeyCount: Number(kvCountRow.cnt ?? 0),
      lastStashSyncMs: latestSyncRow.latest ?? null,
      fileSizeBytes,
    };
  }

  /** Closes the database. Further calls on this store fail. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}
