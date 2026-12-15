import { describe, expect, it } from 'vitest';
import {
  createDefaultPluginRegistry,
  DEFAULT_REGEX_SEARCH_PLUGIN_CONFIG,
  REGEX_SEARCH_PLUGIN,
} from './builtins.js';
import { selectPluginConfig } from './snapshots.js';

describe('selectPluginConfig', () => {
  it('returns the live config from snapshots', async () => {
    const registry = createDefaultPluginRegistry();
    await registry.initializeAll({ 'regex-builder': { config: { autoShowTownPresetBar: false } } });
    const snapshots = registry.listSnapshots();
    const cfg = selectPluginConfig(snapshots, REGEX_SEARCH_PLUGIN);
    expect(cfg.autoShowTownPresetBar).toBe(false);
    // Stable reference while the snapshots are unchanged (safe for store selectors)
    expect(selectPluginConfig(snapshots, REGEX_SEARCH_PLUGIN)).toBe(cfg);
  });

  it('falls back to the default config when the plugin is not listed', () => {
    expect(selectPluginConfig([], REGEX_SEARCH_PLUGIN)).toBe(DEFAULT_REGEX_SEARCH_PLUGIN_CONFIG);
  });
});
