/**
 * Unit tests for the tutorial plugin (docs/guide/plugin-development.md, step 5).
 * Run with `npm test`; they use only the public `@poetoolkit/core` API.
 */
// tutorial:test:start
import { describe, expect, it } from 'vitest';
import {
  createDefaultPluginRegistry,
  definePlugin,
  isPluginRegistryError,
  PluginRegistry,
  PRICE_CHECK_PLUGIN,
} from '@poetoolkit/core';
import {
  DEFAULT_SESSION_TRACKER_CONFIG,
  formatDurationMs,
  INITIAL_SESSION_STATE,
  recordZoneChange,
  SESSION_TRACKER_PLUGIN,
} from './session-tracker.js';

describe('session-tracker plugin', () => {
  it('registers next to the built-in plugins and starts enabled', async () => {
    const registry = createDefaultPluginRegistry().register(SESSION_TRACKER_PLUGIN);
    await registry.initializeAll();

    expect(registry.isEnabled('session-tracker')).toBe(true);
    expect(registry.getConfig('session-tracker')).toEqual(DEFAULT_SESSION_TRACKER_CONFIG);
  });

  it('validates config patches with its own schema', async () => {
    const registry = new PluginRegistry().register(SESSION_TRACKER_PLUGIN);
    await registry.initializeAll();

    const updated = await registry.updatePluginConfig('session-tracker', { maxHistoryEntries: 25 });
    expect(updated.config.maxHistoryEntries).toBe(25);

    const error = await registry
      .updatePluginConfig('session-tracker', { maxHistoryEntries: 1 })
      .catch((err: unknown) => err);
    expect(isPluginRegistryError(error, 'INVALID_CONFIG')).toBe(true);
    expect(registry.getConfig<{ maxHistoryEntries: number }>('session-tracker')?.maxHistoryEntries).toBe(25);
  });

  it('records runs, skipping towns and hideouts', () => {
    const cfg = DEFAULT_SESSION_TRACKER_CONFIG;
    let state = recordZoneChange(INITIAL_SESSION_STATE, 'Clearfell Encampment', 0, cfg);
    state = recordZoneChange(state, 'The Grelwood', 10_000, cfg); // leaving town: not recorded
    state = recordZoneChange(state, 'Clearfell Encampment', 144_000, cfg);

    expect(state.runs).toEqual([{ zoneName: 'The Grelwood', startedAtMs: 10_000, durationMs: 134_000 }]);
    expect(formatDurationMs(state.runs[0].durationMs)).toBe('02:14');
  });

  it('can depend on a built-in plugin (hard dependency, cascade disable)', async () => {
    const dependent = definePlugin({
      ...SESSION_TRACKER_PLUGIN,
      manifest: { ...SESSION_TRACKER_PLUGIN.manifest, id: 'priced-runs', dependencies: ['price-check'] },
    });
    const registry = new PluginRegistry().register(dependent).register(PRICE_CHECK_PLUGIN);
    await registry.initializeAll();
    expect(registry.isEnabled('priced-runs')).toBe(true);

    await registry.setEnabled('price-check', false);
    expect(registry.isEnabled('priced-runs')).toBe(false);
  });
});
// tutorial:test:end
