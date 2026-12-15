/**
 * IPC: GitHub Releases update check, download, and install (`updater:*`).
 *
 * @module
 */
import { UPDATE_CHECK_TTL_MS } from '../constants.js';
import type { MainContext } from '../context.js';
import { createHandleIpc } from './handle-ipc.js';

/**
 * Registers `updater:check` (which also throttles the next automatic startup check),
 * `updater:download`, and `updater:installAndRestart`.
 *
 * @param ctx - Host context.
 */
export function registerUpdaterHandlers(ctx: MainContext): void {
  const handleIpc = createHandleIpc(ctx);
  const { localDb } = ctx;
  const updater = ctx.services.updater;

  handleIpc('updater:check', async () => {
    const res = await updater.checkForUpdates();
    localDb.setCachedApi('updater:lastCheck', 'updater', { checkedAtMs: Date.now() }, UPDATE_CHECK_TTL_MS);
    return res;
  });

  handleIpc('updater:download', async () => updater.downloadUpdate());

  handleIpc('updater:installAndRestart', async () => updater.installAndRestart());
}
