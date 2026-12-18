/**
 * Wiring invariants for built-in plugins.
 *
 * Adding a plugin touches a few tables that TypeScript alone cannot cross-check (hotkey
 * defaults, schema shapes). These tests turn a half-registered plugin into a failing CI run
 * with a message that names the missing piece.
 */
import { describe, expect, it } from 'vitest';
import { AppSettingsSchema, HotkeyConfigSchema, PanelLayoutsSchema } from '../modules/manifest.js';
import { DEFAULT_PANEL_LAYOUTS, PANEL_SIZE_LIMITS } from '../overlay/layout.js';
import { PobBuildDocumentSchema } from '../pob/types.js';
import { POETOOLKIT_VERSION } from '../version.js';
import { BUILTIN_PLUGINS, getBuiltinPluginManifest } from './builtins.js';
import { definePlugin } from './define.js';
import { HOST_HOTKEY_ACTIONS } from './hotkeys.js';
import { PLUGIN_ID_PATTERN } from './registry.js';

const hotkeyDefaults = HotkeyConfigSchema.parse({});

describe('built-in plugin wiring', () => {
  const ids = BUILTIN_PLUGINS.map((p) => p.manifest.id);

  it('uses unique, valid IDs and the release version', () => {
    expect(new Set(ids).size).toBe(ids.length);
    for (const { manifest } of BUILTIN_PLUGINS) {
      expect(manifest.id, `${manifest.id}: invalid ID`).toMatch(PLUGIN_ID_PATTERN);
      expect(manifest.version, `${manifest.id}: version`).toBe(POETOOLKIT_VERSION);
    }
  });

  it('gives every plugin (and only plugins + settings) a panel layout and size limits', () => {
    const panelIds = [...ids, 'settings'].sort();
    expect(Object.keys(DEFAULT_PANEL_LAYOUTS).sort()).toEqual(panelIds);
    expect(Object.keys(PANEL_SIZE_LIMITS).sort()).toEqual(panelIds);
    expect(Object.keys(PanelLayoutsSchema.shape).sort()).toEqual(panelIds);
  });

  it('binds each plugin hotkey to a schema key whose default matches the manifest', () => {
    const owners = new Map<string, string>();
    for (const { manifest } of BUILTIN_PLUGINS) {
      if (manifest.hotkeyAction) {
        expect(owners.has(manifest.hotkeyAction), `${manifest.hotkeyAction} owned twice`).toBe(false);
        owners.set(manifest.hotkeyAction, manifest.id);
        expect(HOST_HOTKEY_ACTIONS).not.toContain(manifest.hotkeyAction);
        expect(manifest.defaultHotkey, `${manifest.id}: defaultHotkey`).toBe(
          hotkeyDefaults[manifest.hotkeyAction],
        );
      }
      for (const extra of manifest.secondaryHotkeys ?? []) {
        expect(owners.has(extra.action), `${extra.action} owned twice`).toBe(false);
        owners.set(extra.action, manifest.id);
        expect(HOST_HOTKEY_ACTIONS).not.toContain(extra.action);
        expect(extra.defaultHotkey, `${manifest.id}:${extra.action}: defaultHotkey`).toBe(
          hotkeyDefaults[extra.action],
        );
      }
    }
    // Every non-host hotkey in the schema has an owner
    const pluginActions = Object.keys(hotkeyDefaults).filter(
      (a) => !(HOST_HOTKEY_ACTIONS as readonly string[]).includes(a),
    );
    expect([...owners.keys()].sort()).toEqual(pluginActions.sort());
  });

  it('labels the tray entry of every plugin that owns a hotkey', () => {
    for (const { manifest } of BUILTIN_PLUGINS) {
      if (!manifest.hotkeyAction) continue;
      expect(manifest.trayLabel?.trim(), `${manifest.id}: trayLabel`).toBeTruthy();
    }
  });

  it('gives auto-open triggers a hotkey and an existing boolean config toggle', () => {
    for (const { manifest, defaultConfig } of BUILTIN_PLUGINS) {
      for (const trigger of manifest.autoOpenTriggers ?? []) {
        expect(manifest.hotkeyAction, `${manifest.id}: auto-open needs a hotkeyAction`).toBeTruthy();
        if (trigger.configToggle) {
          const value = (defaultConfig as Record<string, unknown>)[trigger.configToggle];
          expect(typeof value, `${manifest.id}: ${trigger.configToggle} must be boolean`).toBe(
            'boolean',
          );
        }
      }
    }
  });

  it('validates every default config against its schema', () => {
    for (const plugin of BUILTIN_PLUGINS) {
      expect(plugin.configSchema.safeParse(plugin.defaultConfig).success, plugin.manifest.id).toBe(
        true,
      );
    }
  });

  it('looks up built-in manifests by ID', () => {
    expect(getBuiltinPluginManifest('price-check')?.hotkeyAction).toBe('priceCheck');
    expect(getBuiltinPluginManifest('does-not-exist')).toBeUndefined();
  });

  it('definePlugin returns the definition unchanged', () => {
    const def = BUILTIN_PLUGINS[0];
    expect(definePlugin(def)).toBe(def);
  });

  it('populates nested schema defaults when parsing empty or partial objects (Zod 4 prefault)', () => {
    const defaults = AppSettingsSchema.parse({});
    expect(defaults.hotkeys.priceCheck).toBe('Ctrl+D');
    expect(defaults.panelLayouts.pob.width).toBe(DEFAULT_PANEL_LAYOUTS.pob.width);
    expect(defaults.stashSearch.rail.maxVisibleRows).toBeGreaterThan(0);
    expect(defaults.vendorAutomation.autoShowTownPresetBar).toBe(true);
    expect(defaults.updates.autoCheckOnStartup).toBe(true);

    const partial = AppSettingsSchema.parse({ stashSearch: { accountName: 'Exile' } });
    expect(partial.stashSearch.accountName).toBe('Exile');
    expect(partial.stashSearch.rail.arrowSide).toBe('right');

    const pobDoc = PobBuildDocumentSchema.parse({ id: 'prefault-test' });
    expect(pobDoc.config.enemyIsBoss).toBe('None');
    expect(pobDoc.config.entries).toEqual({});
  });
});
