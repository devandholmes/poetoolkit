/**
 * IPC: overlay mode, mouse passthrough, game focus, minimize, and close (`overlay:*`).
 *
 * @module
 */
import { app } from 'electron';
import type { OverlayMode } from '@poetoolkit/native-os';
import type { MainContext } from '../context.js';
import { createHandleIpc } from './handle-ipc.js';

/**
 * Registers `overlay:setMode`, `overlay:setMousePassthrough`, `overlay:focusGame`,
 * `overlay:minimize`, and `overlay:close`.
 *
 * Mouse passthrough is delegated to the overlay adapter, which owns the 80 ms cursor watchdog
 * that restores click-through in HUD mode.
 *
 * @param ctx - Host context.
 */
export function registerOverlayHandlers(ctx: MainContext): void {
  const handleIpc = createHandleIpc(ctx);
  const overlay = ctx.nativeBridge.overlay;

  handleIpc(
    'overlay:setMode',
    async (_ev, mode: OverlayMode) => {
      overlay.setMode(mode);
      return overlay.getStatus();
    },
    (mode) => ({ mode }),
  );

  handleIpc(
    'overlay:setMousePassthrough',
    async (
      _ev,
      ignore: boolean,
      forward: boolean = true,
      interactiveRect?: { x: number; y: number; width: number; height: number },
    ) => {
      overlay.setMousePassthrough(ignore, forward, interactiveRect);
    },
  );

  handleIpc('overlay:focusGame', async () => {
    overlay.focusGameTarget();
  });

  handleIpc('overlay:minimize', async () => {
    const status = overlay.getStatus();
    if (status.gameAttached) {
      overlay.focusGameTarget();
    } else {
      ctx.getMainWindow()?.minimize();
    }
  });

  handleIpc('overlay:close', async () => {
    app.quit();
  });
}
