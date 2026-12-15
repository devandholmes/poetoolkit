/**
 * IPC: plugin listing, enable/disable, config update, and config reset (`plugins:*`).
 *
 * These handlers are plugin-agnostic: they validate the payload, call the
 * {@link PluginRegistry}, persist `settings.plugins` (plus any legacy mirror, see
 * `legacy-settings.ts`), and never throw to the renderer. Failures come back as
 * `{ ok: false, error }` with the unchanged snapshots.
 *
 * @module
 */
import type { MainContext } from '../context.js';
import type { PluginMutationResult } from '../ipc-contract.js';
import { persistPluginConfig } from '../legacy-settings.js';
import { createHandleIpc } from './handle-ipc.js';

/**
 * Registers `plugins:list`, `plugins:setEnabled`, `plugins:updateConfig`, and
 * `plugins:resetConfig`. Toggling a plugin re-registers hotkeys and rebuilds the tray menu.
 *
 * @param ctx - Host context.
 */
export function registerPluginHandlers(ctx: MainContext): void {
  const handleIpc = createHandleIpc(ctx);
  const { registry, settings } = ctx;

  handleIpc('plugins:list', async () => registry.listSnapshots());

  handleIpc(
    'plugins:setEnabled',
    async (_ev, pluginId: string, enabled: boolean): Promise<PluginMutationResult> => {
      if (typeof pluginId !== 'string' || typeof enabled !== 'boolean') {
        return {
          ok: false,
          plugins: registry.listSnapshots(),
          settings: settings.get(),
          error: 'Invalid plugin toggle payload.',
        };
      }
      try {
        await registry.setEnabled(pluginId, enabled);
        const nextSettings = settings.update({
          plugins: registry.exportPersistedStates(),
        });
        ctx.registerHotkeys();
        ctx.refreshTrayMenu();
        return {
          ok: true,
          plugins: registry.listSnapshots(),
          settings: nextSettings,
        };
      } catch (err) {
        return {
          ok: false,
          plugins: registry.listSnapshots(),
          settings: settings.get(),
          error: err instanceof Error ? err.message : 'Unable to toggle plugin.',
        };
      }
    },
    (pluginId, enabled) => ({ pluginId, enabled }),
  );

  handleIpc(
    'plugins:updateConfig',
    async (
      _ev,
      pluginId: string,
      patch: Record<string, unknown>,
    ): Promise<PluginMutationResult> => {
      if (typeof pluginId !== 'string' || !patch || typeof patch !== 'object') {
        return {
          ok: false,
          plugins: registry.listSnapshots(),
          settings: settings.get(),
          error: 'Invalid plugin configuration payload.',
        };
      }
      try {
        const snap = await registry.updatePluginConfig(pluginId, patch);
        const nextSettings = persistPluginConfig(ctx, pluginId, snap.config);
        return {
          ok: true,
          plugins: registry.listSnapshots(),
          settings: nextSettings,
        };
      } catch (err) {
        return {
          ok: false,
          plugins: registry.listSnapshots(),
          settings: settings.get(),
          error: err instanceof Error ? err.message : 'Invalid plugin configuration.',
        };
      }
    },
    (pluginId, patch) => ({ pluginId, keys: patch && typeof patch === 'object' ? Object.keys(patch) : [] }),
  );

  handleIpc(
    'plugins:resetConfig',
    async (_ev, pluginId: string): Promise<PluginMutationResult> => {
      if (typeof pluginId !== 'string') {
        return {
          ok: false,
          plugins: registry.listSnapshots(),
          settings: settings.get(),
          error: 'Invalid plugin ID.',
        };
      }
      try {
        const snap = await registry.resetPluginConfig(pluginId);
        const nextSettings = persistPluginConfig(ctx, pluginId, snap.config);
        return {
          ok: true,
          plugins: registry.listSnapshots(),
          settings: nextSettings,
        };
      } catch (err) {
        return {
          ok: false,
          plugins: registry.listSnapshots(),
          settings: settings.get(),
          error: err instanceof Error ? err.message : 'Failed to reset plugin configuration.',
        };
      }
    },
    (pluginId) => ({ pluginId }),
  );
}
