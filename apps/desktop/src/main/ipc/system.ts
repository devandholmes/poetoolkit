/**
 * IPC: browsers and file pickers (`system:*`) and outward actions: opening links, the visible
 * Trade2 sign-in window, and copying text (`actions:*`).
 *
 * @module
 */
import { clipboard, dialog, shell } from 'electron';
import type { MainContext } from '../context.js';
import { openPoeAuthWindow } from '../services/account.js';
import { createHandleIpc } from './handle-ipc.js';

/**
 * Registers `system:getInstalledBrowsers`, `system:pickCustomBrowserExecutable`,
 * `system:pickClientLogFile`, `actions:openExternalUrl`, `actions:openTradeLoginWindow`, and
 * `actions:copyText`.
 *
 * @param ctx - Host context.
 */
export function registerSystemHandlers(ctx: MainContext): void {
  const handleIpc = createHandleIpc(ctx);
  const { settings, nativeBridge } = ctx;

  handleIpc('system:getInstalledBrowsers', async () => {
    return nativeBridge.browser.detectInstalledBrowsers();
  });

  handleIpc('system:pickCustomBrowserExecutable', async () => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Browser Executable',
      filters: [{ name: 'Executable', extensions: ['exe', 'app', 'sh', '*'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const picked = res.filePaths[0];
    settings.update({
      preferredBrowserId: 'custom',
      customBrowserPath: picked,
    });
    return picked;
  });

  handleIpc(
    'actions:openExternalUrl',
    async (_ev, url: string) => {
      const cur = settings.get();
      return nativeBridge.browser.openUrl(url, {
        browserId: cur.preferredBrowserId,
        customExecutablePath: cur.customBrowserPath,
        fallbackOpenExternal: (targetUrl) => shell.openExternal(targetUrl),
      });
    },
    (url) => ({ url }),
  );

  handleIpc('actions:openTradeLoginWindow', async () => {
    await openPoeAuthWindow(ctx, {
      url: 'https://www.pathofexile.com/trade2',
      title: 'Sign in to Path of Exile 2 Trade (PoEToolkit)',
      autoCloseOnAccountDetect: false,
    });
  });

  handleIpc(
    'actions:copyText',
    async (_ev, text: string) => {
      await clipboard.writeText(text);
    },
    (text) => ({ chars: text.length }),
  );

  handleIpc('system:pickClientLogFile', async () => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Path of Exile 2 Client.txt',
      filters: [{ name: 'Log Files', extensions: ['txt', 'log'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const picked = res.filePaths[0];
    settings.update({ clientLogPath: picked });
    await nativeBridge.gameLog.start(picked);
    return picked;
  });
}
