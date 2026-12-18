/**
 * Electron Main entry point: starts {@link bootstrap} when Electron is ready and releases the
 * long-lived resources on shutdown.
 *
 * The Main process is split into focused modules that all receive one explicit `MainContext`
 * (`context.ts`): `bootstrap.ts` (startup order), `ipc/` (one `register…Handlers(ctx)` per channel
 * area), `services/` (economy, leagues, stash, account, startup tasks), `hotkeys.ts`, `tray.ts`,
 * `bridge-events.ts`, `window.ts`, `settings-migrations.ts`, and `diagnostics.ts`.
 *
 * @module
 */
import { app, protocol } from 'electron';
import { bootstrap, releaseMainResources, type MainResources } from './bootstrap.js';
import { POB_ASSET_SCHEME_PRIVILEGES } from './pob/asset-protocol.js';

const resources: MainResources = {};

// Custom schemes must be registered before the app is ready.
protocol.registerSchemesAsPrivileged([POB_ASSET_SCHEME_PRIVILEGES]);

app.whenReady().then(() => {
  void bootstrap(resources);
});

app.on('window-all-closed', () => {
  resources.debug?.logger.log('info', 'APP', 'window-all-closed');
  releaseMainResources(resources);
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  resources.debug?.logger.log('info', 'APP', 'will-quit');
  releaseMainResources(resources);
});
