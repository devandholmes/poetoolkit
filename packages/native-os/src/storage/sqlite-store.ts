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
import {
  parsePobXml,
  PobBuildDocumentSchema,
  type IndexedStashItem,
  type PobBuildDocument,
  type PobBuildSnapshotRecord,
  type PobCalculationSummary,
  type PobRuntimeVersionRecord,
  type PobSavedBuildMeta,
  type StashIndexSource,
  type StashSyncSnapshot,
} from '@poetoolkit/core';

/** Schema version stored in the `meta` table; bump it when changing tables. */
export const SQLITE_SCHEMA_VERSION = 3;

/** Full saved PoB build record returned by {@link LocalSqliteStore.getPobBuild}. */
export interface StoredPobBuildRecord {
  /** Validated build document. */
  doc: PobBuildDocument;
  /** Canonical `<PathOfBuilding2>` XML text. */
  xmlText: string;
  /** Whether this build is currently active for clipboard deltas and HUD guidance. */
  isActive: boolean;
  /** Most recently cached calculation summary, if available. */
  summary: PobCalculationSummary | null;
}

/** Size and freshness statistics shown in Settings → Storage. */
export interface LocalDatabaseStats {
  dbPath: string;
  schemaVersion: number;
  stashItemCount: number;
  stashTabCount: number;
  apiCacheCount: number;
  kvKeyCount: number;
  pobBuildCount?: number;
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

interface PobBuildRow {
  id: string;
  name: string;
  class_name: string;
  ascendancy_name: string;
  level: number;
  tree_version: string;
  xml_text: string;
  doc_json: string;
  source_url: string | null;
  is_active: number;
  summary_json: string | null;
  created_at_ms: number;
  updated_at_ms: number;
}

interface PobSnapshotRow {
  id: string;
  build_id: string;
  label: string;
  level: number;
  xml_text: string;
  summary_json: string | null;
  created_at_ms: number;
}

interface PobRuntimeVersionRow {
  version: string;
  tag_name: string;
  archive_sha256: string;
  manifest_sha256: string;
  tree_version: string;
  install_path: string;
  smoke_passed: number;
  is_active: number;
  is_bundled: number;
  installed_at_ms: number;
  commit_sha: string | null;
  manifest_verified_files: number | null;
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
    this.db.exec('PRAGMA foreign_keys = ON;');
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

      CREATE TABLE IF NOT EXISTS pob_builds (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        class_name TEXT NOT NULL,
        ascendancy_name TEXT NOT NULL,
        level INTEGER NOT NULL,
        tree_version TEXT NOT NULL,
        xml_text TEXT NOT NULL,
        doc_json TEXT NOT NULL,
        source_url TEXT,
        is_active INTEGER NOT NULL DEFAULT 0,
        summary_json TEXT,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pob_builds_updated
        ON pob_builds (updated_at_ms DESC);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_pob_builds_single_active
        ON pob_builds (is_active) WHERE is_active = 1;

      CREATE TABLE IF NOT EXISTS pob_build_snapshots (
        id TEXT PRIMARY KEY,
        build_id TEXT NOT NULL,
        label TEXT NOT NULL,
        level INTEGER NOT NULL,
        xml_text TEXT NOT NULL,
        summary_json TEXT,
        created_at_ms INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pob_snapshots_build
        ON pob_build_snapshots (build_id, created_at_ms DESC);

      CREATE TABLE IF NOT EXISTS pob_runtime_versions (
        version TEXT PRIMARY KEY,
        tag_name TEXT NOT NULL,
        archive_sha256 TEXT NOT NULL,
        manifest_sha256 TEXT NOT NULL,
        tree_version TEXT NOT NULL,
        install_path TEXT NOT NULL,
        smoke_passed INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 0,
        is_bundled INTEGER NOT NULL DEFAULT 0,
        installed_at_ms INTEGER NOT NULL,
        commit_sha TEXT,
        manifest_verified_files INTEGER
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_pob_runtimes_single_active
        ON pob_runtime_versions (is_active) WHERE is_active = 1;
    `);

    // v2 → v3: tables created by schema v2 lack the upstream provenance columns.
    this.addColumnIfMissing('pob_runtime_versions', 'commit_sha', 'TEXT');
    this.addColumnIfMissing('pob_runtime_versions', 'manifest_verified_files', 'INTEGER');

    this.db
      .prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)')
      .run('schema_version', String(SQLITE_SCHEMA_VERSION));
  }

  private addColumnIfMissing(table: string, column: string, type: string): void {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!columns.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }

  // ======================== KEY-VALUE PERSISTENCE ========================

  /**
   * Reads a JSON value from `kv_state`.
   *
   * Namespace plugin keys with the plugin ID, for example `plugin:session-tracker:history`.
   *
   * @typeParam T - Expected value type (not validated; validate with Zod if it crosses a trust boundary).
   * @param key - State key.
   * @param strict - Throw on invalid stored JSON so recovery never overwrites it.
   * @returns The parsed value, or `null` when missing or unparsable.
   */
  getJson<T>(key: string, strict = false): T | null {
    const row = this.db
      .prepare('SELECT value_json FROM kv_state WHERE key = ?')
      .get(key) as { value_json: string } | undefined;
    if (!row) return null;
    try {
      const value = JSON.parse(row.value_json) as T;
      if (strict && value === null) throw Error();
      return value;
    } catch {
      if (strict) throw Error('INVALID_STORED_JSON');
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

  // ======================== PATH OF BUILDING (POE 2) ========================

  /**
   * Atomically saves or updates a PoB 2 build document and its XML representation.
   * When `options.isActive` is `true` (or when no active build exists yet), marks this build active.
   */
  savePobBuild(
    doc: PobBuildDocument,
    xmlText: string,
    options?: { isActive?: boolean; summary?: PobCalculationSummary | null },
  ): void {
    const activeSpec = doc.treeSpecs[doc.activeSpecIndex] ?? doc.treeSpecs[0];
    const treeVersion = activeSpec?.treeVersion || '1_0';
    const existing = this.db
      .prepare('SELECT is_active, summary_json FROM pob_builds WHERE id = ?')
      .get(doc.id) as { is_active: number; summary_json: string | null } | undefined;

    const anyActiveRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM pob_builds WHERE is_active = 1')
      .get() as { cnt: number };

    const shouldBeActive =
      options?.isActive !== undefined
        ? options.isActive
        : existing
          ? existing.is_active === 1
          : Number(anyActiveRow.cnt ?? 0) === 0;

    const summaryJson =
      options?.summary !== undefined
        ? options.summary
          ? JSON.stringify(options.summary)
          : null
        : (existing?.summary_json ?? null);

    this.db.exec('BEGIN');
    try {
      if (shouldBeActive) {
        this.db.exec('UPDATE pob_builds SET is_active = 0 WHERE is_active = 1;');
      }
      this.db
        .prepare(
          `INSERT OR REPLACE INTO pob_builds
            (id, name, class_name, ascendancy_name, level, tree_version, xml_text, doc_json, source_url, is_active, summary_json, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          doc.id,
          doc.name,
          doc.className,
          doc.ascendancyName,
          doc.level,
          treeVersion,
          xmlText,
          JSON.stringify(doc),
          doc.sourceUrl ?? null,
          shouldBeActive ? 1 : 0,
          summaryJson,
          doc.createdAtMs,
          doc.updatedAtMs,
        );
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Loads one saved PoB 2 build by ID, or `null` when missing or corrupt. */
  getPobBuild(id: string): StoredPobBuildRecord | null {
    const row = this.db
      .prepare('SELECT * FROM pob_builds WHERE id = ?')
      .get(id) as PobBuildRow | undefined;
    return row ? this.hydratePobBuildRow(row) : null;
  }

  /** Loads the currently active PoB 2 build (falling back to the most recently updated build). */
  getActivePobBuild(): StoredPobBuildRecord | null {
    const active = this.db
      .prepare('SELECT * FROM pob_builds WHERE is_active = 1 ORDER BY updated_at_ms DESC LIMIT 1')
      .get() as PobBuildRow | undefined;
    if (active) return this.hydratePobBuildRow(active);

    const latest = this.db
      .prepare('SELECT * FROM pob_builds ORDER BY updated_at_ms DESC LIMIT 1')
      .get() as PobBuildRow | undefined;
    return latest ? this.hydratePobBuildRow(latest) : null;
  }

  /** Lists metadata for every saved PoB 2 build, active first then most recently updated. */
  listPobBuilds(): PobSavedBuildMeta[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, class_name, ascendancy_name, level, tree_version, source_url, is_active, summary_json, created_at_ms, updated_at_ms
         FROM pob_builds
         ORDER BY is_active DESC, updated_at_ms DESC`,
      )
      .all() as unknown as Array<Omit<PobBuildRow, 'xml_text' | 'doc_json'>>;

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      className: row.class_name,
      ascendancyName: row.ascendancy_name,
      level: row.level,
      treeVersion: row.tree_version,
      sourceUrl: row.source_url ?? undefined,
      isActive: row.is_active === 1,
      summary: this.parseOptionalJson<PobCalculationSummary>(row.summary_json),
      createdAtMs: row.created_at_ms,
      updatedAtMs: row.updated_at_ms,
    }));
  }

  /** Atomically marks one saved PoB 2 build active. Returns `false` when `id` does not exist. */
  setActivePobBuild(id: string): boolean {
    const exists = this.db.prepare('SELECT id FROM pob_builds WHERE id = ?').get(id);
    if (!exists) return false;
    this.db.exec('BEGIN');
    try {
      this.db.exec('UPDATE pob_builds SET is_active = 0 WHERE is_active = 1;');
      this.db.prepare('UPDATE pob_builds SET is_active = 1 WHERE id = ?').run(id);
      this.db.exec('COMMIT');
      return true;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Updates the cached calculation summary for a saved PoB 2 build. */
  updatePobBuildSummary(id: string, summary: PobCalculationSummary): void {
    this.db
      .prepare('UPDATE pob_builds SET summary_json = ? WHERE id = ?')
      .run(JSON.stringify(summary), id);
  }

  /** Deletes a saved PoB 2 build and all of its progression snapshots. */
  deletePobBuild(id: string): void {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM pob_build_snapshots WHERE build_id = ?').run(id);
      this.db.prepare('DELETE FROM pob_builds WHERE id = ?').run(id);
      const anyActive = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM pob_builds WHERE is_active = 1')
        .get() as { cnt: number };
      if (Number(anyActive.cnt ?? 0) === 0) {
        const next = this.db
          .prepare('SELECT id FROM pob_builds ORDER BY updated_at_ms DESC LIMIT 1')
          .get() as { id: string } | undefined;
        if (next) {
          this.db.prepare('UPDATE pob_builds SET is_active = 1 WHERE id = ?').run(next.id);
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Stores a frozen build progression snapshot. */
  savePobBuildSnapshot(snapshot: PobBuildSnapshotRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO pob_build_snapshots
          (id, build_id, label, level, xml_text, summary_json, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        snapshot.id,
        snapshot.buildId,
        snapshot.label,
        snapshot.level,
        snapshot.xmlText,
        snapshot.summary ? JSON.stringify(snapshot.summary) : null,
        snapshot.createdAtMs,
      );
  }

  /** Lists progression snapshots for a build, newest first. */
  listPobBuildSnapshots(buildId: string): PobBuildSnapshotRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM pob_build_snapshots WHERE build_id = ? ORDER BY created_at_ms DESC',
      )
      .all(buildId) as unknown as PobSnapshotRow[];

    return rows.map((row) => ({
      id: row.id,
      buildId: row.build_id,
      label: row.label,
      level: row.level,
      xmlText: row.xml_text,
      summary: this.parseOptionalJson<PobCalculationSummary>(row.summary_json),
      createdAtMs: row.created_at_ms,
    }));
  }

  /** Deletes one build progression snapshot by ID. */
  deletePobBuildSnapshot(id: string): void {
    this.db.prepare('DELETE FROM pob_build_snapshots WHERE id = ?').run(id);
  }

  /** Records or updates an installed upstream `PathOfBuilding-PoE2` runtime version. */
  upsertPobRuntimeVersion(record: PobRuntimeVersionRecord): void {
    this.db.exec('BEGIN');
    try {
      if (record.isActive) {
        this.db.exec('UPDATE pob_runtime_versions SET is_active = 0 WHERE is_active = 1;');
      }
      this.db
        .prepare(
          `INSERT OR REPLACE INTO pob_runtime_versions
            (version, tag_name, archive_sha256, manifest_sha256, tree_version, install_path, smoke_passed, is_active, is_bundled, installed_at_ms, commit_sha, manifest_verified_files)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          record.version,
          record.tagName,
          record.archiveSha256,
          record.manifestSha256,
          record.treeVersion,
          record.installPath,
          record.smokePassed ? 1 : 0,
          record.isActive ? 1 : 0,
          record.isBundled ? 1 : 0,
          record.installedAtMs,
          record.commitSha ?? null,
          record.manifestVerifiedFiles ?? null,
        );
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Atomically switches the active PoB runtime version (for upgrades or rollback). */
  setActivePobRuntimeVersion(version: string): boolean {
    const exists = this.db
      .prepare('SELECT version FROM pob_runtime_versions WHERE version = ?')
      .get(version);
    if (!exists) return false;
    this.db.exec('BEGIN');
    try {
      this.db.exec('UPDATE pob_runtime_versions SET is_active = 0 WHERE is_active = 1;');
      this.db
        .prepare('UPDATE pob_runtime_versions SET is_active = 1 WHERE version = ?')
        .run(version);
      this.db.exec('COMMIT');
      return true;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Lists every installed PoB runtime version, active first then newest install. */
  listPobRuntimeVersions(): PobRuntimeVersionRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM pob_runtime_versions ORDER BY is_active DESC, installed_at_ms DESC',
      )
      .all() as unknown as PobRuntimeVersionRow[];
    return rows.map((row) => this.hydratePobRuntimeRow(row));
  }

  /** Returns the currently active PoB runtime version record, or `null` when none is registered. */
  getActivePobRuntimeVersion(): PobRuntimeVersionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM pob_runtime_versions WHERE is_active = 1 LIMIT 1')
      .get() as PobRuntimeVersionRow | undefined;
    return row ? this.hydratePobRuntimeRow(row) : null;
  }

  /** Removes a PoB runtime version record by version string. */
  deletePobRuntimeVersion(version: string): void {
    this.db.prepare('DELETE FROM pob_runtime_versions WHERE version = ?').run(version);
  }

  private parseOptionalJson<T>(raw: string | null): T | null {
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  private hydratePobBuildRow(row: PobBuildRow): StoredPobBuildRecord | null {
    let doc: PobBuildDocument | null = null;
    try {
      const parsed = PobBuildDocumentSchema.safeParse(JSON.parse(row.doc_json));
      if (parsed.success) doc = parsed.data;
    } catch {
      doc = null;
    }
    if (!doc) {
      // `doc_json` is a cache of `xml_text` (the canonical copy): rebuild it when it no longer
      // matches the current schema instead of making the build disappear.
      try {
        doc = parsePobXml(row.xml_text, {
          id: row.id,
          name: row.name,
          sourceUrl: row.source_url ?? undefined,
          nowMs: row.updated_at_ms,
        });
        doc.createdAtMs = row.created_at_ms;
        doc.updatedAtMs = row.updated_at_ms;
      } catch {
        return null;
      }
    }
    return {
      doc,
      xmlText: row.xml_text,
      isActive: row.is_active === 1,
      summary: this.parseOptionalJson<PobCalculationSummary>(row.summary_json),
    };
  }

  private hydratePobRuntimeRow(row: PobRuntimeVersionRow): PobRuntimeVersionRecord {
    return {
      version: row.version,
      tagName: row.tag_name,
      archiveSha256: row.archive_sha256,
      manifestSha256: row.manifest_sha256,
      treeVersion: row.tree_version,
      installPath: row.install_path,
      smokePassed: row.smoke_passed === 1,
      isActive: row.is_active === 1,
      isBundled: row.is_bundled === 1,
      installedAtMs: row.installed_at_ms,
      ...(row.commit_sha ? { commitSha: row.commit_sha } : {}),
      ...(typeof row.manifest_verified_files === 'number'
        ? { manifestVerifiedFiles: row.manifest_verified_files }
        : {}),
    };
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
    const pobCountRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM pob_builds')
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
      pobBuildCount: Number(pobCountRow.cnt ?? 0),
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
