/**
 * Isolated, self-exiting runs used by tooling: the documentation screenshot capture
 * (`POETOOLKIT_CAPTURE_DIR`) and the headless smoke test (`POETOOLKIT_SMOKE_TEST=1`, run by
 * `npm run smoke`). Both use a temporary user-data directory and exit the app when done.
 *
 * @module
 */
import fs from 'node:fs';
import path from 'node:path';
import { app, type BrowserWindow } from 'electron';
import { BUILTIN_PLUGINS } from '@poetoolkit/core';
import { resolveAppVersion } from './app-info.js';
import type { MainContext } from './context.js';

/**
 * Releases the native bridge, SQLite, and the dev logger and removes the temporary user-data
 * directory. Called right before an isolated run exits.
 */
export type IsolatedRunCleanup = () => void;

/**
 * Once the renderer has loaded, clicks through the Price Check, Regex, Wiki & Guides, and
 * Settings tabs in Companion mode, saves a PNG of each to `outDir`, cleans up, and exits with
 * code 0.
 *
 * @param ctx - Host context.
 * @param mainWindow - The overlay window.
 * @param outDir - Directory for `<tab-id>.png` files (created if missing).
 * @param cleanup - Releases resources before exit.
 */
export function runScreenshotCapture(
  ctx: MainContext,
  mainWindow: BrowserWindow,
  outDir: string,
  cleanup: IsolatedRunCleanup,
): void {
  fs.mkdirSync(outDir, { recursive: true });
  mainWindow.webContents.once('did-finish-load', async () => {
    mainWindow.show();
    ctx.nativeBridge.overlay.setMode('companion');
    const tabs = [
      { id: 'price-check' as const, label: 'Price Check' },
      { id: 'regex-builder' as const, label: 'Regex' },
      { id: 'item-lookup' as const, label: 'Wiki & Guides' },
      { id: 'pob' as const, label: 'PoB' },
      { id: 'settings' as const, label: 'Settings' },
    ];
    await new Promise((r) => setTimeout(r, 1100));
    for (const tab of tabs) {
      await mainWindow.webContents.executeJavaScript(`
        (() => {
          const buttons = Array.from(document.querySelectorAll('header nav button'));
          const match = buttons.find((b) => b.textContent && b.textContent.trim() === ${JSON.stringify(tab.label)});
          if (match) match.click();
        })()
      `);
      await new Promise((r) => setTimeout(r, 650));
      await mainWindow.webContents.executeJavaScript(
        'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))',
      );
      await new Promise((r) => setTimeout(r, 150));
      const img = await mainWindow.webContents.capturePage();
      fs.writeFileSync(path.join(outDir, `${tab.id}.png`), img.toPNG());
    }
    cleanup();
    app.exit(0);
  });
}

/**
 * Once the renderer has loaded, runs the end-to-end plugin check over the real IPC bridge
 * (list, disable, update config, reset config, re-enable, and SQLite persistence), prints a JSON
 * report with `smokeTest: 'PASS' | 'FAIL'`, cleans up, and exits with code 0 on pass or 1 on
 * failure. The test fails on any renderer `console.error`.
 *
 * @param ctx - Host context.
 * @param mainWindow - The overlay window.
 * @param cleanup - Releases resources before exit.
 */
export function runSmokeTest(
  ctx: MainContext,
  mainWindow: BrowserWindow,
  cleanup: IsolatedRunCleanup,
): void {
  const { nativeBridge, localDb, settings } = ctx;
  const rendererErrors: string[] = [];
  mainWindow.webContents.on('console-message', (event) => {
    if (event.level === 'error') rendererErrors.push(event.message);
  });
  mainWindow.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      // End-to-end IPC + PluginRegistry + SQLite persistence verification
      let pluginE2E = { ok: false, detail: 'not-run' };
      try {
        const e2eResult = await mainWindow.webContents.executeJavaScript(`
          (async () => {
            const api = window.poetoolkit;
            const initial = await api.listPlugins();
            const disabled = await api.setPluginEnabled('item-lookup', false);
            const updated = await api.updatePluginConfig('price-check', { autoSearchOnCapture: true });
            const reset = await api.resetPluginConfig('price-check');
            const reenabled = await api.setPluginEnabled('item-lookup', true);
            const host = 'community-addons';
            const enabled = await api.setPluginEnabled(host, true);
            const staged = await api.addons({ action: 'sample', sample: 'navigator' });
            const id = staged.preview.route.id;
            const installed = await api.addons({
              action: 'commit', token: staged.preview.token, revision: staged.revision,
            });
            const granted = await api.addons({ action: 'grant', id, revision: installed.revision });
            const revoked = await api.addons({ action: 'revoke', id, revision: granted.revision });
            const stopped = await api.setPluginEnabled(host, false);
            return {
              routeOk: enabled.ok && stopped.ok && staged.preview.bundled === true &&
                installed.entries[0]?.enabled === false && installed.entries[0]?.grant === null &&
                granted.entries[0]?.enabled === true && revoked.entries[0]?.enabled === false &&
                revoked.entries[0]?.grant === null,
              initialCount: initial.length,
              disabledOk: disabled.ok && disabled.plugins.find((p) => p.manifest.id === 'item-lookup')?.enabled === false,
              updatedOk: updated.ok && updated.plugins.find((p) => p.manifest.id === 'price-check')?.config?.autoSearchOnCapture === true,
              resetOk: reset.ok && reset.plugins.find((p) => p.manifest.id === 'price-check')?.config?.autoSearchOnCapture === false,
              reenabledOk: reenabled.ok && reenabled.plugins.find((p) => p.manifest.id === 'item-lookup')?.enabled === true,
            };
          })()
        `);
        const persisted = settings.get().plugins;
        const saved = localDb.getJson<{ entries: { enabled: boolean; grant: string | null }[] }>(
          'plugin:community-addons:inventory:v1',
        );
        const allPassed =
          e2eResult.routeOk &&
          saved?.entries[0]?.enabled === false &&
          saved.entries[0].grant === null &&
          e2eResult.initialCount === BUILTIN_PLUGINS.length &&
          e2eResult.disabledOk &&
          e2eResult.updatedOk &&
          e2eResult.resetOk &&
          e2eResult.reenabledOk &&
          persisted?.['item-lookup']?.enabled === true;
        pluginE2E = {
          ok: allPassed,
          detail: JSON.stringify(e2eResult),
        };
      } catch (err) {
        pluginE2E = {
          ok: false,
          detail: err instanceof Error ? err.message : String(err),
        };
      }

      const status = nativeBridge.overlay.getStatus();
      const passed = rendererErrors.length === 0 && pluginE2E.ok;
      console.log(
        JSON.stringify(
          {
            smokeTest: passed ? 'PASS' : 'FAIL',
            appVersion: resolveAppVersion(),
            platform: nativeBridge.platform,
            overlayDriver: status.driverName,
            overlayMode: status.mode,
            gameAttached: status.gameAttached,
            inputDriver: nativeBridge.input.driverName,
            sqliteReady: Boolean(localDb),
            sqliteStats: localDb.getStats(),
            pluginE2E,
            browsersDetected: nativeBridge.browser.detectInstalledBrowsers().map((b) => b.name),
            rendererErrors,
          },
          null,
          2,
        ),
      );
      cleanup();
      app.exit(passed ? 0 : 1);
    }, 650);
  });
}
