import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { DebugLogger } from '../logging/debug-logger.js';
import {
  BUILTIN_PLUGINS,
  createDefaultPluginRegistry,
  PRICE_CHECK_PLUGIN,
  REGEX_SEARCH_PLUGIN,
  WIKI_LOOKUP_PLUGIN,
} from './builtins.js';
import { PluginRegistry } from './registry.js';
import type { PluginDefinition } from './types.js';

describe('PluginRegistry & Built-In Plugins', () => {
  it('registers, initializes, toggles, updates, resets, and disposes built-in plugins cleanly', async () => {
    const logger = new DebugLogger(true);
    const registry = createDefaultPluginRegistry(logger);
    const changeSpy = vi.fn();
    const off = registry.onChange(changeSpy);

    const snaps = await registry.initializeAll();
    expect(snaps).toHaveLength(BUILTIN_PLUGINS.length);
    expect(registry.isEnabled(PRICE_CHECK_PLUGIN.manifest.id)).toBe(true);
    expect(registry.isEnabled(REGEX_SEARCH_PLUGIN.manifest.id)).toBe(true);
    expect(registry.isEnabled(WIKI_LOOKUP_PLUGIN.manifest.id)).toBe(true);

    // Disable a plugin dynamically without affecting siblings
    const disabled = await registry.setEnabled('item-lookup', false);
    expect(disabled.enabled).toBe(false);
    expect(disabled.status).toBe('disabled');
    expect(registry.isEnabled('price-check')).toBe(true);

    // Update isolated plugin config & verify Zod validation
    const updated = await registry.updatePluginConfig('price-check', {
      autoSearchOnCapture: true,
      defaultOnlineOnly: false,
    });
    expect(updated.config).toMatchObject({
      autoSearchOnCapture: true,
      defaultOnlineOnly: false,
    });
    await expect(
      registry.updatePluginConfig('price-check', { autoSearchOnCapture: 'invalid-bool' }),
    ).rejects.toThrow(/Invalid configuration/);

    // Reset plugin config restores defaults
    const reset = await registry.resetPluginConfig('price-check');
    expect(reset.config).toMatchObject({
      autoSearchOnCapture: false,
      defaultOnlineOnly: true,
    });

    // Export persisted state round-trip
    const exported = registry.exportPersistedStates();
    expect(exported['item-lookup'].enabled).toBe(false);
    expect(exported['price-check'].enabled).toBe(true);

    // Re-enable cleanly
    const reEnabled = await registry.setEnabled('item-lookup', true);
    expect(reEnabled.enabled).toBe(true);

    expect(registry.getSnapshot('unknown-id')).toBeNull();
    expect(registry.getConfig('unknown-id')).toBeNull();
    expect(changeSpy).toHaveBeenCalled();

    off();
    await registry.disposeAll();
    expect(registry.isEnabled('price-check')).toBe(false);
  });

  it('enforces plugin dependencies, cascading disable, circular detection, and fault isolation', async () => {
    const events: string[] = [];
    const basePlugin: PluginDefinition<{ threshold: number }> = {
      manifest: {
        id: 'base-plugin',
        name: 'Base Plugin',
        shortLabel: 'Base',
        version: '1.0.0',
        description: 'Base dependency plugin',
        author: 'test',
        category: 'utility',
        defaultEnabled: true,
      },
      configSchema: z.object({ threshold: z.number().min(1).default(10) }),
      defaultConfig: { threshold: 10 },
      onInit: () => {
        events.push('base:init');
      },
      onEnable: () => {
        events.push('base:enable');
      },
      onDisable: () => {
        events.push('base:disable');
      },
      onConfigChange: (next) => {
        events.push(`base:cfg:${next.threshold}`);
      },
      onDispose: () => {
        events.push('base:dispose');
      },
    };

    const childPlugin: PluginDefinition<{ label: string }> = {
      manifest: {
        id: 'child-plugin',
        name: 'Child Plugin',
        shortLabel: 'Child',
        version: '1.0.0',
        description: 'Depends on base-plugin',
        author: 'test',
        category: 'utility',
        defaultEnabled: true,
        dependencies: ['base-plugin'],
      },
      configSchema: z.object({ label: z.string().default('ok') }),
      defaultConfig: { label: 'ok' },
      onInit: () => {
        events.push('child:init');
      },
      onEnable: () => {
        events.push('child:enable');
      },
      onDisable: () => {
        events.push('child:disable');
      },
    };

    const brokenPlugin: PluginDefinition<Record<string, never>> = {
      manifest: {
        id: 'broken-plugin',
        name: 'Broken Plugin',
        shortLabel: 'Broken',
        version: '1.0.0',
        description: 'Throws during onEnable to verify host fault isolation',
        author: 'test',
        category: 'utility',
        defaultEnabled: true,
      },
      configSchema: z.object({}),
      defaultConfig: {},
      onEnable: () => {
        throw new Error('simulated plugin crash');
      },
    };

    const registry = new PluginRegistry();
    // Register child BEFORE base to verify topological ordering
    registry.register(childPlugin).register(basePlugin).register(brokenPlugin);

    // Invalid ID & duplicate ID rejected
    expect(() =>
      registry.register({ ...basePlugin, manifest: { ...basePlugin.manifest, id: 'Bad ID!' } }),
    ).toThrow(/Invalid plugin ID/);
    expect(() => registry.register(basePlugin)).toThrow(/already registered/);

    // Invalid saved config falls back safely to defaults; broken plugin is isolated
    await registry.initializeAll({
      'base-plugin': { enabled: true, config: { threshold: -999 } },
    });

    expect(events.slice(0, 4)).toEqual(['base:init', 'base:enable', 'child:init', 'child:enable']);
    expect(registry.getConfig<{ threshold: number }>('base-plugin')?.threshold).toBe(10);
    expect(registry.getSnapshot('broken-plugin')?.status).toBe('error');
    expect(registry.getSnapshot('broken-plugin')?.lastError).toContain('simulated plugin crash');

    // Disabling base cascades disable to child
    await registry.setEnabled('base-plugin', false);
    expect(registry.isEnabled('child-plugin')).toBe(false);
    expect(events).toContain('child:disable');
    expect(events).toContain('base:disable');

    // Enabling child while base is disabled rejects cleanly
    await expect(registry.setEnabled('child-plugin', true)).rejects.toThrow(/Requires enabled plugin/);

    // Re-enabling base then child works
    await registry.setEnabled('base-plugin', true);
    await registry.setEnabled('child-plugin', true);
    await registry.updatePluginConfig('base-plugin', { threshold: 25 });
    expect(events).toContain('base:cfg:25');

    // Unknown IDs throw clearly
    await expect(registry.setEnabled('missing', true)).rejects.toThrow(/Unknown plugin/);
    await expect(registry.updatePluginConfig('missing', {})).rejects.toThrow(/Unknown plugin/);
    await expect(registry.resetPluginConfig('missing')).rejects.toThrow(/Unknown plugin/);

    await registry.disposeAll();
    expect(events).toContain('base:dispose');

    // Circular dependency detection
    const cyclic = new PluginRegistry();
    cyclic.register({
      ...basePlugin,
      manifest: { ...basePlugin.manifest, id: 'cyc-a', dependencies: ['cyc-b'] },
    });
    cyclic.register({
      ...basePlugin,
      manifest: { ...basePlugin.manifest, id: 'cyc-b', dependencies: ['cyc-a'] },
    });
    await expect(cyclic.initializeAll()).rejects.toThrow(/Circular plugin dependency/);
  });
});
