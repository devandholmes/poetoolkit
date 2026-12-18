/**
 * IPC: initial renderer state (`app:getInitialState`) and renderer action logging
 * (`debug:logAction`).
 *
 * @module
 */
import { ipcMain } from 'electron';
import type { DebugLogLevel, DebugLogScope } from '@poetoolkit/core';
import { resolveAppVersion } from '../app-info.js';
import type { MainContext } from '../context.js';
import type { InitialAppState } from '../ipc-contract.js';
import { createHandleIpc } from './handle-ipc.js';

/**
 * Registers `app:getInitialState` and the fire-and-forget `debug:logAction` listener.
 *
 * @param ctx - Host context.
 */
export function registerAppHandlers(ctx: MainContext): void {
  const handleIpc = createHandleIpc(ctx);
  const { settings, registry, nativeBridge, localDb, services, state, debug } = ctx;

  ipcMain.on(
    'debug:logAction',
    (
      _ev,
      scope: DebugLogScope,
      event: string,
      meta?: Record<string, unknown>,
      level: DebugLogLevel = 'info',
    ) => {
      ctx.log(level, scope, event, meta);
    },
  );

  handleIpc('app:getInitialState', async (): Promise<InitialAppState> => {
    return {
      appVersion: resolveAppVersion(),
      settings: settings.get(),
      plugins: registry.listSnapshots(),
      overlayStatus: nativeBridge.overlay.getStatus(),
      economy: services.economy.getSnapshot(),
      rateLimit: services.trade.getRateLimitSnapshot(),
      availableLeagues: state.availableLeagues,
      leagueDetection: state.leagueDetection,
      installedBrowsers: nativeBridge.browser.detectInstalledBrowsers(),
      currentZone: state.currentZone,
      characterLevel: state.characterLevel,
      stashSnapshot: state.stashSnapshot,
      pobRuntimeStatus: services.pob.getRuntimeStatus(),
      pobBuilds: services.pob.listBuilds(),
      pobActiveBuild: services.pob.getActiveBuild(),
      updateState: services.updater.getState(),
      dbStats: localDb.getStats(),
      persistedDrafts: {
        regexDraft: localDb.getJson<Record<string, unknown>>('ui_draft:regexDraft'),
        wikiSearchDraft: localDb.getJson<Record<string, unknown>>('ui_draft:wikiSearchDraft'),
      },
      debugLoggingEnabled: Boolean(debug.enabled),
      debugLogPath: debug.logFilePath ?? null,
    };
  });
}
