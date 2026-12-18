import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  createBlankPobBuild,
  serializePobXml,
  type PobCalculationSummary,
  type StashSyncSnapshot,
} from '@poetoolkit/core';
import { LocalSqliteStore, SQLITE_SCHEMA_VERSION } from './sqlite-store.js';

function makeSnapshot(overrides?: Partial<StashSyncSnapshot>): StashSyncSnapshot {
  return {
    source: 'trade2-public',
    accountName: 'Exile#1234',
    league: 'Conquerors of Wraeclast',
    syncedAtMs: 1_700_000_000_000,
    tabs: ['Trade1', 'Q1'],
    totalReportedByApi: 2,
    truncated: false,
    items: [
      {
        id: 'item-1',
        tabName: 'Trade1',
        x: 1,
        y: 2,
        name: 'Taskmaster Sceptre',
        baseType: 'Rattling Sceptre',
        rarity: 'Rare',
        itemLevel: 81,
        corrupted: false,
        searchableText: 'Taskmaster Sceptre Rattling Sceptre +3 to Level of all Minion Skills',
        priceText: '2 divine',
      },
      {
        id: 'item-2',
        tabName: 'Q1',
        name: 'Headhunter',
        baseType: 'Heavy Belt',
        rarity: 'Unique',
        corrupted: true,
        searchableText: 'Headhunter Heavy Belt',
      },
    ],
    ...overrides,
  };
}

describe('LocalSqliteStore', () => {
  it('stores, reads, updates, and deletes KV JSON state cleanly', () => {
    const store = new LocalSqliteStore(':memory:');
    expect(store.getJson('missing')).toBeNull();

    store.setJson('app_settings', { league: 'Standard', opacity: 0.9 }, 1000);
    expect(store.getJson<{ league: string; opacity: number }>('app_settings')).toEqual({
      league: 'Standard',
      opacity: 0.9,
    });

    store.deleteKey('app_settings');
    expect(store.getJson('app_settings')).toBeNull();
    store.close();
    // Idempotent second close
    store.close();
  });

  it('atomically saves, queries, checks freshness, and clears indexed stash snapshots', () => {
    const store = new LocalSqliteStore(':memory:');
    const snap1 = makeSnapshot();
    store.saveStashSnapshot(snap1);

    const loaded = store.getStashSnapshot('Exile#1234', 'Conquerors of Wraeclast');
    expect(loaded).not.toBeNull();
    expect(loaded?.items).toHaveLength(2);
    expect(loaded?.tabs).toEqual(['Trade1', 'Q1']);
    expect(loaded?.items.find((i) => i.id === 'item-1')?.priceText).toBe('2 divine');
    expect(loaded?.items.find((i) => i.id === 'item-2')?.corrupted).toBe(true);

    // Freshness TTL checks protect GGG API rate limits
    expect(
      store.isStashFresh('Exile#1234', 'Conquerors of Wraeclast', 60_000, snap1.syncedAtMs + 30_000),
    ).toBe(true);
    expect(
      store.isStashFresh('Exile#1234', 'Conquerors of Wraeclast', 60_000, snap1.syncedAtMs + 60_001),
    ).toBe(false);
    expect(store.isStashFresh('Nobody', 'Standard', 60_000)).toBe(false);

    // Save a newer Standard snapshot and verify getLatestStashSnapshot
    const snap2 = makeSnapshot({
      league: 'Standard',
      syncedAtMs: snap1.syncedAtMs + 5000,
      tabs: ['Dump'],
      items: [snap1.items[0]],
    });
    store.saveStashSnapshot(snap2);

    expect(store.getLatestStashSnapshot()?.league).toBe('Standard');
    expect(store.getLatestStashSnapshot('Conquerors of Wraeclast')?.league).toBe(
      'Conquerors of Wraeclast',
    );
    expect(store.getLatestStashSnapshot('Nonexistent')).toBeNull();

    // Atomic replacement overwrites previous items for same (account, league)
    store.saveStashSnapshot(
      makeSnapshot({
        items: [snap1.items[1]],
        tabs: ['Q1'],
        totalReportedByApi: 1,
        truncated: true,
      }),
    );
    const replaced = store.getStashSnapshot('Exile#1234', 'Conquerors of Wraeclast');
    expect(replaced?.items).toHaveLength(1);
    expect(replaced?.truncated).toBe(true);

    // Targeted clear vs full clear
    store.clearStash('Exile#1234', 'Standard');
    expect(store.getStashSnapshot('Exile#1234', 'Standard')).toBeNull();
    expect(store.getStashSnapshot('Exile#1234', 'Conquerors of Wraeclast')).not.toBeNull();

    store.clearStash();
    expect(store.getLatestStashSnapshot()).toBeNull();
    store.close();
  });

  it('caches API payloads with TTL expiration, namespace clearing, and pruning', () => {
    const store = new LocalSqliteStore(':memory:');
    const base = 2_000_000_000_000;

    store.setCachedApi('economy:Standard', 'economy', { entries: 42 }, 60_000, base);
    store.setCachedApi('wiki:boss', 'wiki', { title: 'Count Geonor' }, 5_000, base);

    expect(store.getCachedApi<{ entries: number }>('economy:Standard', base + 10_000)).toEqual({
      entries: 42,
    });
    // Expired entry auto-evicts on read
    expect(store.getCachedApi('wiki:boss', base + 6_000)).toBeNull();

    // Re-add expired entry and verify pruneExpiredApiCache
    store.setCachedApi('wiki:old', 'wiki', { old: true }, 1_000, base);
    expect(store.pruneExpiredApiCache(base + 2_000)).toBe(1);

    // Namespace clear vs global clear
    store.setCachedApi('wiki:fresh', 'wiki', { fresh: true }, 60_000, base);
    store.clearApiCache('wiki');
    expect(store.getCachedApi('wiki:fresh', base + 1_000)).toBeNull();
    expect(store.getCachedApi('economy:Standard', base + 1_000)).not.toBeNull();

    store.clearApiCache();
    expect(store.getCachedApi('economy:Standard', base + 1_000)).toBeNull();
    store.close();
  });

  it('persists WAL-mode database on disk and reports accurate diagnostics stats', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poetoolkit-sqlite-'));
    const dbPath = path.join(tmpDir, 'nested', 'poetoolkit.sqlite');
    try {
      const store = new LocalSqliteStore(dbPath);
      store.setJson('draft:regex', { target: 'vendor' });
      store.saveStashSnapshot(makeSnapshot());
      store.setCachedApi('trade2:items', 'trade2', [{ type: 'Rattling Sceptre', groupId: 'sceptre' }], 3_600_000);

      const stats = store.getStats();
      expect(stats.dbPath).toBe(dbPath);
      expect(stats.schemaVersion).toBe(SQLITE_SCHEMA_VERSION);
      expect(stats.stashItemCount).toBe(2);
      expect(stats.stashTabCount).toBe(2);
      expect(stats.apiCacheCount).toBe(1);
      expect(stats.kvKeyCount).toBe(1);
      expect(stats.lastStashSyncMs).toBe(1_700_000_000_000);
      expect(stats.fileSizeBytes).toBeGreaterThan(0);
      store.close();

      // Reopen and verify persistence across restart
      const reopened = new LocalSqliteStore(dbPath);
      expect(reopened.getJson<{ target: string }>('draft:regex')?.target).toBe('vendor');
      expect(reopened.getStashSnapshot('Exile#1234', 'Conquerors of Wraeclast')?.items).toHaveLength(2);
      reopened.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists PoB builds, snapshots, active selection, and runtime versions atomically', () => {
    const store = new LocalSqliteStore(':memory:');
    const build1 = createBlankPobBuild({
      id: 'b1',
      name: 'Deadeye LA',
      className: 'Ranger',
      ascendancyName: 'Deadeye',
      level: 50,
      nowMs: 1000,
    });
    const build2 = createBlankPobBuild({
      id: 'b2',
      name: 'Stormweaver Spark',
      className: 'Sorceress',
      ascendancyName: 'Stormweaver',
      level: 72,
      nowMs: 2000,
    });

    // First saved build automatically becomes active
    store.savePobBuild(build1, serializePobXml(build1));
    expect(store.getActivePobBuild()?.doc.id).toBe('b1');
    expect(store.getPobBuild('missing')).toBeNull();

    store.savePobBuild(build2, serializePobXml(build2), { isActive: false });
    expect(store.listPobBuilds().map((b) => [b.id, b.isActive])).toEqual([
      ['b1', true],
      ['b2', false],
    ]);

    expect(store.setActivePobBuild('missing')).toBe(false);
    expect(store.setActivePobBuild('b2')).toBe(true);
    expect(store.getActivePobBuild()?.doc.id).toBe('b2');

    const fakeSummary = {
      totalDps: 4500,
      combinedDps: 4500,
      fullDps: 4500,
      hitDps: 4500,
      dotDps: 0,
      averageHit: 1500,
      critChance: 35,
      critMultiplier: 250,
      speed: 3,
      hitChance: 100,
      activeSkillName: 'Spark',
      skillBreakdown: [],
      ehp: 9000,
      life: 1600,
      lifeUnreserved: 1600,
      energyShield: 2200,
      mana: 1400,
      manaUnreserved: 1400,
      armour: 200,
      evasion: 400,
      blockChance: 0,
      fireRes: 75,
      coldRes: 75,
      lightningRes: 75,
      chaosRes: 20,
      fireResOvercap: 10,
      coldResOvercap: 10,
      lightningResOvercap: 10,
      chaosResOvercap: 0,
      spirit: 130,
      spiritReserved: 60,
      spiritUnreserved: 70,
      str: 40,
      dex: 60,
      int: 260,
      reqStr: 30,
      reqDex: 40,
      reqInt: 200,
      unmetRequirements: [],
      runtimeVersion: '0.26.0',
      treeVersion: '1_0',
      calculatedAtMs: 3000,
      durationMs: 65,
      warnings: [],
    } satisfies PobCalculationSummary;

    store.updatePobBuildSummary('b2', fakeSummary);
    expect(store.getPobBuild('b2')?.summary?.combinedDps).toBe(4500);

    // Build snapshots
    store.savePobBuildSnapshot({
      id: 'snap-1',
      buildId: 'b2',
      label: 'Act 3 Boss',
      level: 45,
      xmlText: serializePobXml(build2),
      summary: fakeSummary,
      createdAtMs: 3100,
    });
    expect(store.listPobBuildSnapshots('b2')).toHaveLength(1);
    store.deletePobBuildSnapshot('snap-1');
    expect(store.listPobBuildSnapshots('b2')).toHaveLength(0);

    // Deleting active build promotes remaining build
    store.deletePobBuild('b2');
    expect(store.getActivePobBuild()?.doc.id).toBe('b1');
    expect(store.getStats().pobBuildCount).toBe(1);

    // Runtime version registry & atomic swap / rollback
    store.upsertPobRuntimeVersion({
      version: '0.25.0',
      tagName: 'v0.25.0',
      archiveSha256: 'aaa',
      manifestSha256: 'bbb',
      treeVersion: '1_0',
      installPath: '/pob/0.25.0',
      smokePassed: true,
      isActive: true,
      isBundled: true,
      installedAtMs: 1000,
    });
    store.upsertPobRuntimeVersion({
      version: '0.26.0',
      tagName: 'v0.26.0',
      archiveSha256: 'ccc',
      manifestSha256: 'ddd',
      treeVersion: '1_0',
      installPath: '/pob/0.26.0',
      smokePassed: true,
      isActive: true,
      isBundled: false,
      installedAtMs: 2000,
    });
    expect(store.getActivePobRuntimeVersion()?.version).toBe('0.26.0');
    expect(store.listPobRuntimeVersions()).toHaveLength(2);
    expect(store.setActivePobRuntimeVersion('0.25.0')).toBe(true);
    expect(store.setActivePobRuntimeVersion('9.9.9')).toBe(false);
    expect(store.getActivePobRuntimeVersion()?.version).toBe('0.25.0');
    store.deletePobRuntimeVersion('0.26.0');
    expect(store.listPobRuntimeVersions()).toHaveLength(1);
    store.close();
  });

  it('migrates v2 runtime tables, round-trips provenance, and rebuilds unreadable build JSON from XML', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poetoolkit-sqlite-v2-'));
    const dbPath = path.join(dir, 'v2.sqlite');
    try {
      // A schema-v2 database: pob_runtime_versions without the provenance columns.
      const legacy = new DatabaseSync(dbPath);
      legacy.exec(`CREATE TABLE pob_runtime_versions (
        version TEXT PRIMARY KEY, tag_name TEXT NOT NULL, archive_sha256 TEXT NOT NULL,
        manifest_sha256 TEXT NOT NULL, tree_version TEXT NOT NULL, install_path TEXT NOT NULL,
        smoke_passed INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 0,
        is_bundled INTEGER NOT NULL DEFAULT 0, installed_at_ms INTEGER NOT NULL)`);
      legacy
        .prepare('INSERT INTO pob_runtime_versions VALUES (?, ?, ?, ?, ?, ?, 1, 1, 1, 1)')
        .run('0.25.0', 'v0.25.0', 'a', 'b', '1_0', '/pob/0.25.0');
      legacy.close();

      const store = new LocalSqliteStore(dbPath);
      expect(store.getStats().schemaVersion).toBe(SQLITE_SCHEMA_VERSION);
      const migrated = store.getActivePobRuntimeVersion();
      expect(migrated?.version).toBe('0.25.0');
      expect(migrated?.commitSha).toBeUndefined();

      store.upsertPobRuntimeVersion({
        ...migrated!,
        version: '0.26.0',
        commitSha: '3d6df1a',
        manifestVerifiedFiles: 1281,
      });
      expect(store.getActivePobRuntimeVersion()).toMatchObject({
        version: '0.26.0',
        commitSha: '3d6df1a',
        manifestVerifiedFiles: 1281,
      });

      // doc_json no longer matches the schema: the build is rebuilt from its canonical XML.
      const build = createBlankPobBuild({ id: 'b-corrupt', name: 'Survivor', level: 42, nowMs: 5000 });
      store.savePobBuild(build, serializePobXml(build));
      store.close();
      const raw = new DatabaseSync(dbPath);
      raw.prepare("UPDATE pob_builds SET doc_json = '{\"broken\":' WHERE id = ?").run('b-corrupt');
      raw.close();

      const reopened = new LocalSqliteStore(dbPath);
      const rebuilt = reopened.getPobBuild('b-corrupt');
      expect(rebuilt?.doc.name).toBe('Survivor');
      expect(rebuilt?.doc.level).toBe(42);
      expect(rebuilt?.doc.createdAtMs).toBe(build.createdAtMs);

      // Both copies unreadable: the build is skipped instead of crashing callers.
      reopened.close();
      const raw2 = new DatabaseSync(dbPath);
      raw2.prepare("UPDATE pob_builds SET xml_text = 'not xml' WHERE id = ?").run('b-corrupt');
      raw2.close();
      const last = new LocalSqliteStore(dbPath);
      expect(last.getPobBuild('b-corrupt')).toBeNull();
      last.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
