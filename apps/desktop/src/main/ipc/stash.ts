/**
 * IPC: public stash sync, account detection, snapshot import and clearing, and Stash Rail
 * configuration (`stash:*`).
 *
 * @module
 */
import fs from 'node:fs';
import { dialog } from 'electron';
import {
  mergeStashTabOrder,
  parseImportedStashSnapshotJson,
  type StashRailCalibration,
  type StashSearchConfig,
  type StashSyncSnapshot,
} from '@poetoolkit/core';
import type { MainContext } from '../context.js';
import { detectPoeAccountSilent, openPoeAuthWindow } from '../services/account.js';
import { syncStashWithSqliteCache } from '../services/stash.js';
import { createHandleIpc } from './handle-ipc.js';

/**
 * Registers `stash:syncPublic`, `stash:detectAccount`, `stash:importSnapshotFile`,
 * `stash:clearSnapshot`, and `stash:updateConfig`.
 *
 * `stash:detectAccount` opens the visible `pathofexile.com` sign-in window when silent
 * detection fails and `openLoginIfNeeded` is not `false`.
 *
 * @param ctx - Host context.
 */
export function registerStashHandlers(ctx: MainContext): void {
  const handleIpc = createHandleIpc(ctx);
  const { settings, localDb, state } = ctx;

  handleIpc(
    'stash:syncPublic',
    async (_ev, accountNameOverride?: string, force: boolean = true) => {
      const snap = await syncStashWithSqliteCache(ctx, accountNameOverride, force);
      ctx.log('info', 'STASH', 'syncPublic:done', {
        accountName: snap.accountName,
        league: snap.league,
        items: snap.items.length,
        tabs: snap.tabs.length,
        error: snap.error,
      });
      return snap;
    },
    (accountName, force) => ({ accountName, force }),
  );

  handleIpc(
    'stash:detectAccount',
    async (_ev, openLoginIfNeeded: boolean = true) => {
      const result = await detectPoeAccountSilent(ctx);
      if (!result.accountName && openLoginIfNeeded) {
        void openPoeAuthWindow(ctx, {
          url: 'https://www.pathofexile.com/my-account',
          title: 'Sign in to Path of Exile (Auto-Detect AccountName)',
          autoCloseOnAccountDetect: true,
        });
      }
      return result;
    },
    (openLoginIfNeeded) => ({ openLoginIfNeeded }),
  );

  handleIpc('stash:importSnapshotFile', async () => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Import PoE 2 Stash Snapshot JSON',
      filters: [{ name: 'JSON Files', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    try {
      const raw = fs.readFileSync(res.filePaths[0], 'utf8');
      const snapshot = parseImportedStashSnapshotJson(raw, settings.get().league);
      state.stashSnapshot = snapshot;
      localDb.saveStashSnapshot(snapshot);
      if (snapshot.tabs.length > 0) {
        const latest = settings.get();
        const mergedTabs = mergeStashTabOrder(latest.stashSearch.tabOrder, snapshot.tabs);
        settings.update({
          stashSearch: {
            ...latest.stashSearch,
            tabOrder: mergedTabs,
          },
        });
      }
      return snapshot;
    } catch (err) {
      return {
        source: 'local-snapshot',
        accountName: 'Import Error',
        league: settings.get().league,
        syncedAtMs: Date.now(),
        tabs: [],
        items: [],
        totalReportedByApi: 0,
        error: err instanceof Error ? err.message : 'Invalid JSON stash snapshot file.',
      } satisfies StashSyncSnapshot;
    }
  });

  handleIpc('stash:clearSnapshot', async () => {
    state.stashSnapshot = null;
    localDb.clearStash();
  });

  handleIpc(
    'stash:updateConfig',
    async (
      _ev,
      patch: Partial<Omit<StashSearchConfig, 'rail'>> & { rail?: Partial<StashRailCalibration> },
    ) => {
      const current = settings.get();
      return settings.update({
        stashSearch: {
          ...current.stashSearch,
          ...patch,
          rail: {
            ...current.stashSearch.rail,
            ...(patch.rail ?? {}),
          },
        },
      });
    },
    (patch) => ({ keys: Object.keys(patch) }),
  );
}
