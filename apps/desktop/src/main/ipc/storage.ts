/**
 * IPC: UI drafts and SQLite statistics (`storage:*`).
 *
 * @module
 */
import type { MainContext } from '../context.js';
import { createHandleIpc } from './handle-ipc.js';

/**
 * Registers `storage:saveUiDraft`, `storage:getStats`, and `storage:clearApiCache`.
 *
 * @param ctx - Host context.
 */
export function registerStorageHandlers(ctx: MainContext): void {
  const handleIpc = createHandleIpc(ctx);
  const { localDb } = ctx;

  handleIpc(
    'storage:saveUiDraft',
    async (_ev, key: 'regexDraft' | 'wikiSearchDraft', draft: Record<string, unknown>) => {
      localDb.setJson(`ui_draft:${key}`, draft);
    },
  );

  handleIpc('storage:getStats', async () => localDb.getStats());

  handleIpc('storage:clearApiCache', async () => {
    localDb.clearApiCache();
    return localDb.getStats();
  });
}
