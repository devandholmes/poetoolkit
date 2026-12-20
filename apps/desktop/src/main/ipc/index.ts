/**
 * Registers every renderer-to-Main IPC channel. Each `<area>` of channels lives in its own module
 * with a `register…Handlers(ctx)` function; add a new area here.
 *
 * @module
 */
import type { MainContext } from '../context.js';
import { registerAddonHandlers } from './addons.js';
import { registerAppHandlers } from './app.js';
import { registerCodexHandlers } from './codex.js';
import { registerMarketHandlers } from './market.js';
import { registerOverlayHandlers } from './overlay.js';
import { registerPluginHandlers } from './plugins.js';
import { registerPobHandlers } from './pob.js';
import { registerRegexHandlers } from './regex.js';
import { registerSettingsHandlers } from './settings.js';
import { registerStashHandlers } from './stash.js';
import { registerStorageHandlers } from './storage.js';
import { registerSystemHandlers } from './system.js';
import { registerUpdaterHandlers } from './updater.js';

export { createHandleIpc, type HandleIpc } from './handle-ipc.js';

/**
 * Registers all IPC handlers. Call once, after every member of `ctx` exists and before the
 * renderer is loaded.
 *
 * @param ctx - Host context.
 */
export function registerIpcHandlers(ctx: MainContext): void {
  registerAppHandlers(ctx);
  registerAddonHandlers(ctx);
  registerPluginHandlers(ctx);
  registerStorageHandlers(ctx);
  registerUpdaterHandlers(ctx);
  registerSettingsHandlers(ctx);
  registerSystemHandlers(ctx);
  registerOverlayHandlers(ctx);
  registerMarketHandlers(ctx);
  registerRegexHandlers(ctx);
  registerStashHandlers(ctx);
  registerCodexHandlers(ctx);
  registerPobHandlers(ctx);
}
