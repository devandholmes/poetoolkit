import { describe, expect, it } from 'vitest';
import { DEFAULT_APP_SETTINGS } from '../modules/manifest.js';
import { BUILTIN_PLUGINS, createDefaultPluginRegistry } from './builtins.js';
import { findPluginByHotkeyAction, resolveHotkeyBindings } from './hotkeys.js';

const hotkeys = { ...DEFAULT_APP_SETTINGS.hotkeys, regexBuilder: 'Ctrl+Shift+R' };

describe('plugin hotkey bindings', () => {
  it('derives plugin bindings from manifests, then appends host bindings', () => {
    expect(resolveHotkeyBindings(hotkeys, BUILTIN_PLUGINS)).toEqual([
      { action: 'priceCheck', accelerator: 'Ctrl+D', pluginId: 'price-check' },
      { action: 'regexBuilder', accelerator: 'Ctrl+Shift+R', pluginId: 'regex-builder' },
      { action: 'itemLookup', accelerator: 'Ctrl+K', pluginId: 'item-lookup' },
      { action: 'pobPanel', accelerator: 'Ctrl+B', pluginId: 'pob' },
      { action: 'pobTreeOverlay', accelerator: 'Ctrl+Shift+T', pluginId: 'pob' },
      { action: 'toggleOverlayMode', accelerator: 'Shift+F9' },
      { action: 'openSettings', accelerator: 'Shift+F10' },
    ]);
  });

  it('drops the hotkey of a disabled plugin', async () => {
    const registry = createDefaultPluginRegistry();
    await registry.initializeAll({ 'regex-builder': { enabled: false } });
    const actions = resolveHotkeyBindings(hotkeys, registry.listSnapshots()).map((b) => b.action);
    expect(actions).toEqual([
      'priceCheck',
      'itemLookup',
      'pobPanel',
      'pobTreeOverlay',
      'toggleOverlayMode',
      'openSettings',
    ]);
  });

  it('finds the owning plugin of an action', () => {
    expect(findPluginByHotkeyAction(BUILTIN_PLUGINS, 'itemLookup')?.manifest.id).toBe('item-lookup');
    expect(findPluginByHotkeyAction(BUILTIN_PLUGINS, 'pobTreeOverlay')?.manifest.id).toBe('pob');
    expect(findPluginByHotkeyAction(BUILTIN_PLUGINS, 'openSettings')).toBeUndefined();
  });
});
