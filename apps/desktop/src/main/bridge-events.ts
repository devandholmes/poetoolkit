/**
 * Forwards native-bridge events (overlay status, `Client.txt` game-log events) to the renderer
 * and runs the Main-side reactions to them.
 *
 * @module
 */
import type { GameLogEvent } from '@poetoolkit/native-os';
import { sendToRenderer, type MainContext } from './context.js';
import type { HotkeyTriggeredEvent } from './ipc-contract.js';
import { focusMainWindowSoon } from './window.js';

/**
 * Subscribes to the native bridge:
 *
 * - overlay status changes are pushed as `event:overlayStatus`;
 * - every game-log event is logged and pushed as `event:gameLog`, and `zone-entered` updates
 *   `ctx.state.currentZone`;
 * - a `vendor-interaction` while the game is attached in `hud-passthrough` mode opens the
 *   `regex-builder` panel in vendor mode, when that plugin is enabled and its
 *   `autoOpenOnVendorDialogue` toggle (mirrored to `settings.vendorAutomation`) is on.
 *
 * @param ctx - Host context.
 */
export function subscribeBridgeEvents(ctx: MainContext): void {
  const { nativeBridge, registry, settings } = ctx;

  nativeBridge.overlay.onStatusChange((status) => {
    sendToRenderer(ctx, 'event:overlayStatus', status);
  });

  nativeBridge.gameLog.onEvent((event: GameLogEvent) => {
    ctx.log('info', 'GAMELOG', event.type, event as unknown as Record<string, unknown>);
    if (event.type === 'zone-entered') {
      ctx.state.currentZone = event.zoneName;
    }
    const mainWindow = ctx.getMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('event:gameLog', event);

      if (
        event.type === 'vendor-interaction' &&
        registry.isEnabled('regex-builder') &&
        settings.get().vendorAutomation.autoOpenOnVendorDialogue &&
        nativeBridge.overlay.getStatus().gameAttached
      ) {
        const status = nativeBridge.overlay.getStatus();
        if (status.mode === 'hud-passthrough') {
          ctx.log('info', 'OVERLAY', 'vendor:auto-open', { npcName: event.npcName });
          mainWindow.webContents.send('event:hotkeyTriggered', {
            action: 'regexBuilder',
            activeModule: 'regex-builder',
            preferredRegexTarget: 'vendor',
          } satisfies HotkeyTriggeredEvent);
          nativeBridge.overlay.setMode('interactive');
          focusMainWindowSoon(ctx);
        }
      }
    }
  });
}
