/**
 * Forwards native-bridge events (overlay status, `Client.txt` game-log events) to the renderer
 * and runs the Main-side reactions to them.
 *
 * @module
 */
import type { BrowserWindow } from 'electron';
import { applySession, findAutoOpenTrigger, type ToolModuleId } from '@poetoolkit/core';
import type { GameLogEvent } from '@poetoolkit/native-os';
import { sendToRenderer, type MainContext } from './context.js';
import type { HotkeyTriggeredEvent } from './ipc-contract.js';
import { focusMainWindowSoon } from './window.js';

/**
 * Opens the panel of the plugin whose `manifest.autoOpenTriggers` reacts to `event`
 * (see `findAutoOpenTrigger`), but only while the overlay is attached to the game in
 * click-through `hud-passthrough` mode. The panel opens like the plugin's hotkey: an
 * `event:hotkeyTriggered` carrying the trigger's `panelParams`, then `interactive` mode and
 * focus.
 *
 * @param ctx - Host context.
 * @param mainWindow - The live overlay window.
 * @param event - The game-log event that occurred.
 * @returns `true` when a panel was opened.
 */
export function openPanelForGameLogEvent(
  ctx: MainContext,
  mainWindow: BrowserWindow,
  event: GameLogEvent,
): boolean {
  const { nativeBridge } = ctx;
  const match = findAutoOpenTrigger(ctx.registry.listSnapshots(), event.type);
  if (!match || !nativeBridge.overlay.getStatus().gameAttached) return false;
  const status = nativeBridge.overlay.getStatus();
  if (status.mode !== 'hud-passthrough') return false;

  const { manifest } = match.plugin;
  ctx.log('info', 'OVERLAY', 'plugin:auto-open', {
    pluginId: manifest.id,
    gameLogEvent: event.type,
  });
  mainWindow.webContents.send('event:hotkeyTriggered', {
    ...match.trigger.panelParams,
    action: manifest.hotkeyAction!,
    activeModule: manifest.id as ToolModuleId,
  } as HotkeyTriggeredEvent);
  nativeBridge.overlay.setMode('interactive');
  focusMainWindowSoon(ctx);
  return true;
}

/**
 * Subscribes to the native bridge:
 *
 * - overlay status changes are pushed as `event:overlayStatus`;
 * - every game-log event is logged and pushed as `event:gameLog`, `zone-entered` updates
 *   `ctx.state.currentZone`, and plugin auto-open triggers run through
 *   {@link openPanelForGameLogEvent} (the regex builder opens in vendor mode on NPC dialogue).
 *
 * @param ctx - Host context.
 */
export function subscribeBridgeEvents(ctx: MainContext): void {
  const { nativeBridge } = ctx;

  nativeBridge.overlay.onStatusChange((status) => {
    sendToRenderer(ctx, 'event:overlayStatus', status);
  });

  nativeBridge.gameLog.onEvent((rawEvent: GameLogEvent) => {
    let event = rawEvent;
    // Keep private chat and character names out of diagnostics.
    const logMeta = event.type === 'whisper'
      ? { type: event.type, direction: event.direction, timestamp: event.timestamp }
      : event.type === 'level-up' ? { ...event, characterName: '[redacted]' } : event;
    ctx.log('info', 'GAMELOG', event.type, logMeta as unknown as Record<string, unknown>);
    if (event.type === 'zone-entered') {
      ctx.state.currentZone = event.zoneName;
      if (ctx.state.addonSession) {
        ctx.state.addonSession = applySession(ctx.state.addonSession, { type: 'zone.entered', zone: event.zoneName }, Date.now());
      }
    } else if (event.type === 'level-up') {
      // Client.txt also logs party members' level-ups; only the player's own character counts.
      // PobService returns undefined when the plugin is disabled (zero side effects).
      const isOwnCharacter = ctx.services.pob.handleLevelUp(event);
      const levelUp = isOwnCharacter !== undefined ? { ...event, isOwnCharacter } : event;
      event = levelUp;
      if (isOwnCharacter) {
        if (ctx.state.addonSession) {
          ctx.state.addonSession = applySession(ctx.state.addonSession, { type: 'player.levelled', level: levelUp.level }, Date.now());
        }
        ctx.state.characterLevel = {
          characterName: levelUp.characterName,
          className: levelUp.className,
          level: levelUp.level,
          updatedAtMs: Date.now(),
        };
      }
    }
    const mainWindow = ctx.getMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('event:gameLog', event);
      openPanelForGameLogEvent(ctx, mainWindow, event);
    }
  });
}
