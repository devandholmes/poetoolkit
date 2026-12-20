/**
 * The plugins that ship with PoEToolkit, their configuration schemas, and the factory
 * that registers them.
 *
 * Each plugin follows the same pattern: a Zod `...ConfigSchema` (every field defaulted and
 * documented), the inferred `...Config` type, a `DEFAULT_...` object parsed from the schema,
 * and a {@link definePlugin} call. Copy this pattern for new plugins.
 *
 * @module
 */
import { z } from 'zod';
import { POETOOLKIT_VERSION } from '../version.js';
import type { DebugLogger } from '../logging/debug-logger.js';
import { definePlugin } from './define.js';
import { POB_PLUGIN } from './pob.js';
import { PluginRegistry } from './registry.js';
import type { AnyPluginDefinition, PluginManifest } from './types.js';

// ======================== PLUGIN 1: PRICE CHECK & MARKET ========================

/** Configuration schema of the `price-check` plugin (Marketplace & Price Checker). */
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

/** Validated configuration of the `price-check` plugin. */
export type PriceCheckPluginConfig = z.infer<typeof PriceCheckPluginConfigSchema>;

/** Default `price-check` configuration, parsed from {@link PriceCheckPluginConfigSchema}. */
export const DEFAULT_PRICE_CHECK_PLUGIN_CONFIG: PriceCheckPluginConfig =
  PriceCheckPluginConfigSchema.parse({});

/**
 * Marketplace & Price Checker (`price-check`, `Ctrl+D`): parses the hovered item from the
 * clipboard, shows poe.ninja rates, live GGG Trade2 listings with affix tiers, and a sell-price
 * estimate.
 */
export const PRICE_CHECK_PLUGIN = definePlugin<PriceCheckPluginConfig>({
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
    trayLabel: 'Price Check',
    permissions: ['clipboard', 'trade-api'],
  },
  configSchema: PriceCheckPluginConfigSchema,
  defaultConfig: DEFAULT_PRICE_CHECK_PLUGIN_CONFIG,
});

// ======================== PLUGIN 2: STASH & VENDOR REGEX SEARCH ========================

/** Configuration schema of the `regex-builder` plugin (Stash & NPC Vendor Regex Search). */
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

/** Validated configuration of the `regex-builder` plugin. */
export type RegexSearchPluginConfig = z.infer<typeof RegexSearchPluginConfigSchema>;

/** Default `regex-builder` configuration, parsed from {@link RegexSearchPluginConfigSchema}. */
export const DEFAULT_REGEX_SEARCH_PLUGIN_CONFIG: RegexSearchPluginConfig =
  RegexSearchPluginConfigSchema.parse({});

/**
 * Stash & NPC Vendor Regex Search (`regex-builder`, `Ctrl+R`): builds 250-character PoE 2
 * search expressions, keeps saved presets, shows the Town Quick Bar HUD and the Stash Rail
 * arrows, and reacts to vendor dialogue in `Client.txt`.
 */
export const REGEX_SEARCH_PLUGIN = definePlugin<RegexSearchPluginConfig>({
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
    trayLabel: 'Stash & Vendor Regex',
    autoOpenTriggers: [
      {
        gameLogEvent: 'vendor-interaction',
        configToggle: 'autoOpenOnVendorDialogue',
        panelParams: { preferredRegexTarget: 'vendor' },
      },
    ],
    permissions: ['clipboard', 'trade-api', 'game-log', 'overlay-hud'],
  },
  configSchema: RegexSearchPluginConfigSchema,
  defaultConfig: DEFAULT_REGEX_SEARCH_PLUGIN_CONFIG,
});

// ======================== PLUGIN 3: WIKI, BOSS & GUIDE LOOKUP ========================

/** Configuration schema of the `item-lookup` plugin (Wiki, Boss & Guide Lookup). */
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

/** Validated configuration of the `item-lookup` plugin. */
export type WikiLookupPluginConfig = z.infer<typeof WikiLookupPluginConfigSchema>;

/** Default `item-lookup` configuration, parsed from {@link WikiLookupPluginConfigSchema}. */
export const DEFAULT_WIKI_LOOKUP_PLUGIN_CONFIG: WikiLookupPluginConfig =
  WikiLookupPluginConfigSchema.parse({});

/**
 * Wiki, Boss & Guide Lookup (`item-lookup`, `Ctrl+K`): offline codex of quests, bosses, and
 * mechanics, live poe2wiki.net search with Quick Read summaries, and links to external
 * databases.
 */
export const WIKI_LOOKUP_PLUGIN = definePlugin<WikiLookupPluginConfig>({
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
    trayLabel: 'Wiki, Boss & Guide Search',
    permissions: ['wiki-api'],
  },
  configSchema: WikiLookupPluginConfigSchema,
  defaultConfig: DEFAULT_WIKI_LOOKUP_PLUGIN_CONFIG,
});

const communitySchema = z.strictObject({});

/** Opt-in host for locally installed, data-only routes. */
export const COMMUNITY_PLUGIN = definePlugin({
  manifest: {
    id: 'community-addons',
    name: 'Community Addons',
    shortLabel: 'Addons',
    description: 'Import local campaign checklists and show objectives for the current zone.',
    version: POETOOLKIT_VERSION,
    author: 'PoEToolkit',
    category: 'knowledge',
    defaultEnabled: false,
    permissions: ['game-log', 'overlay-hud'],
  },
  configSchema: communitySchema,
  defaultConfig: communitySchema.parse({}),
});

/**
 * Every built-in plugin, in registration (and therefore navigation) order.
 *
 * To ship a new built-in plugin, append its definition here and add its ID to
 * {@link BuiltinPluginId}; `plugins/builtins.test.ts` then checks that its panel layout,
 * size limits, and hotkey are wired consistently.
 */
export const BUILTIN_PLUGINS: ReadonlyArray<AnyPluginDefinition> = [
  PRICE_CHECK_PLUGIN,
  REGEX_SEARCH_PLUGIN,
  WIKI_LOOKUP_PLUGIN,
  POB_PLUGIN,
  COMMUNITY_PLUGIN,
];

/**
 * Looks up the manifest of a built-in plugin without a registry (for example to render
 * Settings rows before the first IPC round-trip).
 *
 * @param id - Plugin ID.
 * @returns The manifest, or `undefined` when `id` is not a built-in plugin.
 */
export function getBuiltinPluginManifest(id: string): PluginManifest | undefined {
  return BUILTIN_PLUGINS.find((plugin) => plugin.manifest.id === id)?.manifest;
}

/**
 * Creates a {@link PluginRegistry} with every entry of {@link BUILTIN_PLUGINS} registered
 * (not yet initialized).
 *
 * @param logger - Optional structured logger passed to the registry.
 * @returns A registry ready for {@link PluginRegistry.initializeAll}.
 */
export function createDefaultPluginRegistry(logger?: DebugLogger): PluginRegistry {
  const registry = new PluginRegistry(logger);
  for (const plugin of BUILTIN_PLUGINS) {
    registry.register(plugin);
  }
  return registry;
}
