/**
 * The system-tray icon and its context menu.
 *
 * The menu has a fixed host section (open, Settings & Plugins, check for updates, quit) and one
 * entry per plugin that declares a `hotkeyAction`, generated from the plugin manifests in
 * registration order and labelled with `manifest.trayLabel` (falling back to `manifest.name`).
 * A new plugin therefore appears in the tray without editing this file.
 *
 * @module
 */
import { app, Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron';
import type { LogicalHotkeyAction } from '@poetoolkit/native-os';
import { resolveAppVersion, resolveRuntimeIcon } from './app-info.js';
import type { MainContext } from './context.js';

/** Runs a logical hotkey action, as the matching hotkey would. */
export type TrayActionDispatcher = (action: LogicalHotkeyAction) => void;

/** Handle to the tray icon created by {@link createTray}. */
export interface TrayController {
  /** Rebuilds the context menu, for example after a plugin was enabled or disabled. */
  refresh(): void;
  /** Removes the icon from the system tray. */
  destroy(): void;
}

const FALLBACK_TRAY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#11131a" stroke="#f2c45a" stroke-width="2"/><polygon points="16,5 26,16 16,27 6,16" fill="#c95b16" stroke="#f7ce68" stroke-width="1.5"/></svg>`;

function showOverlay(ctx: MainContext): void {
  const status = ctx.nativeBridge.overlay.getStatus();
  ctx.nativeBridge.overlay.setMode(status.gameAttached ? 'interactive' : 'companion');
}

/**
 * Builds the tray menu template from the current plugin states.
 *
 * @param ctx - Host context.
 * @param dispatch - Runs the hotkey action of a clicked entry.
 * @returns The menu template: host entries, one entry per hotkey-owning plugin (disabled while
 *   the plugin is disabled), then updates and quit.
 */
export function buildTrayMenuTemplate(
  ctx: MainContext,
  dispatch: TrayActionDispatcher,
): MenuItemConstructorOptions[] {
  const pluginEntries: MenuItemConstructorOptions[] = [];
  for (const { manifest } of ctx.registry.listSnapshots()) {
    const enabled = ctx.registry.isEnabled(manifest.id);
    const action = manifest.hotkeyAction;
    if (action) {
      pluginEntries.push({
        label: manifest.trayLabel ?? manifest.name,
        enabled,
        click: () => dispatch(action),
      });
    }
    for (const secondary of manifest.secondaryHotkeys ?? []) {
      if (!secondary.trayLabel) continue;
      pluginEntries.push({
        label: secondary.trayLabel,
        enabled,
        click: () => dispatch(secondary.action),
      });
    }
  }

  return [
    {
      label: `Open PoEToolkit v${resolveAppVersion()}`,
      click: () => showOverlay(ctx),
    },
    {
      label: 'Settings & Plugins',
      click: () => dispatch('openSettings'),
    },
    { type: 'separator' },
    ...pluginEntries,
    { type: 'separator' },
    {
      label: 'Check for Updates',
      click: () => void ctx.services.updater.checkForUpdates(),
    },
    {
      label: 'Quit PoEToolkit',
      click: () => app.quit(),
    },
  ];
}

/**
 * Creates the tray icon (the packaged tray PNG, or a built-in SVG fallback), its tooltip and
 * menu, and a click handler that shows the overlay.
 *
 * @param ctx - Host context.
 * @param dispatch - Runs the hotkey action of a clicked plugin or Settings entry.
 * @returns The controller, or `null` when the platform has no tray (for example headless CI).
 */
export function createTray(ctx: MainContext, dispatch: TrayActionDispatcher): TrayController | null {
  try {
    const resolved = resolveRuntimeIcon('tray');
    const icon =
      resolved ??
      nativeImage.createFromDataURL(
        `data:image/svg+xml;base64,${Buffer.from(FALLBACK_TRAY_SVG).toString('base64')}`,
      );
    const tray = new Tray(icon.resize({ width: 16, height: 16 }));
    const controller: TrayController = {
      refresh: () => tray.setContextMenu(Menu.buildFromTemplate(buildTrayMenuTemplate(ctx, dispatch))),
      destroy: () => tray.destroy(),
    };
    tray.setToolTip(`PoEToolkit v${resolveAppVersion()} — Path of Exile 2 Overlay`);
    controller.refresh();
    tray.on('click', () => showOverlay(ctx));
    return controller;
  } catch {
    // Non-fatal in headless/CI environments
    return null;
  }
}
