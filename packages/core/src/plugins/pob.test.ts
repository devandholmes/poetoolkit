import { describe, expect, it } from 'vitest';
import { HotkeyConfigSchema } from '../modules/manifest.js';
import { isPluginRegistryError } from './errors.js';
import { findPluginByHotkeyAction, resolveHotkeyBindings } from './hotkeys.js';
import { DEFAULT_POB_PLUGIN_CONFIG, POB_PLUGIN, PobPluginConfigSchema } from './pob.js';
import { PluginRegistry } from './registry.js';

describe('pob built-in plugin', () => {
  it('registers, initializes, validates config patches, and cleans up secondary hotkeys on disable', async () => {
    const registry = new PluginRegistry().register(POB_PLUGIN);
    await registry.initializeAll();

    expect(registry.isEnabled('pob')).toBe(true);
    expect(registry.getConfig('pob')).toEqual(DEFAULT_POB_PLUGIN_CONFIG);

    const hotkeys = HotkeyConfigSchema.parse({});
    const enabledBindings = resolveHotkeyBindings(hotkeys, registry.listSnapshots());
    expect(enabledBindings.map((b) => b.action)).toContain('pobPanel');
    expect(enabledBindings.map((b) => b.action)).toContain('pobTreeOverlay');
    expect(findPluginByHotkeyAction(registry.listSnapshots(), 'pobTreeOverlay')?.manifest.id).toBe(
      'pob',
    );

    const updated = await registry.updatePluginConfig('pob', {
      treeOverlayOpacity: 0.75,
      nextPassivesCount: 6,
      nextPassivesCorner: 'top-right',
    });
    expect(updated.config).toMatchObject({
      treeOverlayOpacity: 0.75,
      nextPassivesCount: 6,
      nextPassivesCorner: 'top-right',
    });

    // Reject out-of-range opacity with stable INVALID_CONFIG error code
    try {
      await registry.updatePluginConfig('pob', { treeOverlayOpacity: 0.05 });
      expect.unreachable('Expected INVALID_CONFIG');
    } catch (err) {
      expect(isPluginRegistryError(err, 'INVALID_CONFIG')).toBe(true);
    }

    // Disabling `pob` immediately unregisters both primary and secondary hotkeys
    await registry.setEnabled('pob', false);
    const disabledBindings = resolveHotkeyBindings(hotkeys, registry.listSnapshots());
    expect(disabledBindings.map((b) => b.action)).not.toContain('pobPanel');
    expect(disabledBindings.map((b) => b.action)).not.toContain('pobTreeOverlay');

    await registry.disposeAll();
  });

  it('defaults every field in PobPluginConfigSchema', () => {
    expect(PobPluginConfigSchema.parse({})).toEqual(DEFAULT_POB_PLUGIN_CONFIG);
  });
});
