/**
 * IPC: settings updates, panel layouts, hotkey reset (`settings:*`), and the league list and
 * detection (`leagues:*`).
 *
 * @module
 */
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_PANEL_LAYOUTS,
  type AppSettings,
  type OverlayPanelId,
  type PanelLayoutConfig,
} from '@poetoolkit/core';
import { sendToRenderer, type MainContext } from '../context.js';
import type { LeagueSyncPayload } from '../ipc-contract.js';
import { refreshAndCacheEconomy } from '../services/economy.js';
import { fetchPoe2Leagues, syncAndAutoDetectLeague } from '../services/leagues.js';
import { createHandleIpc } from './handle-ipc.js';

/**
 * Registers `settings:update`, `settings:updatePanelLayout`, `settings:resetPanelLayouts`,
 * `settings:resetHotkeys`, `leagues:fetch`, and `leagues:detect`.
 *
 * `settings:update` applies side effects for the keys it changes: hotkeys are re-registered,
 * the `Client.txt` watcher is restarted or stopped, and a league change loads that league's
 * cached stash and refreshes its economy (pushed as `event:stashSynced` / `event:leagueSync`).
 *
 * @param ctx - Host context.
 */
export function registerSettingsHandlers(ctx: MainContext): void {
  const handleIpc = createHandleIpc(ctx);
  const { settings, nativeBridge, localDb, state } = ctx;

  handleIpc(
    'settings:update',
    async (_ev, patch: Partial<AppSettings>) => {
      const prev = settings.get();
      const next = settings.update(patch);

      if (patch.hotkeys) {
        ctx.registerHotkeys();
      }
      if (patch.clientLogPath !== undefined && patch.clientLogPath !== prev.clientLogPath) {
        if (patch.clientLogPath) {
          await nativeBridge.gameLog.start(patch.clientLogPath);
        } else {
          nativeBridge.gameLog.stop();
        }
      }
      if (patch.league && patch.league !== prev.league) {
        const cachedStash = localDb.getLatestStashSnapshot(patch.league);
        if (cachedStash) {
          state.stashSnapshot = cachedStash;
          ctx.getMainWindow()?.webContents.send('event:stashSynced', cachedStash);
        }
        void refreshAndCacheEconomy(ctx, patch.league).then((economy) => {
          sendToRenderer(ctx, 'event:leagueSync', {
            availableLeagues: state.availableLeagues,
            leagueDetection: state.leagueDetection,
            settings: next,
            economy,
          } satisfies LeagueSyncPayload);
        });
      }
      return next;
    },
    (patch) => ({ keys: Object.keys(patch) }),
  );

  handleIpc(
    'settings:updatePanelLayout',
    async (_ev, panelId: OverlayPanelId, patch: Partial<PanelLayoutConfig>) => {
      const current = settings.get();
      const existing = current.panelLayouts[panelId] ?? DEFAULT_PANEL_LAYOUTS[panelId];
      return settings.update({
        panelLayouts: {
          ...current.panelLayouts,
          [panelId]: {
            ...existing,
            ...patch,
          },
        },
      });
    },
    (panelId, patch) => ({ panelId, ...patch }),
  );

  handleIpc('settings:resetPanelLayouts', async () => {
    return settings.update({
      panelLayouts: { ...DEFAULT_PANEL_LAYOUTS },
    });
  });

  handleIpc('settings:resetHotkeys', async () => {
    const next = settings.update({
      hotkeys: { ...DEFAULT_APP_SETTINGS.hotkeys },
    });
    ctx.registerHotkeys();
    return next;
  });

  handleIpc('leagues:fetch', async () => fetchPoe2Leagues(ctx, true));

  handleIpc('leagues:detect', async () => syncAndAutoDetectLeague(ctx, true));
}
