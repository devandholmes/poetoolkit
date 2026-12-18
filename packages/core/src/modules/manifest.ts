/**
 * Host-level settings: the Zod schema of {@link AppSettings} (persisted in SQLite and mirrored
 * to `settings.json`), its sub-schemas, and the IDs of navigation modules and hotkeys.
 *
 * Plugin-specific settings do **not** belong here; each plugin owns an isolated
 * `configSchema` stored under `AppSettings.plugins[pluginId].config`.
 *
 * @module
 */
import { z } from 'zod';
import { POETOOLKIT_GITHUB_REPO } from '../version.js';
import { DEFAULT_PANEL_LAYOUTS, type OverlayPanelId } from '../overlay/layout.js';
import { DEFAULT_STASH_RAIL_CALIBRATION } from '../stash/indexer.js';
import type { BuiltinPluginId } from '../plugins/types.js';

/**
 * ID of a top-level navigation module: every built-in plugin plus the host-owned `settings`
 * screen. Used for the active tab in the renderer and for `HotkeyTriggeredEvent.activeModule`.
 */
export type ToolModuleId = BuiltinPluginId | 'settings';

/**
 * Static description of a navigation module.
 *
 * @deprecated Plugin metadata now lives in each plugin's {@link PluginManifest}; read
 *   `BUILTIN_PLUGINS[n].manifest` or the live snapshots instead. Kept for backward compatibility.
 */
export interface ToolModuleManifest {
  /** Module ID. */
  id: ToolModuleId;
  /** Full title. */
  title: string;
  /** Short navigation label. */
  shortLabel: string;
  /** One-sentence description. */
  description: string;
  /** Default accelerator, when the module has one. */
  defaultHotkey?: string;
}

/**
 * Static list of navigation modules.
 *
 * @deprecated Use {@link BUILTIN_PLUGINS} manifests (or live {@link PluginRuntimeSnapshot}s);
 *   this list is not consulted by the host and is kept for backward compatibility only.
 */
export const BUILTIN_TOOL_MODULES: ToolModuleManifest[] = [
  {
    id: 'price-check',
    title: 'Price Check & Market',
    shortLabel: 'Price Check',
    description: 'Inspect copied PoE 2 items, poe.ninja estimates, and live Trade2 listings.',
    defaultHotkey: 'Ctrl+D',
  },
  {
    id: 'regex-builder',
    title: 'Stash & Vendor Regex',
    shortLabel: 'Regex',
    description: 'Build 250-char base item & stat presets for PoE 2 Stash tabs and NPC Vendors.',
    defaultHotkey: 'Ctrl+R',
  },
  {
    id: 'item-lookup',
    title: 'PoE 2 Wiki, Boss & Guide Search',
    shortLabel: 'Wiki & Guides',
    description:
      'Search quests, permanent bonuses, bosses, mechanics, items, live PoE2 Wiki summaries, PoE2DB, Maxroll, and Mobalytics.',
    defaultHotkey: 'Ctrl+K',
  },
  {
    id: 'pob',
    title: 'Path of Building (PoE 2)',
    shortLabel: 'PoB',
    description:
      'Upstream PathOfBuilding-PoE2 build planner, DPS/EHP/Spirit calculator, item deltas, and passive tree overlay.',
    defaultHotkey: 'Ctrl+B',
  },
  {
    id: 'settings',
    title: 'Settings & Hotkeys',
    shortLabel: 'Settings',
    description: 'Configure league, Client.txt log path, browser, panel layouts, updates, cache, and hotkeys.',
    defaultHotkey: 'Shift+F10',
  },
];

/**
 * User-rebindable accelerators, keyed by logical hotkey action.
 *
 * This schema is the single source of truth for hotkey actions: {@link HotkeyAction} is its key
 * set, and {@link PluginHotkeyAction} is that set minus {@link HostHotkeyAction}. To give a plugin
 * its own hotkey, add a defaulted key here and reference it from the plugin's
 * `manifest.hotkeyAction`.
 */
export const HotkeyConfigSchema = z.object({
  /** Price-check the hovered item (owned by `price-check`). */
  priceCheck: z.string().default('Ctrl+D'),
  /** Open the Stash & Vendor Regex builder (owned by `regex-builder`). */
  regexBuilder: z.string().default('Ctrl+R'),
  /** Open Wiki, Boss & Guide search (owned by `item-lookup`). */
  itemLookup: z.string().default('Ctrl+K'),
  /** Open the Path of Building (PoE 2) build manager panel (owned by `pob`). */
  pobPanel: z.string().default('Ctrl+B'),
  /** Toggle the translucent Path of Building passive tree overlay (owned by `pob`). */
  pobTreeOverlay: z.string().default('Ctrl+Shift+T'),
  /** Toggle between click-through HUD and interactive overlay (host). */
  toggleOverlayMode: z.string().default('Shift+F9'),
  /** Open the Settings screen (host). */
  openSettings: z.string().default('Shift+F10'),
});

/** Every logical hotkey action: the keys of {@link HotkeyConfigSchema}. */
export type HotkeyAction = keyof z.infer<typeof HotkeyConfigSchema>;

/** Hotkey actions owned by the host shell; always registered regardless of plugin state. */
export type HostHotkeyAction = 'toggleOverlayMode' | 'openSettings';

/** Schema of {@link OverlayAnchorPreset}: where a floating overlay card is placed. */
export const OverlayAnchorPresetSchema = z.enum([
  'right-of-cursor',
  'left-of-cursor',
  'left-of-inventory',
  'right-of-stash',
  'center',
  'custom',
]);

/** Schema of one memorized floating-panel layout ({@link PanelLayoutConfig}). */
export const PanelLayoutConfigSchema = z.object({
  /** Placement strategy. */
  anchor: OverlayAnchorPresetSchema,
  /** Left edge in overlay pixels; only used by the `custom` anchor. */
  x: z.number().optional(),
  /** Top edge in overlay pixels; only used by the `custom` anchor. */
  y: z.number().optional(),
  /** Panel width in pixels, before per-panel clamping. */
  width: z.number().min(320).max(1600),
  /** Panel height in pixels, before per-panel clamping. */
  height: z.number().min(320).max(1400),
});

const panelLayoutShape = Object.fromEntries(
  (Object.keys(DEFAULT_PANEL_LAYOUTS) as OverlayPanelId[]).map((panelId) => [
    panelId,
    PanelLayoutConfigSchema.default(DEFAULT_PANEL_LAYOUTS[panelId]),
  ]),
) as { [K in OverlayPanelId]: z.ZodDefault<typeof PanelLayoutConfigSchema> };

/**
 * Memorized layout of every overlay panel, keyed by {@link OverlayPanelId}.
 *
 * Built from {@link DEFAULT_PANEL_LAYOUTS}, so a new panel only needs a default layout there;
 * missing entries in saved settings are filled from those defaults.
 */
export const PanelLayoutsSchema = z.object(panelLayoutShape);

/** Schema of one stat rule inside a saved regex preset. */
export const SelectedStatRuleSchema = z.object({
  statId: z.string(),
  minValue: z.number().optional(),
  intent: z.enum(['include', 'exclude']).default('include'),
});

/** Schema of a saved Stash/Vendor regex preset ({@link SavedRegexPreset}). */
export const SavedRegexPresetSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(60),
  category: z.enum(['waystones', 'tablets', 'vendor-stash', 'custom']),
  target: z.enum(['stash', 'vendor', 'both']).default('both'),
  regex: z.string().max(300),
  baseItems: z.array(z.string()).default([]),
  selectedStats: z.array(SelectedStatRuleSchema).default([]),
  customIncludes: z.array(z.string()).default([]),
  customExcludes: z.array(z.string()).default([]),
  includeMode: z.enum(['or', 'and']).default('and'),
  pinned: z.boolean().default(false),
  createdAtMs: z.number(),
});

/**
 * Schema of the legacy NPC vendor automation toggles.
 *
 * @deprecated Superseded by the `regex-builder` plugin config ({@link RegexSearchPluginConfig}).
 * Still parsed so the host's one-time settings migration can copy old values into that config;
 * nothing reads or writes it afterwards.
 */
export const VendorAutomationConfigSchema = z.object({
  /** Auto-shows the sleek hover-clickable Quick Vendor Preset Dock whenever inside a PoE 2 Town or Hideout */
  autoShowTownPresetBar: z.boolean().default(true),
  /** Auto-opens the Regex Overlay in Vendor mode when Client.txt detects a vendor NPC interaction */
  autoOpenOnVendorDialogue: z.boolean().default(true),
});

/**
 * Schema of the Stash Rail calibration: where PoE 2's right-side stash-tab list sits, as
 * fractions of the game viewport. Defaults come from {@link DEFAULT_STASH_RAIL_CALIBRATION}.
 */
export const StashRailCalibrationSchema = z.object({
  xPct: z.number().min(0).max(0.95).default(DEFAULT_STASH_RAIL_CALIBRATION.xPct),
  yPct: z.number().min(0).max(0.9).default(DEFAULT_STASH_RAIL_CALIBRATION.yPct),
  widthPct: z.number().min(0.03).max(0.3).default(DEFAULT_STASH_RAIL_CALIBRATION.widthPct),
  rowHeightPct: z.number().min(0.01).max(0.08).default(DEFAULT_STASH_RAIL_CALIBRATION.rowHeightPct),
  maxVisibleRows: z.number().int().min(5).max(50).default(DEFAULT_STASH_RAIL_CALIBRATION.maxVisibleRows),
  arrowSide: z.enum(['right', 'left']).default(DEFAULT_STASH_RAIL_CALIBRATION.arrowSide),
});

/** Schema of public-stash search settings (account, tab ordering, overlay arrows, sync). */
export const StashSearchConfigSchema = z.object({
  accountName: z.string().default(''),
  /** 0-based rows marked as Public in the right-side Stash dropdown (all other rows are Non-Public) */
  publicRowIndices: z.array(z.number().int().min(0).max(200)).default([]),
  /** Public tab names in top-to-bottom order of placement (zipped 1-to-1 with sorted publicRowIndices) */
  publicTabOrder: z.array(z.string()).default([]),
  /** Optional full top-to-bottom stash tab list including BOTH non-public (or `-` placeholders) and public tabs */
  tabOrder: z.array(z.string()).default([]),
  /** Computed or explicit 0-based row indices per tab name */
  tabRowMap: z.record(z.string(), z.number().int().min(0).max(200)).default({}),
  /** Deprecated: superseded by the `regex-builder` config `showStashOverlayArrows` (read only by the one-time settings migration). */
  showOverlayArrows: z.boolean().default(true),
  /** Deprecated: superseded by the `regex-builder` config `autoClearStashOnZoneLeave` (read only by the one-time settings migration). */
  autoClearOnZoneLeave: z.boolean().default(true),
  /** Deprecated: superseded by the `regex-builder` config `autoSyncPublicStashOnStartup` (read only by the one-time settings migration). */
  autoSyncOnStartup: z.boolean().default(true),
  rail: StashRailCalibrationSchema.prefault({}),
});

/** Schema of GitHub Releases auto-update settings. */
export const UpdateConfigSchema = z.object({
  /** Automatically check GitHub Releases on startup (throttled via SQLite cache) */
  autoCheckOnStartup: z.boolean().default(true),
  /** Target GitHub repository slug (`owner/repo`) for release checks & binary downloads */
  githubRepo: z.string().min(3).default(POETOOLKIT_GITHUB_REPO),
});

/** Schema of one persisted plugin entry ({@link PluginPersistedState}) inside `AppSettings.plugins`. */
export const PluginPersistedEntrySchema = z.object({
  enabled: z.boolean().default(true),
  config: z.record(z.string(), z.unknown()).default({}),
});

/**
 * Root schema of all host settings.
 *
 * Parsed on every load and every `updateSettings` call, so every field has a default and
 * older `settings.json` files upgrade transparently.
 */
export const AppSettingsSchema = z.object({
  /** Trade league used for prices, Trade2 searches, and stash sync. */
  league: z.string().min(1).default('Conquerors of Wraeclast'),
  /** Detect the active league from the game's config/log files on startup. */
  autoDetectLeague: z.boolean().default(true),
  /** Opacity of overlay panels over the game (0.45-1). */
  overlayOpacity: z.number().min(0.45).max(1).default(0.94),
  /** Show the minimal status pill in click-through HUD mode. */
  hudVisible: z.boolean().default(true),
  /** Fall back to a normal Companion window when the game is not running. */
  companionModeFallback: z.boolean().default(true),
  /** Absolute path to PoE 2's `Client.txt`; empty means auto-detect. */
  clientLogPath: z.string().default(''),
  /** Browser used for external links (`system-default`, a detected browser ID, or `custom`). */
  preferredBrowserId: z.string().default('system-default'),
  /** Executable used when `preferredBrowserId` is `custom`. */
  customBrowserPath: z.string().default(''),
  /** Rebindable accelerators. */
  hotkeys: HotkeyConfigSchema.prefault({}),
  /** Memorized floating-panel layouts. */
  panelLayouts: PanelLayoutsSchema.prefault({}),
  /** Saved Stash/Vendor regex presets. */
  savedRegexPresets: z.array(SavedRegexPresetSchema).default([]),
  /** Public-stash search settings. */
  stashSearch: StashSearchConfigSchema.prefault({}),
  /** Deprecated legacy vendor toggles; superseded by the `regex-builder` plugin config. */
  vendorAutomation: VendorAutomationConfigSchema.prefault({}),
  /** GitHub Releases auto-update settings. */
  updates: UpdateConfigSchema.prefault({}),
  /** Persisted enabled state and isolated per-plugin settings keyed by PluginManifest.id */
  plugins: z.record(z.string(), PluginPersistedEntrySchema).default({}),
  /** IDs of the one-time settings migrations the host has already applied (never re-run). */
  appliedMigrations: z.array(z.string()).default([]),
});

/** Validated host settings, inferred from {@link AppSettingsSchema}. */
export type AppSettings = z.infer<typeof AppSettingsSchema>;
/** Accelerator map keyed by {@link HotkeyAction}, inferred from {@link HotkeyConfigSchema}. */
export type HotkeyConfig = z.infer<typeof HotkeyConfigSchema>;
/** Layout of every overlay panel, inferred from {@link PanelLayoutsSchema}. */
export type PanelLayouts = z.infer<typeof PanelLayoutsSchema>;
/** Public-stash search settings, inferred from {@link StashSearchConfigSchema}. */
export type StashSearchConfig = z.infer<typeof StashSearchConfigSchema>;
/**
 * Legacy vendor automation toggles, inferred from {@link VendorAutomationConfigSchema}.
 *
 * @deprecated Read the `regex-builder` plugin config ({@link RegexSearchPluginConfig}) instead.
 */
export type VendorAutomationConfig = z.infer<typeof VendorAutomationConfigSchema>;
/** Auto-update settings, inferred from {@link UpdateConfigSchema}. */
export type UpdateConfig = z.infer<typeof UpdateConfigSchema>;

/** Settings of a fresh install: {@link AppSettingsSchema} parsed from `{}`. */
export const DEFAULT_APP_SETTINGS: AppSettings = AppSettingsSchema.parse({});
