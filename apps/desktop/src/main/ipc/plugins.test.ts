import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginMutationResult } from '../ipc-contract.js';
import { invokeIpc, resetElectronMock } from '../testing/electron-mock.js';
import { createTestContext, type TestContext } from '../testing/fake-context.js';
import { registerPluginHandlers } from './plugins.js';

vi.mock('electron', () => import('../testing/electron-mock.js'));

describe('plugins:* IPC handlers', () => {
  let t: TestContext;

  beforeEach(async () => {
    resetElectronMock();
    t = await createTestContext();
    registerPluginHandlers(t.ctx);
  });
  afterEach(() => t.cleanup());

  it('lists plugin snapshots', async () => {
    const plugins = await invokeIpc<Array<{ manifest: { id: string } }>>('plugins:list');
    expect(plugins.map((p) => p.manifest.id)).toEqual([
      'price-check',
      'regex-builder',
      'item-lookup',
      'pob',
      'community-addons',
    ]);
  });

  it('toggles a plugin, persists it, and refreshes hotkeys and the tray', async () => {
    const res = await invokeIpc<PluginMutationResult>('plugins:setEnabled', 'item-lookup', false);
    expect(res.ok).toBe(true);
    expect(res.plugins.find((p) => p.manifest.id === 'item-lookup')?.enabled).toBe(false);
    expect(res.settings.plugins['item-lookup']?.enabled).toBe(false);
    expect(t.ctx.settings.get().plugins['item-lookup']?.enabled).toBe(false);
    expect(t.ctx.registerHotkeys).toHaveBeenCalledTimes(1);
    expect(t.ctx.refreshTrayMenu).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed and failing toggles without throwing', async () => {
    const bad = await invokeIpc<PluginMutationResult>('plugins:setEnabled', 'item-lookup', 'no');
    expect(bad).toMatchObject({ ok: false, error: 'Invalid plugin toggle payload.' });

    const unknown = await invokeIpc<PluginMutationResult>('plugins:setEnabled', 'nope', true);
    expect(unknown.ok).toBe(false);
    expect(unknown.error).toMatch(/nope/);
    expect(t.ctx.registerHotkeys).not.toHaveBeenCalled();
  });

  it('stores a config patch only in the plugin config (no legacy settings mirror)', async () => {
    const before = t.ctx.settings.get();
    const res = await invokeIpc<PluginMutationResult>('plugins:updateConfig', 'regex-builder', {
      autoShowTownPresetBar: false,
      showStashOverlayArrows: false,
    });
    expect(res.ok).toBe(true);
    expect(res.settings.plugins['regex-builder']?.config).toMatchObject({
      autoShowTownPresetBar: false,
      showStashOverlayArrows: false,
    });
    expect(res.settings.vendorAutomation).toEqual(before.vendorAutomation);
    expect(res.settings.stashSearch.showOverlayArrows).toBe(before.stashSearch.showOverlayArrows);
  });

  it('rejects invalid config patches and keeps the previous config', async () => {
    const malformed = await invokeIpc<PluginMutationResult>('plugins:updateConfig', 'price-check', null);
    expect(malformed).toMatchObject({ ok: false, error: 'Invalid plugin configuration payload.' });

    const invalid = await invokeIpc<PluginMutationResult>('plugins:updateConfig', 'price-check', {
      autoSearchOnCapture: 'yes',
    });
    expect(invalid.ok).toBe(false);
    expect(t.ctx.registry.getConfig('price-check')).toMatchObject({ autoSearchOnCapture: false });
  });

  it('resets a config to its defaults and persists it', async () => {
    await invokeIpc('plugins:updateConfig', 'price-check', { autoSearchOnCapture: true });
    const res = await invokeIpc<PluginMutationResult>('plugins:resetConfig', 'price-check');
    expect(res.ok).toBe(true);
    expect(res.settings.plugins['price-check']?.config).toMatchObject({ autoSearchOnCapture: false });

    expect(await invokeIpc<PluginMutationResult>('plugins:resetConfig', 42)).toMatchObject({
      ok: false,
      error: 'Invalid plugin ID.',
    });
    expect((await invokeIpc<PluginMutationResult>('plugins:resetConfig', 'nope')).ok).toBe(false);
  });
});
