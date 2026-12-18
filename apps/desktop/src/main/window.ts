/**
 * Creation and focusing of the transparent overlay window.
 *
 * The window options come from `getOverlayWindowOptions()` in `@poetoolkit/native-os`, which
 * carries the Windows DWM safety flags (`thickFrame: false`, `roundedCorners: false`,
 * `backgroundMaterial: 'none'`). This module adds the security hardening: context isolation, no
 * Node integration, web security, no popups, and no navigation away from the renderer bundle.
 *
 * @module
 */
import path from 'node:path';
import { BrowserWindow } from 'electron';
import { getOverlayWindowOptions } from '@poetoolkit/native-os';
import { resolveRuntimeIcon } from './app-info.js';
import type { MainContext } from './context.js';

/**
 * Creates the overlay window and loads the renderer (the Vite dev server when
 * `ELECTRON_RENDERER_URL` is set, otherwise the packaged `renderer/index.html`).
 *
 * @param ctx - Provides the dev logger for blocked navigations.
 * @returns The new window.
 */
export function createMainWindow(ctx: Pick<MainContext, 'log'>): BrowserWindow {
  const overlayOpts = getOverlayWindowOptions();
  const windowIcon = resolveRuntimeIcon('window');
  const win = new BrowserWindow({
    ...overlayOpts,
    width: 1040,
    height: 720,
    minWidth: 420,
    minHeight: 360,
    backgroundColor: '#00000000',
    icon: windowIcon,
    title: 'PoEToolkit — Path of Exile 2 Overlay',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      sandbox: false,
    },
  });

  // Strip native Electron/Windows menu bar completely so DWM never paints a top chrome strip
  win.removeMenu();

  // Security hardening: block untrusted popups and external top-level navigations in the overlay shell
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (ev, targetUrl) => {
    const devOrigin = process.env.ELECTRON_RENDERER_URL;
    if (devOrigin && targetUrl.startsWith(devOrigin)) return;
    if (targetUrl.startsWith('file://')) return;
    ev.preventDefault();
    ctx.log('warn', 'APP', 'security:blocked-navigation', { targetUrl });
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  return win;
}

/**
 * Gives keyboard focus to the overlay window and its web contents after a 25 ms delay, which
 * lets an `interactive` mode switch settle first. Does nothing if the window is gone by then.
 *
 * @param ctx - Provides the main window.
 */
export function focusMainWindowSoon(ctx: Pick<MainContext, 'getMainWindow' | 'nativeBridge'>): void {
  setTimeout(() => {
    // Do not steal focus back from PoE 2 if the renderer already dismissed to hud-passthrough
    // (e.g. pressing Ctrl+Shift+T to close an already-open Passive Tree Overlay).
    if (ctx.nativeBridge.overlay.getStatus().mode !== 'interactive') return;
    const win = ctx.getMainWindow();
    if (win && !win.isDestroyed()) {
      win.focus();
      win.webContents.focus();
    }
  }, 25);
}
