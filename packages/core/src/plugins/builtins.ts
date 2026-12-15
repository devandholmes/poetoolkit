import { z } from 'zod';
import { POETOOLKIT_VERSION } from '../version.js';
import type { DebugLogger } from '../logging/debug-logger.js';
import { PluginRegistry } from './registry.js';
import type { PluginDefinition } from './types.js';

// ======================== PLUGIN 1: PRICE CHECK & MARKET ========================

export const PriceCheckPluginConfigSchema = z.object({
  /** Automatically execute a live GGG Trade2 query immediately on Ctrl+D capture */
  autoSearchOnCapture: z.boolean().default(false),
  /** Filter live Trade2 queries to online sellers by default */
  defaultOnlineOnly: z.boolean().default(true),
  /** Include the copied item's iLvl as a minimum filter by default */
  includeItemLevelByDefault: z.boolean().default(false),
  /** Display Prefix (P1-P10) and Suffix (S1-S10) tier pills on Trade2 listings */
  showAffixTierBadges: z.boolean().default(true),
  /** Show the outlier-trimmed poe.ninja + Trade2 Sell-Price Estimator banner */
  showSellPriceEstimate: z.boolean().default(true),
});

export type PriceCheckPluginConfig = z.infer<typeof PriceCheckPluginConfigSchema>;

export const DEFAULT_PRICE_CHECK_PLUGIN_CONFIG: PriceCheckPluginConfig =
  PriceCheckPluginConfigSchema.parse({});

export const PRICE_CHECK_PLUGIN: PluginDefinition<PriceCheckPluginConfig> = {
  manifest: {
    id: 'price-check',
    name: 'Marketplace & Price Checker',
    shortLabel: 'Price Check',
    version: POETOOLKIT_VERSION,
    description:
      'Clipboard item parser, poe.ninja currency/unique rates, live GGG Trade2 Prefix/Suffix inspection, and sell-price estimator.',
    author: 'PoEToolkit',
    category: 'market',
    defaultEnabled: true,
    hotkeyAction: 'priceCheck',
    defaultHotkey: 'Ctrl+D',
    permissions: ['clipboard', 'trade-api'],
  },
  configSchema: PriceCheckPluginConfigSchema,
  defaultConfig: DEFAULT_PRICE_CHECK_PLUGIN_CONFIG,
};

// ======================== PLUGIN 2: STASH & VENDOR REGEX SEARCH ========================

export const RegexSearchPluginConfigSchema = z.object({
  /** Default active target when opening the Regex Builder */
  defaultTarget: z.enum(['vendor', 'stash']).default('vendor'),
  /** Automatically display the hover-clickable Quick Vendor & Stash bar in PoE 2 Towns & Hideouts */
  autoShowTownPresetBar: z.boolean().default(true),
  /** Automatically open the Regex Builder in Vendor mode when Client.txt logs an NPC vendor dialogue */
  autoOpenOnVendorDialogue: z.boolean().default(true),
  /** Show click-through right-side Stash Rail arrows when a search matches synced public stash tabs */
  showStashOverlayArrows: z.boolean().default(true),
  /** Automatically clear active Stash Rail highlight arrows when leaving a town/hideout zone */
  autoClearStashOnZoneLeave: z.boolean().default(true),
  /** Background-sync public stash tabs on startup when the SQLite snapshot exceeds its 10m TTL */
  autoSyncPublicStashOnStartup: z.boolean().default(true),
});

export type RegexSearchPluginConfig = z.infer<typeof RegexSearchPluginConfigSchema>;

export const DEFAULT_REGEX_SEARCH_PLUGIN_CONFIG: RegexSearchPluginConfig =
  RegexSearchPluginConfigSchema.parse({});

export const REGEX_SEARCH_PLUGIN: PluginDefinition<RegexSearchPluginConfig> = {
  manifest: {
    id: 'regex-builder',
    name: 'Stash & NPC Vendor Regex Search',
    shortLabel: 'Regex',
    version: POETOOLKIT_VERSION,
    description:
      '3-step Base Item & Stat regex builder (250-char limit), saved Vendor/Stash presets, Town Quick Bar, and right-side Stash Rail arrows.',
    author: 'PoEToolkit',
    category: 'search',
    defaultEnabled: true,
    hotkeyAction: 'regexBuilder',
    defaultHotkey: 'Ctrl+R',
    permissions: ['clipboard', 'trade-api', 'game-log', 'overlay-hud'],
  },
  configSchema: RegexSearchPluginConfigSchema,
  defaultConfig: DEFAULT_REGEX_SEARCH_PLUGIN_CONFIG,
};

// ======================== PLUGIN 3: WIKI, BOSS & GUIDE LOOKUP ========================

export const WikiLookupPluginConfigSchema = z.object({
  /** Query live poe2wiki.net MediaWiki API as you type (cached locally in SQLite) */
  enableLiveWikiSearch: z.boolean().default(true),
  /** Enable inline Quick Read article summaries inside the overlay */
  showInlineQuickRead: z.boolean().default(true),
  /** Default codex filter category when opening Wiki & Guides */
  defaultCategory: z
    .enum([
      'All',
      'Quest & Bonus',
      'Boss',
      'Guide & Mechanic',
      'Currency',
      'Unique',
      'Omen',
      'Rune',
      'Soul Core',
      'Base Type',
    ])
    .default('All'),
  /** Highlighted primary external database button in the Multi-Database Hub */
  preferredGuideHub: z.enum(['poe2wiki', 'poe2db', 'maxroll', 'mobalytics']).default('poe2wiki'),
});

export type WikiLookupPluginConfig = z.infer<typeof WikiLookupPluginConfigSchema>;

export const DEFAULT_WIKI_LOOKUP_PLUGIN_CONFIG: WikiLookupPluginConfig =
  WikiLookupPluginConfigSchema.parse({});

export const WIKI_LOOKUP_PLUGIN: PluginDefinition<WikiLookupPluginConfig> = {
  manifest: {
    id: 'item-lookup',
    name: 'Wiki, Boss & Guide Lookup',
    shortLabel: 'Wiki & Guides',
    version: POETOOLKIT_VERSION,
    description:
      'Offline Act 1–3 quests, permanent bonuses, boss mechanics, live poe2wiki.net search with Quick Read, and multi-database links.',
    author: 'PoEToolkit',
    category: 'knowledge',
    defaultEnabled: true,
    hotkeyAction: 'itemLookup',
    defaultHotkey: 'Ctrl+K',
    permissions: ['wiki-api'],
  },
  configSchema: WikiLookupPluginConfigSchema,
  defaultConfig: DEFAULT_WIKI_LOOKUP_PLUGIN_CONFIG,
};

export const BUILTIN_PLUGINS: ReadonlyArray<PluginDefinition<unknown>> = [
  PRICE_CHECK_PLUGIN as PluginDefinition<unknown>,
  REGEX_SEARCH_PLUGIN as PluginDefinition<unknown>,
  WIKI_LOOKUP_PLUGIN as PluginDefinition<unknown>,
];

/**
 * Constructs a `PluginRegistry` pre-populated with all built-in v1.0.0 plugins.
 */
export function createDefaultPluginRegistry(logger?: DebugLogger): PluginRegistry {
  const registry = new PluginRegistry(logger);
  for (const plugin of BUILTIN_PLUGINS) {
    registry.register(plugin);
  }
  return registry;
}
