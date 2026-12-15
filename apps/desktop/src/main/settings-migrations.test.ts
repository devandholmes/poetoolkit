import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AppSettingsSchema,
  createDefaultPluginRegistry,
  type AppSettings,
  type RegexSearchPluginConfig,
} from '@poetoolkit/core';
import { LocalSqliteStore } from '@poetoolkit/native-os';
import {
  REGEX_BUILDER_LEGACY_SETTINGS_MIGRATION,
  runSettingsMigrations,
  type SettingsMigration,
} from './settings-migrations.js';
import { JsonSettingsStore } from './settings-store.js';

const MIGRATION_ID = REGEX_BUILDER_LEGACY_SETTINGS_MIGRATION.id;

function settingsWith(overrides: Record<string, unknown>): AppSettings {
  return AppSettingsSchema.parse(overrides);
}

describe('runSettingsMigrations', () => {
  it('copies the legacy regex toggles over the saved plugin config, once', () => {
    const saved = settingsWith({
      vendorAutomation: { autoShowTownPresetBar: false, autoOpenOnVendorDialogue: false },
      stashSearch: { showOverlayArrows: false, autoClearOnZoneLeave: true, autoSyncOnStartup: false },
      plugins: {
        'regex-builder': {
          enabled: false,
          config: { defaultTarget: 'stash', autoShowTownPresetBar: true, showStashOverlayArrows: true },
        },
        'price-check': { enabled: true, config: { autoSearchOnCapture: true } },
      },
    });

    const result = runSettingsMigrations(saved);
    expect(result?.applied).toEqual([MIGRATION_ID]);
    expect(result?.patch.appliedMigrations).toEqual([MIGRATION_ID]);
    expect(result?.patch.plugins?.['regex-builder']).toEqual({
      enabled: false,
      config: {
        defaultTarget: 'stash',
        autoShowTownPresetBar: false,
        autoOpenOnVendorDialogue: false,
        showStashOverlayArrows: false,
        autoClearStashOnZoneLeave: true,
        autoSyncPublicStashOnStartup: false,
      },
    });
    // Other plugins are untouched
    expect(result?.patch.plugins?.['price-check']).toEqual(saved.plugins['price-check']);

    const after = settingsWith({ ...saved, ...result!.patch });
    expect(runSettingsMigrations(after)).toBeNull();
  });

  it('seeds the plugin entry on installs that never saved one', () => {
    const result = runSettingsMigrations(settingsWith({}));
    expect(result?.patch.plugins?.['regex-builder']?.enabled).toBe(true);
    expect(result?.patch.plugins?.['regex-builder']?.config).toMatchObject({
      autoShowTownPresetBar: true,
      autoSyncPublicStashOnStartup: true,
    });
  });

  it('runs only pending migrations, in order, each seeing the previous result', () => {
    const seen: string[] = [];
    const first: SettingsMigration = {
      id: 'first',
      migrate: () => ({ league: 'Standard' }),
    };
    const second: SettingsMigration = {
      id: 'second',
      migrate: (s) => {
        seen.push(s.league);
        return { hudVisible: false };
      },
    };
    const skipped: SettingsMigration = {
      id: 'done',
      migrate: () => {
        throw new Error('must not run');
      },
    };
    const saved = settingsWith({ appliedMigrations: ['done'] });
    const result = runSettingsMigrations(saved, [skipped, first, second]);
    expect(seen).toEqual(['Standard']);
    expect(result).toEqual({
      applied: ['first', 'second'],
      patch: { league: 'Standard', hudVisible: false, appliedMigrations: ['done', 'first', 'second'] },
    });
  });
});

describe('legacy regex settings migration end to end', () => {
  let tmpDir: string | null = null;
  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    tmpDir = null;
  });

  it('makes the registry start from the values the app was actually using', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poetoolkit-migration-test-'));
    const db = new LocalSqliteStore(':memory:');
    const store = new JsonSettingsStore(tmpDir, null, db);
    // State left by v1.0.0: the regex panel turned the Town Quick Bar off in the legacy field only.
    store.update({
      vendorAutomation: { ...store.get().vendorAutomation, autoShowTownPresetBar: false },
      plugins: { 'regex-builder': { enabled: true, config: { autoShowTownPresetBar: true } } },
    });

    const migration = runSettingsMigrations(store.get());
    store.update(migration!.patch);
    const registry = createDefaultPluginRegistry();
    await registry.initializeAll(store.get().plugins);

    expect(
      registry.getConfig<RegexSearchPluginConfig>('regex-builder')?.autoShowTownPresetBar,
    ).toBe(false);
    // Persisted, so a restart (even from the settings.json mirror alone) does not re-run it
    const reloaded = new JsonSettingsStore(tmpDir, null);
    expect(reloaded.get().appliedMigrations).toEqual([MIGRATION_ID]);
    expect(runSettingsMigrations(reloaded.get())).toBeNull();
    db.close();
  });
});
