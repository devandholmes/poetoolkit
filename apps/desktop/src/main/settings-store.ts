import fs from 'node:fs';
import path from 'node:path';
import {
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  DEFAULT_STARTER_REGEX_PRESETS,
  POETOOLKIT_GITHUB_REPO,
  type AppSettings,
} from '@poetoolkit/core';
import type { LocalSqliteStore } from '@poetoolkit/native-os';

const SQLITE_SETTINGS_KEY = 'app_settings';

/**
 * Persistent, Zod-validated configuration store backed by both our local SQLite database
 * (`kv_state`) and an atomic human-readable JSON mirror (`poetoolkit-settings.json`).
 *
 * Automatically migrates existing JSON settings into SQLite on first launch and ensures
 * preferences, hotkeys, custom regex presets, and window layouts survive app updates.
 */
export class JsonSettingsStore {
  private readonly filePath: string;
  private cached: AppSettings;

  constructor(
    userDataDir: string,
    defaultClientLogPath?: string | null,
    private readonly localDb?: LocalSqliteStore,
  ) {
    this.filePath = path.join(userDataDir, 'poetoolkit-settings.json');
    this.cached = this.load(defaultClientLogPath);
  }

  private load(defaultClientLogPath?: string | null): AppSettings {
    // 1. Primary source: SQLite kv_state
    if (this.localDb) {
      const fromDb = this.localDb.getJson<unknown>(SQLITE_SETTINGS_KEY);
      if (fromDb) {
        const parsed = AppSettingsSchema.safeParse(fromDb);
        if (parsed.success) {
          const settings = parsed.data;
          let migrated = false;
          if (!settings.clientLogPath && defaultClientLogPath) {
            settings.clientLogPath = defaultClientLogPath;
            migrated = true;
          }
          if (settings.updates.githubRepo === 'poetoolkit/poetoolkit') {
            settings.updates.githubRepo = POETOOLKIT_GITHUB_REPO;
            migrated = true;
          }
          if (migrated) {
            this.persist(settings);
          }
          return settings;
        }
      }
    }

    // 2. Fallback / migration from legacy JSON file
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = AppSettingsSchema.safeParse(JSON.parse(raw));
        if (parsed.success) {
          const settings = parsed.data;
          if (!settings.clientLogPath && defaultClientLogPath) {
            settings.clientLogPath = defaultClientLogPath;
          }
          if (settings.updates.githubRepo === 'poetoolkit/poetoolkit') {
            settings.updates.githubRepo = POETOOLKIT_GITHUB_REPO;
          }
          this.localDb?.setJson(SQLITE_SETTINGS_KEY, settings);
          return settings;
        }
      }
    } catch {
      // Fall back to safe defaults if config is corrupted
    }

    // 3. Fresh install defaults with curated Vendor & Stash starter presets
    const fresh: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      clientLogPath: defaultClientLogPath ?? '',
      savedRegexPresets: DEFAULT_STARTER_REGEX_PRESETS.map((preset, idx) => ({
        ...preset,
        id: `starter_${idx + 1}`,
        createdAtMs: Date.now() - (DEFAULT_STARTER_REGEX_PRESETS.length - idx) * 1000,
      })),
    };
    this.persist(fresh);
    return fresh;
  }

  get(): AppSettings {
    return this.cached;
  }

  update(patch: Partial<AppSettings>): AppSettings {
    const merged = AppSettingsSchema.parse({
      ...this.cached,
      ...patch,
      hotkeys: {
        ...this.cached.hotkeys,
        ...(patch.hotkeys ?? {}),
      },
      panelLayouts: {
        ...this.cached.panelLayouts,
        ...(patch.panelLayouts ?? {}),
      },
      stashSearch: {
        ...this.cached.stashSearch,
        ...(patch.stashSearch ?? {}),
        rail: {
          ...this.cached.stashSearch.rail,
          ...(patch.stashSearch?.rail ?? {}),
        },
      },
      vendorAutomation: {
        ...this.cached.vendorAutomation,
        ...(patch.vendorAutomation ?? {}),
      },
      updates: {
        ...this.cached.updates,
        ...(patch.updates ?? {}),
      },
      plugins: patch.plugins
        ? {
            ...this.cached.plugins,
            ...patch.plugins,
          }
        : this.cached.plugins,
    });
    this.cached = merged;
    this.persist(merged);
    return merged;
  }

  private persist(settings: AppSettings): void {
    try {
      this.localDb?.setJson(SQLITE_SETTINGS_KEY, settings);
    } catch {
      // Non-fatal SQLite mirror failure
    }
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Non-fatal JSON persistence failure
    }
  }
}
