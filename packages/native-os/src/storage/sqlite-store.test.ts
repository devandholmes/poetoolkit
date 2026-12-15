import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StashSyncSnapshot } from '@poetoolkit/core';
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
});
