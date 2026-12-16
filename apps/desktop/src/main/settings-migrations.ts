/**
 * One-time migrations of persisted `AppSettings`, applied at startup before the plugin registry
 * is initialized.
 *
 * Each migration runs at most once per install: its ID is recorded in
 * `settings.appliedMigrations` (persisted in both SQLite and the `settings.json` mirror) and it is
 * skipped from then on. Add new migrations to the end of {@link SETTINGS_MIGRATIONS}; never
 * change or reorder an applied one.
 *
 * @module
 */
import {
  REGEX_SEARCH_PLUGIN,
  type AppSettings,
  type RegexSearchPluginConfig,
} from '@poetoolkit/core';

/** A one-time, idempotent transformation of persisted settings. */
export interface SettingsMigration {
  /** Stable ID recorded in `settings.appliedMigrations` once applied. Never reuse or rename. */
  id: string;
  /**
   * Computes the settings patch for this migration.
   *
   * @param saved - Settings after every earlier migration in the same run.
   * @returns A patch for `JsonSettingsStore.update` (without `appliedMigrations`).
   */
  migrate(saved: AppSettings): Partial<AppSettings>;
}

/**
 * Moves the `regex-builder` toggles out of the legacy `settings.vendorAutomation` and
 * `settings.stashSearch` fields into the plugin's config.
 *
 * Before this migration the legacy fields were what the app actually used: they were mirrored
 * from the plugin config on every change and also written directly by the regex builder panel.
 * So they win over the saved plugin config. Afterwards nothing reads or writes them.
 */
export const REGEX_BUILDER_LEGACY_SETTINGS_MIGRATION: SettingsMigration = {
  id: 'regex-builder-legacy-settings',
  migrate(saved) {
    const id = REGEX_SEARCH_PLUGIN.manifest.id;
    const entry = saved.plugins[id];
    const legacy: Partial<RegexSearchPluginConfig> = {
      autoShowTownPresetBar: saved.vendorAutomation.autoShowTownPresetBar,
      autoOpenOnVendorDialogue: saved.vendorAutomation.autoOpenOnVendorDialogue,
      showStashOverlayArrows: saved.stashSearch.showOverlayArrows,
      autoClearStashOnZoneLeave: saved.stashSearch.autoClearOnZoneLeave,
      autoSyncPublicStashOnStartup: saved.stashSearch.autoSyncOnStartup,
    };
    return {
      plugins: {
        ...saved.plugins,
        [id]: {
          enabled: entry?.enabled ?? REGEX_SEARCH_PLUGIN.manifest.defaultEnabled,
          config: { ...(entry?.config ?? {}), ...legacy },
        },
      },
    };
  },
};

/** Every settings migration, in the order they run. */
export const SETTINGS_MIGRATIONS: readonly SettingsMigration[] = [
  REGEX_BUILDER_LEGACY_SETTINGS_MIGRATION,
];

/** Result of {@link runSettingsMigrations}. */
export interface SettingsMigrationResult {
  /** Combined patch to persist, including the new `appliedMigrations` list. */
  patch: Partial<AppSettings>;
  /** IDs of the migrations applied in this run, in order. */
  applied: string[];
}

/**
 * Applies every migration in `migrations` whose ID is not yet in `saved.appliedMigrations`.
 *
 * Pure: it only computes the patch, which the caller persists with `JsonSettingsStore.update`.
 *
 * @param saved - Persisted settings.
 * @param migrations - Migrations to consider, in order; defaults to {@link SETTINGS_MIGRATIONS}.
 * @returns The patch and applied IDs, or `null` when every migration was already applied.
 */
export function runSettingsMigrations(
  saved: AppSettings,
  migrations: readonly SettingsMigration[] = SETTINGS_MIGRATIONS,
): SettingsMigrationResult | null {
  const pending = migrations.filter((m) => !saved.appliedMigrations.includes(m.id));
  if (pending.length === 0) return null;

  let current = saved;
  let patch: Partial<AppSettings> = {};
  for (const migration of pending) {
    const step = migration.migrate(current);
    current = { ...current, ...step };
    patch = { ...patch, ...step };
  }
  const applied = pending.map((m) => m.id);
  return {
    patch: { ...patch, appliedMigrations: [...saved.appliedMigrations, ...applied] },
    applied,
  };
}
