import { z } from 'zod';
import { POETOOLKIT_GITHUB_REPO } from '../version.js';
import { DEFAULT_PANEL_LAYOUTS } from '../overlay/layout.js';
import { DEFAULT_STASH_RAIL_CALIBRATION } from '../stash/indexer.js';

/**
 * Core feature modules of poetoolkit — focused strictly on the 3 core pillars
 * (Price Checker, Wiki & Guide Search, Dual-Target Stash/Vendor Regex) + Settings.
 */
export type ToolModuleId =
  | 'price-check'
  | 'regex-builder'
  | 'item-lookup'
  | 'settings';

export interface ToolModuleManifest {
  id: ToolModuleId;
  title: string;
  shortLabel: string;
  description: string;
  defaultHotkey?: string;
}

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
    id: 'settings',
    title: 'Settings & Hotkeys',
    shortLabel: 'Settings',
    description: 'Configure league, Client.txt log path, browser, panel layouts, updates, cache, and hotkeys.',
    defaultHotkey: 'Shift+F10',
  },
];

export const HotkeyConfigSchema = z.object({
  priceCheck: z.string().default('Ctrl+D'),
  regexBuilder: z.string().default('Ctrl+R'),
  itemLookup: z.string().default('Ctrl+K'),
  toggleOverlayMode: z.string().default('Shift+F9'),
  openSettings: z.string().default('Shift+F10'),
});

export const OverlayAnchorPresetSchema = z.enum([
  'right-of-cursor',
  'left-of-cursor',
  'left-of-inventory',
  'right-of-stash',
  'center',
  'custom',
]);

export const PanelLayoutConfigSchema = z.object({
  anchor: OverlayAnchorPresetSchema,
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().min(320).max(1600),
  height: z.number().min(320).max(1400),
});

export const PanelLayoutsSchema = z.object({
  'price-check': PanelLayoutConfigSchema.default(DEFAULT_PANEL_LAYOUTS['price-check']),
  'regex-builder': PanelLayoutConfigSchema.default(DEFAULT_PANEL_LAYOUTS['regex-builder']),
  'item-lookup': PanelLayoutConfigSchema.default(DEFAULT_PANEL_LAYOUTS['item-lookup']),
  settings: PanelLayoutConfigSchema.default(DEFAULT_PANEL_LAYOUTS.settings),
});

export const SelectedStatRuleSchema = z.object({
  statId: z.string(),
  minValue: z.number().optional(),
  intent: z.enum(['include', 'exclude']).default('include'),
});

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

export const VendorAutomationConfigSchema = z.object({
  /** Auto-shows the sleek hover-clickable Quick Vendor Preset Dock whenever inside a PoE 2 Town or Hideout */
  autoShowTownPresetBar: z.boolean().default(true),
  /** Auto-opens the Regex Overlay in Vendor mode when Client.txt detects a vendor NPC interaction */
  autoOpenOnVendorDialogue: z.boolean().default(true),
});

export const StashRailCalibrationSchema = z.object({
  xPct: z.number().min(0).max(0.95).default(DEFAULT_STASH_RAIL_CALIBRATION.xPct),
  yPct: z.number().min(0).max(0.9).default(DEFAULT_STASH_RAIL_CALIBRATION.yPct),
  widthPct: z.number().min(0.03).max(0.3).default(DEFAULT_STASH_RAIL_CALIBRATION.widthPct),
  rowHeightPct: z.number().min(0.01).max(0.08).default(DEFAULT_STASH_RAIL_CALIBRATION.rowHeightPct),
  maxVisibleRows: z.number().int().min(5).max(50).default(DEFAULT_STASH_RAIL_CALIBRATION.maxVisibleRows),
  arrowSide: z.enum(['right', 'left']).default(DEFAULT_STASH_RAIL_CALIBRATION.arrowSide),
});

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
  showOverlayArrows: z.boolean().default(true),
  autoClearOnZoneLeave: z.boolean().default(true),
  /** Automatically background-sync public stash when cached SQLite snapshot exceeds TTL */
  autoSyncOnStartup: z.boolean().default(true),
  rail: StashRailCalibrationSchema.default({}),
});

export const UpdateConfigSchema = z.object({
  /** Automatically check GitHub Releases on startup (throttled via SQLite cache) */
  autoCheckOnStartup: z.boolean().default(true),
  /** Target GitHub repository slug (`owner/repo`) for release checks & binary downloads */
  githubRepo: z.string().min(3).default(POETOOLKIT_GITHUB_REPO),
});

export const PluginPersistedEntrySchema = z.object({
  enabled: z.boolean().default(true),
  config: z.record(z.string(), z.unknown()).default({}),
});

export const AppSettingsSchema = z.object({
  league: z.string().min(1).default('Conquerors of Wraeclast'),
  autoDetectLeague: z.boolean().default(true),
  overlayOpacity: z.number().min(0.45).max(1).default(0.94),
  hudVisible: z.boolean().default(true),
  companionModeFallback: z.boolean().default(true),
  clientLogPath: z.string().default(''),
  preferredBrowserId: z.string().default('system-default'),
  customBrowserPath: z.string().default(''),
  hotkeys: HotkeyConfigSchema.default({}),
  panelLayouts: PanelLayoutsSchema.default({}),
  savedRegexPresets: z.array(SavedRegexPresetSchema).default([]),
  stashSearch: StashSearchConfigSchema.default({}),
  vendorAutomation: VendorAutomationConfigSchema.default({}),
  updates: UpdateConfigSchema.default({}),
  /** Persisted enabled state and isolated per-plugin settings keyed by PluginManifest.id */
  plugins: z.record(z.string(), PluginPersistedEntrySchema).default({}),
});

export type AppSettings = z.infer<typeof AppSettingsSchema>;
export type HotkeyConfig = z.infer<typeof HotkeyConfigSchema>;
export type PanelLayouts = z.infer<typeof PanelLayoutsSchema>;
export type StashSearchConfig = z.infer<typeof StashSearchConfigSchema>;
export type VendorAutomationConfig = z.infer<typeof VendorAutomationConfigSchema>;
export type UpdateConfig = z.infer<typeof UpdateConfigSchema>;

export const DEFAULT_APP_SETTINGS: AppSettings = AppSettingsSchema.parse({});
