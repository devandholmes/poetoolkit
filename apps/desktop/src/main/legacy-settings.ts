/**
 * Legacy `AppSettings` fields that predate plugin configs and are still kept in step with one.
 *
 * Before the plugin system, the `regex-builder` toggles lived in `settings.vendorAutomation` and
 * `settings.stashSearch`. Those fields are still read by Main (vendor auto-open, startup stash
 * sync) and by the renderer (Town Quick Bar, Stash Rail arrows, zone-leave clearing), and
 * `RegexBuilderPanel` writes two of them directly. So the mirror cannot be dropped without
 * changing which value wins; instead it is declared here, per plugin, and the generic plugin IPC
 * handlers apply it through {@link persistPluginConfig}. Remove an entry only after every reader
 * and writer of its fields uses the plugin config.
 *
 * @module
 */
import type {
  AppSettings,
  BuiltinPluginId,
  PluginPersistedState,
  RegexSearchPluginConfig,
} from '@poetoolkit/core';
import type { MainContext } from './context.js';

/**
 * Two-way mapping between one plugin's config and the legacy settings fields that mirror it.
 *
 * @typeParam TConfig - The plugin's configuration type.
 */
export interface LegacySettingsMirror<TConfig> {
  /**
   * Builds the settings patch that copies `config` into the legacy fields.
   *
   * @param config - The plugin's new, validated config.
   * @param current - Current settings, to preserve sibling fields.
   * @returns A patch for `JsonSettingsStore.update`.
   */
  toSettings(config: TConfig, current: AppSettings): Partial<AppSettings>;
  /**
   * Reads the legacy fields as a partial config, used to seed the plugin on startup for
   * installs that have no saved plugin config yet.
   *
   * @param saved - Persisted settings.
   * @returns Config values taken from the legacy fields.
   */
  fromSettings(saved: AppSettings): Partial<TConfig>;
}

const REGEX_BUILDER_MIRROR: LegacySettingsMirror<RegexSearchPluginConfig> = {
  toSettings: (cfg, current) => ({
    vendorAutomation: {
      ...current.vendorAutomation,
      autoShowTownPresetBar: cfg.autoShowTownPresetBar,
      autoOpenOnVendorDialogue: cfg.autoOpenOnVendorDialogue,
    },
    stashSearch: {
      ...current.stashSearch,
      showOverlayArrows: cfg.showStashOverlayArrows,
      autoClearOnZoneLeave: cfg.autoClearStashOnZoneLeave,
      autoSyncOnStartup: cfg.autoSyncPublicStashOnStartup,
    },
  }),
  fromSettings: (saved) => ({
    autoShowTownPresetBar: saved.vendorAutomation.autoShowTownPresetBar,
    autoOpenOnVendorDialogue: saved.vendorAutomation.autoOpenOnVendorDialogue,
    showStashOverlayArrows: saved.stashSearch.showOverlayArrows,
    autoClearStashOnZoneLeave: saved.stashSearch.autoClearOnZoneLeave,
    autoSyncPublicStashOnStartup: saved.stashSearch.autoSyncOnStartup,
  }),
};

/**
 * Plugins whose config is mirrored into legacy settings fields, keyed by plugin ID. Only
 * `regex-builder` has one; new plugins must not add entries.
 */
// `any` because each entry has its own config type; entries are only called with their own plugin's config.
export const LEGACY_SETTINGS_MIRRORS: Partial<Record<BuiltinPluginId, LegacySettingsMirror<any>>> = {
  'regex-builder': REGEX_BUILDER_MIRROR,
};

/**
 * Persists every plugin's state to `settings.plugins` after a config change, and copies the
 * changed plugin's config into its legacy settings fields when it has a
 * {@link LEGACY_SETTINGS_MIRRORS} entry.
 *
 * @param ctx - Host context.
 * @param pluginId - The plugin whose config changed.
 * @param config - Its new, validated config.
 * @returns The updated settings.
 */
export function persistPluginConfig(
  ctx: Pick<MainContext, 'settings' | 'registry'>,
  pluginId: string,
  config: Record<string, unknown>,
): AppSettings {
  const mirror = LEGACY_SETTINGS_MIRRORS[pluginId as BuiltinPluginId];
  return ctx.settings.update({
    ...(mirror ? mirror.toSettings(config, ctx.settings.get()) : {}),
    plugins: ctx.registry.exportPersistedStates(),
  });
}

/**
 * Builds the states to pass to `PluginRegistry.initializeAll` from persisted settings. Each
 * mirrored plugin is seeded from its legacy fields first, then overlaid with its saved plugin
 * config, so the saved plugin config wins; its `enabled` flag defaults to `true`.
 *
 * @param saved - Persisted settings.
 * @returns `settings.plugins` with the mirrored plugins' configs completed.
 */
export function buildInitialPluginStates(
  saved: AppSettings,
): Record<string, Partial<PluginPersistedState>> {
  const states: Record<string, Partial<PluginPersistedState>> = { ...saved.plugins };
  for (const [pluginId, mirror] of Object.entries(LEGACY_SETTINGS_MIRRORS)) {
    if (!mirror) continue;
    states[pluginId] = {
      enabled: saved.plugins[pluginId]?.enabled ?? true,
      config: {
        ...mirror.fromSettings(saved),
        ...(saved.plugins[pluginId]?.config ?? {}),
      },
    };
  }
  return states;
}
