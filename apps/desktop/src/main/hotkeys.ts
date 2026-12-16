/**
 * Global hotkey registration and dispatch.
 *
 * Plugin hotkeys come from each enabled plugin's `manifest.hotkeyAction`
 * (`resolveHotkeyBindings`); host hotkeys (`toggleOverlayMode`, `openSettings`) are always
 * registered. The tray menu dispatches through the same {@link handleHotkeyAction}.
 *
 * @module
 */
import { clipboard, screen } from 'electron';
import {
  findPluginByHotkeyAction,
  parsePoE2Item,
  resolveHotkeyBindings,
  type ToolModuleId,
} from '@poetoolkit/core';
import type { HotkeyRegistration, LogicalHotkeyAction } from '@poetoolkit/native-os';
import type { MainContext } from './context.js';
import type { AnchorPoint, HotkeyTriggeredEvent } from './ipc-contract.js';
import { enrichParsedItem } from './services/economy.js';
import { focusMainWindowSoon } from './window.js';

/**
 * Registers the hotkeys of every enabled plugin plus the host hotkeys with the input adapter,
 * replacing the previous bindings. Call again after a plugin toggle or a hotkey change.
 *
 * @param ctx - Host context.
 */
export function registerHotkeys(ctx: MainContext): void {
  const bindings: HotkeyRegistration[] = resolveHotkeyBindings(
    ctx.settings.get().hotkeys,
    ctx.registry.listSnapshots(),
  ).map(({ action, accelerator }) => ({ action, accelerator, requireGameFocus: false }));

  ctx.nativeBridge.input.setBindings(bindings, (action) => {
    void handleHotkeyAction(ctx, action);
  });
}

function getRelativeCursorAnchor(ctx: MainContext): AnchorPoint | undefined {
  const mainWindow = ctx.getMainWindow();
  if (!mainWindow || mainWindow.isDestroyed()) return undefined;
  const cursor = screen.getCursorScreenPoint();
  const bounds = mainWindow.getBounds();
  return {
    x: Math.max(0, cursor.x - bounds.x),
    y: Math.max(0, cursor.y - bounds.y),
  };
}

/**
 * Runs one logical hotkey action (from the input adapter or the tray menu).
 *
 * - `toggleOverlayMode` cycles the overlay mode.
 * - An action owned by a disabled plugin only shows a toast.
 * - `priceCheck` copies and parses the hovered item first; `openSettings` opens Settings; any
 *   other plugin action opens the panel whose module ID is the owning plugin's ID.
 *
 * The result is pushed as `event:hotkeyTriggered`, then the overlay switches to `interactive`
 * (and takes focus) when the game is attached, or to `companion` otherwise.
 *
 * @param ctx - Host context.
 * @param action - The action to run.
 */
export async function handleHotkeyAction(
  ctx: MainContext,
  action: LogicalHotkeyAction,
): Promise<void> {
  const mainWindow = ctx.getMainWindow();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const { nativeBridge, registry } = ctx;
  const status = nativeBridge.overlay.getStatus();
  ctx.log('info', 'INPUT', 'hotkey:action', {
    action,
    mode: status.mode,
    gameAttached: status.gameAttached,
    gameFocused: status.gameFocused,
  });

  if (action === 'toggleOverlayMode') {
    if (status.gameAttached) {
      if (status.mode === 'interactive') {
        nativeBridge.overlay.focusGameTarget();
      } else {
        nativeBridge.overlay.setMode('interactive');
      }
    } else {
      nativeBridge.overlay.setMode(status.mode === 'hidden' ? 'companion' : 'hidden');
    }
    return;
  }

  // Respect runtime plugin enable/disable state for feature hotkeys
  const owner = findPluginByHotkeyAction(registry.listSnapshots(), action);
  const requiredPluginId = owner?.manifest.id ?? null;
  const opensFullViewportOverlay = Boolean(
    owner?.manifest.secondaryHotkeys?.find((h) => h.action === action)?.opensFullViewportOverlay,
  );
  if (requiredPluginId && !registry.isEnabled(requiredPluginId)) {
    mainWindow.webContents.send('event:hotkeyTriggered', {
      action,
      toastMessage: `Plugin "${requiredPluginId}" is currently disabled. Enable it in Settings → General.`,
    } satisfies HotkeyTriggeredEvent);
    return;
  }

  const anchorPoint = getRelativeCursorAnchor(ctx);
  let payload: HotkeyTriggeredEvent = { action, anchorPoint };

  if (action === 'priceCheck') {
    const rawText = await nativeBridge.input.captureHoveredItemText(clipboard, true);
    const captured = await enrichParsedItem(ctx, rawText ? parsePoE2Item(rawText) : null);

    if (!captured.item && status.gameAttached) {
      mainWindow.webContents.send('event:hotkeyTriggered', {
        action,
        toastMessage: 'Hover an item in Path of Exile 2 before pressing Ctrl+D.',
      } satisfies HotkeyTriggeredEvent);
      return;
    }

    payload = {
      action,
      activeModule: 'price-check',
      capturedItem: captured,
      anchorPoint,
    };
  } else if (action === 'openSettings') {
    payload = { action, activeModule: 'settings', anchorPoint };
  } else if (requiredPluginId && opensFullViewportOverlay) {
    // Declared by the owning manifest (`secondaryHotkeys[].opensFullViewportOverlay`).
    payload = {
      action,
      activeModule: requiredPluginId as ToolModuleId,
      openFullViewportOverlay: true,
      anchorPoint,
    };
  } else if (requiredPluginId) {
    // Any other plugin-owned hotkey opens that plugin's panel (its manifest id is its module id).
    payload = { action, activeModule: requiredPluginId as ToolModuleId, anchorPoint };
  }

  mainWindow.webContents.send('event:hotkeyTriggered', payload);

  if (status.gameAttached) {
    nativeBridge.overlay.setMode('interactive');
    focusMainWindowSoon(ctx);
  } else {
    nativeBridge.overlay.setMode('companion');
  }
}
