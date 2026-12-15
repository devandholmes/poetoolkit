import { POETOOLKIT_USER_AGENT } from '../version.js';
import type { ParsedItem, ParsedMod } from '../types/item.js';
import type { FetchLike } from './poe-ninja.js';
import { GggDynamicRateLimiter, type RateLimitSnapshot } from './rate-limiter.js';
import { buildTrade2BrowserUrl } from './urls.js';

/** One stat from GGG's `/api/trade2/data/stats` dictionary. */
export interface TradeStatEntry {
  id: string;
  text: string;
  type: string;
  normalizedTemplate: string;
}

/** One base type from GGG's `/api/trade2/data/items` dictionary. */
export interface TradeBaseItemEntry {
  type: string;
  groupId: string;
}

/** Result of matching a parsed name against the official base-type list. */
export interface ResolvedBaseType {
  baseType: string;
  verified: boolean;
  category?: string;
}

/** A stat filter the user toggled in the Price Check panel for a Trade2 search. */
export interface SelectedModFilter {
  modId: string;
  enabled: boolean;
  min?: number;
  max?: number;
  tradeStatId?: string;
}

/** Inputs of {@link Trade2Client.search}. */
export interface TradeSearchOptions {
  league: string;
  item: ParsedItem;
  modFilters?: SelectedModFilter[];
  includeItemLevel?: boolean;
  minItemLevel?: number;
  includeRarity?: boolean;
  includeBaseType?: boolean;
  corrupted?: 'any' | 'yes' | 'no';
  /** Maps to PoE 2 Trade2 `status.option`: `'available'` (Instant Buyout + Online) when true, `'any'` when false */
  onlineOnly?: boolean;
  maxResults?: number;
}

/** One modifier of a Trade2 listing, with tier and roll range when GGG provides them. */
export interface TradeListingMod {
  text: string;
  origin: 'implicit' | 'explicit' | 'enchant' | 'rune' | 'fractured' | 'desecrated';
  affixType: 'prefix' | 'suffix' | 'implicit' | 'enchant' | 'rune' | 'unknown';
  tier?: string;
  affixName?: string;
  rangeText?: string;
}

/** One property line (for example `Physical Damage: 20-40`) of a Trade2 listing. */
export interface TradeListingProperty {
  name: string;
  value: string;
}

/** One Trade2 listing, flattened for display (price, seller, mods grouped by slot). */
export interface TradeListingItem {
  id: string;
  priceAmount: number;
  priceCurrency: string;
  accountName: string;
  characterName: string;
  indexedIso: string;
  itemLevel?: number;
  corrupted?: boolean;
  rarity?: string;
  socketsCount?: number;
  note?: string;
  whisper?: string;
  itemName: string;
  baseType: string;
  properties: TradeListingProperty[];
  prefixes: TradeListingMod[];
  suffixes: TradeListingMod[];
  implicits: TradeListingMod[];
  otherMods: TradeListingMod[];
}

/** One league from `/api/trade2/data/leagues`. */
export interface Trade2LeagueInfo {
  id: string;
  text: string;
  realm: string;
}

/**
 * Outcome of a Trade2 search.
 *
 * When GGG requires a logged-in session, `requiresBrowserAuth` is `true` and the UI offers the
 * visible login window instead of bypassing Cloudflare.
 */
export interface TradeSearchResult {
  queryId?: string;
  total: number;
  listings: TradeListingItem[];
  browserUrl: string;
  queryPayload: Record<string, unknown>;
  rateLimit: RateLimitSnapshot;
  fromCache: boolean;
  requiresBrowserAuth?: boolean;
  error?: string;
}

/**
 * Authoritative mapping from PoE 2 clipboard `Item Class:` strings to official
 * GGG `/api/trade2/data/filters` `type_filters.category` option IDs (matching Exiled Exchange 2).
 */
export const ITEM_CLASS_TO_TRADE2_CATEGORY: Record<string, { category: string; itemGroup: string }> = {
  claws: { category: 'weapon.claw', itemGroup: 'weapon' },
  daggers: { category: 'weapon.dagger', itemGroup: 'weapon' },
  'one hand swords': { category: 'weapon.onesword', itemGroup: 'weapon' },
  'two hand swords': { category: 'weapon.twosword', itemGroup: 'weapon' },
  'one hand axes': { category: 'weapon.oneaxe', itemGroup: 'weapon' },
  'two hand axes': { category: 'weapon.twoaxe', itemGroup: 'weapon' },
  'one hand maces': { category: 'weapon.onemace', itemGroup: 'weapon' },
  'two hand maces': { category: 'weapon.twomace', itemGroup: 'weapon' },
  spears: { category: 'weapon.spear', itemGroup: 'weapon' },
  flails: { category: 'weapon.flail', itemGroup: 'weapon' },
  quarterstaves: { category: 'weapon.warstaff', itemGroup: 'weapon' },
  talismans: { category: 'weapon.talisman', itemGroup: 'weapon' },
  bows: { category: 'weapon.bow', itemGroup: 'weapon' },
  crossbows: { category: 'weapon.crossbow', itemGroup: 'weapon' },
  wands: { category: 'weapon.wand', itemGroup: 'weapon' },
  sceptres: { category: 'weapon.sceptre', itemGroup: 'weapon' },
  staves: { category: 'weapon.staff', itemGroup: 'weapon' },
  'fishing rods': { category: 'weapon.rod', itemGroup: 'weapon' },
  helmets: { category: 'armour.helmet', itemGroup: 'armour' },
  'body armours': { category: 'armour.chest', itemGroup: 'armour' },
  gloves: { category: 'armour.gloves', itemGroup: 'armour' },
  boots: { category: 'armour.boots', itemGroup: 'armour' },
  quivers: { category: 'armour.quiver', itemGroup: 'armour' },
  shields: { category: 'armour.shield', itemGroup: 'armour' },
  focuses: { category: 'armour.focus', itemGroup: 'armour' },
  bucklers: { category: 'armour.buckler', itemGroup: 'armour' },
  amulets: { category: 'accessory.amulet', itemGroup: 'accessory' },
  belts: { category: 'accessory.belt', itemGroup: 'accessory' },
  rings: { category: 'accessory.ring', itemGroup: 'accessory' },
  jewels: { category: 'jewel', itemGroup: 'jewel' },
  'life flasks': { category: 'flask.life', itemGroup: 'flask' },
  'mana flasks': { category: 'flask.mana', itemGroup: 'flask' },
  charms: { category: 'flask.charm', itemGroup: 'flask' },
  waystones: { category: 'map.waystone', itemGroup: 'map' },
  tablets: { category: 'map.tablet', itemGroup: 'map' },
  'map fragments': { category: 'map.fragment', itemGroup: 'map' },
  'expedition logbooks': { category: 'map.logbook', itemGroup: 'map' },
  'pinnacle keys': { category: 'map.bosskey', itemGroup: 'map' },
  relics: { category: 'sanctum.relic', itemGroup: 'sanctum' },
  'skill gems': { category: 'gem.activegem', itemGroup: 'gem' },
  'support gems': { category: 'gem.supportgem', itemGroup: 'gem' },
  'spirit gems': { category: 'gem.metagem', itemGroup: 'gem' },
  'uncut skill gems': { category: 'currency', itemGroup: 'currency' },
  'uncut spirit gems': { category: 'currency', itemGroup: 'currency' },
  'uncut support gems': { category: 'currency', itemGroup: 'currency' },
  'stackable currency': { category: 'currency', itemGroup: 'currency' },
  omens: { category: 'currency.omen', itemGroup: 'currency' },
  runes: { category: 'currency.rune', itemGroup: 'currency' },
  'soul cores': { category: 'currency.soulcore', itemGroup: 'currency' },
};

function normalizeStatTemplate(text: string): string {
  return text
    .toLowerCase()
    .replace(/\+#/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strips PoE 2 inline tooltip link markup like `[Spirit|Spirit]` or `[Sceptre]` -> `Spirit`, `Sceptre`.
 */
export function stripPoeMarkup(text: string): string {
  return text
    .replace(/\[[^\]|]+\|([^\]]+)\]/g, '$1')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

interface RawTradeModObject {
  description?: string;
  domain?: string;
  mods?: Array<{
    name?: string;
    tier?: string;
    magnitudes?: Array<{ min?: string | number; max?: string | number }>;
  }>;
}

function parseRawTradeModEntry(
  raw: string | RawTradeModObject,
  origin: TradeListingMod['origin'],
): TradeListingMod | null {
  if (typeof raw === 'string') {
    const clean = stripPoeMarkup(raw);
    if (!clean) return null;
    return {
      text: clean,
      origin,
      affixType:
        origin === 'implicit'
          ? 'implicit'
          : origin === 'enchant'
            ? 'enchant'
            : origin === 'rune'
              ? 'rune'
              : 'unknown',
    };
  }

  const clean = stripPoeMarkup(raw.description ?? '');
  if (!clean) return null;

  const firstMeta = raw.mods?.[0];
  const tier = firstMeta?.tier?.trim();
  const affixName = firstMeta?.name?.trim();
  let affixType: TradeListingMod['affixType'] =
    origin === 'implicit'
      ? 'implicit'
      : origin === 'enchant'
        ? 'enchant'
        : origin === 'rune'
          ? 'rune'
          : 'unknown';

  if (tier) {
    if (tier.toUpperCase().startsWith('P')) affixType = 'prefix';
    else if (tier.toUpperCase().startsWith('S')) affixType = 'suffix';
  }

  const rangeParts = (firstMeta?.magnitudes ?? [])
    .filter((m) => m.min !== undefined && m.max !== undefined)
    .map((m) => `${m.min}–${m.max}`);

  return {
    text: clean,
    origin,
    affixType,
    tier,
    affixName,
    rangeText: rangeParts.length > 0 ? rangeParts.join(', ') : undefined,
  };
}

/**
 * Maps a clipboard `Item Class:` value to Trade2's category filter.
 *
 * @param itemClass - For example `Bows` (case-insensitive).
 * @returns The category and item group, or `{}` when unknown.
 */
export function mapItemClassToTrade2Category(itemClass: string): {
  category?: string;
  itemGroup?: string;
} {
  const entry = ITEM_CLASS_TO_TRADE2_CATEGORY[itemClass.trim().toLowerCase()];
  return entry ? { category: entry.category, itemGroup: entry.itemGroup } : {};
}

/**
 * Rate-limited client for GGG's official PoE 2 Trade2 API: leagues, stat and base-type
 * dictionaries, and similar-item searches with short-lived result caching.
 *
 * Every request goes through a {@link GggDynamicRateLimiter} fed by GGG's response headers.
 */
export class Trade2Client {
  private readonly rateLimiter = new GggDynamicRateLimiter();
  private statDictionary = new Map<string, TradeStatEntry[]>();
  private statsLoaded = false;

  /** Authoritative PoE 2 base item types loaded from `/api/trade2/data/items` */
  private baseTypesExact = new Map<string, TradeBaseItemEntry>();
  private baseTypesByLength: TradeBaseItemEntry[] = [];
  private itemsLoaded = false;
  private itemsLoadPromise: Promise<number> | null = null;

  private searchCache = new Map<string, { expiresAt: number; result: TradeSearchResult }>();

  /** @param fetcher - HTTP client used for Trade2 requests. */
  constructor(private readonly fetcher: FetchLike) {}

  /** Returns the live rate-limit state of this client. */
  getRateLimitSnapshot(): RateLimitSnapshot {
    return this.rateLimiter.getSnapshot();
  }

  /**
   * Fetches active Path of Exile 2 leagues directly from `/api/trade2/data/leagues`
   * (e.g. `Conquerors of Wraeclast`, `HC Conquerors of Wraeclast`, `Standard`, `Hardcore`).
   */
  async fetchLeagues(): Promise<Trade2LeagueInfo[]> {
    try {
      const res = await this.rateLimiter.schedule(() =>
        this.fetcher('https://www.pathofexile.com/api/trade2/data/leagues', {
          headers: {
            Accept: 'application/json',
            'User-Agent': POETOOLKIT_USER_AGENT,
          },
        }),
      );
      this.rateLimiter.updateFromHeaders(res.headers, res.status);
      if (!res.ok) return [];
      const json = (await res.json()) as {
        result?: Array<{ id?: string; text?: string; realm?: string }>;
      };
      return (json.result ?? [])
        .filter((l): l is { id: string; text?: string; realm?: string } => Boolean(l.id))
        .map((l) => ({
          id: l.id,
          text: l.text ?? l.id,
          realm: l.realm ?? 'poe2',
        }));
    } catch {
      return [];
    }
  }

  /**
   * Loads GGG's official `/api/trade2/data/items` registry (~4,300 PoE 2 base types & uniques),
   * matching Exiled Exchange 2's authoritative base-type resolution for Magic, Superior,
   * and Rare items so `query.type` and PoE2DB/Wiki links always target the exact base item.
   */
  async loadItemRegistry(): Promise<number> {
    if (this.itemsLoaded && this.baseTypesExact.size > 0) {
      return this.baseTypesExact.size;
    }
    if (this.itemsLoadPromise) {
      return this.itemsLoadPromise;
    }

    this.itemsLoadPromise = (async () => {
      try {
        const res = await this.rateLimiter.schedule(() =>
          this.fetcher('https://www.pathofexile.com/api/trade2/data/items', {
            headers: {
              Accept: 'application/json',
              'User-Agent': POETOOLKIT_USER_AGENT,
            },
          }),
        );
        this.rateLimiter.updateFromHeaders(res.headers, res.status);
        if (!res.ok) return 0;

        const json = (await res.json()) as {
          result?: Array<{
            id: string;
            entries?: Array<{
              type?: string;
              name?: string;
              text?: string;
              flags?: { unique?: boolean };
            }>;
          }>;
        };

        const exactMap = new Map<string, TradeBaseItemEntry>();
        for (const group of json.result ?? []) {
          for (const entry of group.entries ?? []) {
            const typeName = entry.type?.trim();
            if (!typeName) continue;
            const key = typeName.toLowerCase();
            if (!exactMap.has(key)) {
              exactMap.set(key, { type: typeName, groupId: group.id });
            }
          }
        }

        this.baseTypesExact = exactMap;
        // Sort longest base type names first so "Dualstring Bow" matches before "Bow"
        this.baseTypesByLength = Array.from(exactMap.values()).sort(
          (a, b) => b.type.length - a.type.length,
        );
        this.itemsLoaded = true;
        return exactMap.size;
      } catch {
        return 0;
      } finally {
        this.itemsLoadPromise = null;
      }
    })();

    return this.itemsLoadPromise;
  }

  /**
   * Resolves a parsed item's canonical PoE 2 base type against GGG's `/api/trade2/data/items`
   * registry (extracting e.g. `"Rattling Sceptre"` from `"Taskmaster's Rattling Sceptre"`
   * or `"Flaring Dualstring Bow of Celebration"`).
   */
  resolveCanonicalBaseType(item: ParsedItem): ResolvedBaseType {
    const { category, itemGroup } = mapItemClassToTrade2Category(item.itemClass);
    const cleanedCandidate = (item.baseType || item.name || '').trim();

    if (!this.itemsLoaded || this.baseTypesExact.size === 0) {
      return {
        baseType: cleanedCandidate,
        verified: false,
        category,
      };
    }

    // 1. Direct exact match on parsed baseType
    const direct = this.baseTypesExact.get(cleanedCandidate.toLowerCase());
    if (direct) {
      return { baseType: direct.type, verified: true, category };
    }

    // 2. Whole-word longest substring match against full title & baseType (Exiled Exchange 2 approach)
    const searchTargets = [cleanedCandidate, item.name].filter(Boolean);
    const orderedCandidates = itemGroup
      ? [
          ...this.baseTypesByLength.filter((e) => e.groupId === itemGroup),
          ...this.baseTypesByLength.filter((e) => e.groupId !== itemGroup),
        ]
      : this.baseTypesByLength;

    for (const target of searchTargets) {
      for (const entry of orderedCandidates) {
        if (entry.type.length > target.length) continue;
        const wordRe = new RegExp(`(?:^|\\s)${escapeRegExp(entry.type)}(?:$|\\s)`, 'i');
        if (wordRe.test(target)) {
          return { baseType: entry.type, verified: true, category };
        }
      }
    }

    return {
      baseType: cleanedCandidate,
      verified: false,
      category,
    };
  }

  /**
   * Returns all canonical base item names loaded from GGG's `/api/trade2/data/items` registry.
   */
  getKnownBaseTypes(): string[] {
    return Array.from(this.baseTypesExact.values(), (entry) => entry.type);
  }

  /**
   * Serializes the loaded GGG `/api/trade2/data/items` base registry for local SQLite caching.
   */
  exportItemRegistryCache(): Array<{ type: string; groupId: string }> {
    return this.baseTypesByLength.map((entry) => ({
      type: entry.type,
      groupId: entry.groupId,
    }));
  }

  /**
   * Hydrates the GGG base item registry directly from local SQLite cache (0 network calls).
   */
  hydrateItemRegistryCache(entries: Array<{ type: string; groupId: string }>): number {
    if (!Array.isArray(entries) || entries.length === 0) return 0;
    this.baseTypesExact.clear();
    for (const entry of entries) {
      const clean = entry?.type?.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!this.baseTypesExact.has(key)) {
        this.baseTypesExact.set(key, { type: clean, groupId: entry.groupId ?? '' });
      }
    }
    this.baseTypesByLength = Array.from(this.baseTypesExact.values()).sort(
      (a, b) => b.type.length - a.type.length,
    );
    this.itemsLoaded = this.baseTypesExact.size > 0;
    return this.baseTypesExact.size;
  }

  /**
   * Serializes the loaded GGG `/api/trade2/data/stats` dictionary for local SQLite caching.
   */
  exportStatDictionaryCache(): TradeStatEntry[] {
    const out: TradeStatEntry[] = [];
    for (const entries of this.statDictionary.values()) {
      for (const entry of entries) {
        out.push(entry);
      }
    }
    return out;
  }

  /**
   * Hydrates the Trade2 stat dictionary directly from local SQLite cache (0 network calls).
   */
  hydrateStatDictionaryCache(entries: TradeStatEntry[]): number {
    if (!Array.isArray(entries) || entries.length === 0) return 0;
    const map = new Map<string, TradeStatEntry[]>();
    for (const entry of entries) {
      if (!entry?.id || !entry?.text) continue;
      const normalized = entry.normalizedTemplate || normalizeStatTemplate(entry.text);
      const list = map.get(normalized) ?? [];
      list.push({
        id: entry.id,
        text: entry.text,
        type: entry.type,
        normalizedTemplate: normalized,
      });
      map.set(normalized, list);
    }
    this.statDictionary = map;
    this.statsLoaded = map.size > 0;
    return map.size;
  }

  /**
   * Loads official GGG Trade2 stat IDs so parsed clipboard templates map directly
   * to live stat filter IDs (e.g. `explicit.stat_...`).
   */
  async loadStatDictionary(): Promise<number> {
    if (this.statsLoaded && this.statDictionary.size > 0) {
      return this.statDictionary.size;
    }

    try {
      const res = await this.rateLimiter.schedule(() =>
        this.fetcher('https://www.pathofexile.com/api/trade2/data/stats', {
          headers: {
            Accept: 'application/json',
            'User-Agent': POETOOLKIT_USER_AGENT,
          },
        }),
      );
      this.rateLimiter.updateFromHeaders(res.headers, res.status);
      if (!res.ok) return 0;

      const json = (await res.json()) as {
        result?: Array<{
          id: string;
          label: string;
          entries: Array<{ id: string; text: string; type: string }>;
        }>;
      };

      const map = new Map<string, TradeStatEntry[]>();
      for (const group of json.result ?? []) {
        for (const entry of group.entries ?? []) {
          const normalized = normalizeStatTemplate(entry.text);
          const list = map.get(normalized) ?? [];
          list.push({
            id: entry.id,
            text: entry.text,
            type: entry.type,
            normalizedTemplate: normalized,
          });
          map.set(normalized, list);
        }
      }

      this.statDictionary = map;
      this.statsLoaded = true;
      return map.size;
    } catch {
      return 0;
    }
  }

  /**
   * Matches a parsed PoE 2 modifier against the loaded GGG Trade2 stat dictionary.
   */
  matchTradeStat(mod: ParsedMod): TradeStatEntry | undefined {
    const candidates = this.statDictionary.get(normalizeStatTemplate(mod.template));
    if (!candidates || candidates.length === 0) return undefined;

    const preferredType =
      mod.origin === 'implicit'
        ? 'implicit'
        : mod.origin === 'enchant'
          ? 'enchant'
          : mod.origin === 'rune'
            ? 'rune'
            : mod.origin === 'fractured'
              ? 'fractured'
              : 'explicit';

    return candidates.find((c) => c.type === preferredType) ?? candidates[0];
  }

  /**
   * Builds an official Path of Exile 2 Trade API JSON payload following Exiled Exchange 2's
   * validated schema:
   * - Uses `status.option: 'available'` (Instant Buyout + Online In Person) by default.
   * - Validates `query.type` against `/api/trade2/data/items` and falls back to `type_filters.category`
   *   so invalid Magic prefixes never cause HTTP 400 (`Unknown item base type`).
   * - Maps Waystone tier/packsize/rarity under `map_filters` (not `misc_filters`).
   * - Uses `rarity: 'nonunique'` for Normal/Magic/Rare comparisons.
   */
  buildQueryPayload(options: TradeSearchOptions): Record<string, unknown> {
    const { item } = options;
    const resolved = this.resolveCanonicalBaseType(item);

    const query: Record<string, unknown> = {
      status: { option: options.onlineOnly === false ? 'any' : 'available' },
      stats: [{ type: 'and', filters: [] as Array<Record<string, unknown>> }],
    };

    const filters: Record<string, unknown> = {};
    const typeFilters: Record<string, unknown> = {};
    const mapFilters: Record<string, unknown> = {};
    const miscFilters: Record<string, unknown> = {};
    const equipmentFilters: Record<string, unknown> = {};

    if (item.rarity === 'Unique' && item.name) {
      query.name = item.name;
      if (resolved.baseType && resolved.baseType !== item.name && (!this.itemsLoaded || resolved.verified)) {
        query.type = resolved.baseType;
      }
      typeFilters.rarity = { option: 'unique' };
    } else if (item.rarity === 'Currency' || item.rarity === 'Gem') {
      if (resolved.baseType) {
        query.type = resolved.baseType;
      }
    } else {
      // Normal / Magic / Rare equipment, Waystones, Tablets, Jewels, Flasks
      const canUseExactType =
        options.includeBaseType !== false &&
        Boolean(resolved.baseType) &&
        (!this.itemsLoaded || resolved.verified);

      if (canUseExactType) {
        query.type = resolved.baseType;
      } else if (resolved.category) {
        typeFilters.category = { option: resolved.category };
      }

      if (options.includeRarity && (item.rarity === 'Normal' || item.rarity === 'Magic' || item.rarity === 'Rare')) {
        typeFilters.rarity = { option: 'nonunique' };
      }
    }

    if (options.includeItemLevel && (options.minItemLevel ?? item.itemLevel)) {
      typeFilters.ilvl = { min: options.minItemLevel ?? item.itemLevel };
    }

    if (options.corrupted === 'yes') {
      miscFilters.corrupted = { option: 'true' };
    } else if (options.corrupted === 'no') {
      miscFilters.corrupted = { option: 'false' };
    }

    // PoE 2 Waystone filters live under `map_filters` (verified against /api/trade2/data/filters)
    if (item.waystone?.tier) {
      mapFilters.map_tier = { min: item.waystone.tier };
    }

    if (item.weapon?.totalDps && options.includeBaseType) {
      equipmentFilters.dps = { min: Math.floor(item.weapon.totalDps * 0.85) };
    }

    if (Object.keys(typeFilters).length > 0) {
      filters.type_filters = { filters: typeFilters };
    }
    if (Object.keys(mapFilters).length > 0) {
      filters.map_filters = { filters: mapFilters };
    }
    if (Object.keys(miscFilters).length > 0) {
      filters.misc_filters = { filters: miscFilters };
    }
    if (Object.keys(equipmentFilters).length > 0) {
      filters.equipment_filters = { filters: equipmentFilters };
    }
    if (Object.keys(filters).length > 0) {
      query.filters = filters;
    }

    const statFilters: Array<Record<string, unknown>> = [];
    for (const selected of options.modFilters ?? []) {
      if (!selected.enabled) continue;
      const parsedMod = item.mods.find((m) => m.id === selected.modId);
      const statId = selected.tradeStatId ?? (parsedMod ? this.matchTradeStat(parsedMod)?.id : undefined);
      if (!statId) continue;

      const valueObj: Record<string, number> = {};
      if (selected.min !== undefined && Number.isFinite(selected.min)) valueObj.min = selected.min;
      if (selected.max !== undefined && Number.isFinite(selected.max)) valueObj.max = selected.max;

      statFilters.push({
        id: statId,
        disabled: false,
        ...(Object.keys(valueObj).length > 0 ? { value: valueObj } : {}),
      });
    }

    query.stats = [{ type: 'and', filters: statFilters }];

    return {
      query,
      sort: { price: 'asc' },
    };
  }

  /**
   * Executes a rate-limited live search against GGG's official Trade2 API.
   * Ensures both the Trade2 item base registry and stat dictionary are loaded first.
   */
  async search(options: TradeSearchOptions): Promise<TradeSearchResult> {
    const league = options.league.trim() || 'Standard';
    const maxResults = Math.min(options.maxResults ?? 10, 10);

    // Load authoritative PoE 2 item bases so Magic/Superior base types always resolve cleanly
    if (!this.itemsLoaded) {
      await this.loadItemRegistry();
    }

    // Load stat dictionary if the user enabled specific mod filters
    if ((options.modFilters ?? []).some((f) => f.enabled && !f.tradeStatId)) {
      await this.loadStatDictionary();
    }

    const queryPayload = this.buildQueryPayload(options);
    const cacheKey = `${league}:${JSON.stringify(queryPayload)}`;
    const now = Date.now();
    const cached = this.searchCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return {
        ...cached.result,
        rateLimit: this.rateLimiter.getSnapshot(),
        fromCache: true,
      };
    }

    const fallbackBrowserUrl = buildTrade2BrowserUrl(league, { queryPayload });

    try {
      const searchUrl = `https://www.pathofexile.com/api/trade2/search/poe2/${encodeURIComponent(league)}`;
      const searchRes = await this.rateLimiter.schedule(() =>
        this.fetcher(searchUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': POETOOLKIT_USER_AGENT,
          },
          body: JSON.stringify(queryPayload),
        }),
      );

      this.rateLimiter.updateFromHeaders(searchRes.headers, searchRes.status);

      if (searchRes.status === 401 || searchRes.status === 403) {
        return {
          total: 0,
          listings: [],
          browserUrl: fallbackBrowserUrl,
          queryPayload,
          rateLimit: this.rateLimiter.getSnapshot(),
          fromCache: false,
          requiresBrowserAuth: true,
          error:
            'GGG Trade API requested browser sign-in or Cloudflare verification. Use "Sign In to PoE2 Trade" or open directly in your browser.',
        };
      }

      if (searchRes.status === 429) {
        return {
          total: 0,
          listings: [],
          browserUrl: fallbackBrowserUrl,
          queryPayload,
          rateLimit: this.rateLimiter.getSnapshot(),
          fromCache: false,
          error: 'GGG Trade API rate limit reached. Cooldown active — please retry in a few seconds.',
        };
      }

      if (!searchRes.ok) {
        const text = await searchRes.text().catch(() => '');
        return {
          total: 0,
          listings: [],
          browserUrl: fallbackBrowserUrl,
          queryPayload,
          rateLimit: this.rateLimiter.getSnapshot(),
          fromCache: false,
          error: `Trade API returned HTTP ${searchRes.status}${text ? `: ${text.slice(0, 140)}` : ''}`,
        };
      }

      const searchJson = (await searchRes.json()) as {
        id?: string;
        result?: string[];
        total?: number;
      };

      const queryId = searchJson.id;
      const resultIds = (searchJson.result ?? []).slice(0, maxResults);
      const total = searchJson.total ?? 0;
      const browserUrl = buildTrade2BrowserUrl(league, { queryId, queryPayload });

      if (!queryId || resultIds.length === 0) {
        const emptyResult: TradeSearchResult = {
          queryId,
          total,
          listings: [],
          browserUrl,
          queryPayload,
          rateLimit: this.rateLimiter.getSnapshot(),
          fromCache: false,
        };
        this.searchCache.set(cacheKey, { expiresAt: now + 90_000, result: emptyResult });
        return emptyResult;
      }

      const fetchUrl = `https://www.pathofexile.com/api/trade2/fetch/${resultIds.join(',')}?query=${encodeURIComponent(queryId)}&realm=poe2`;
      const fetchRes = await this.rateLimiter.schedule(() =>
        this.fetcher(fetchUrl, {
          headers: {
            Accept: 'application/json',
            'User-Agent': POETOOLKIT_USER_AGENT,
          },
        }),
      );
      this.rateLimiter.updateFromHeaders(fetchRes.headers, fetchRes.status);

      if (!fetchRes.ok) {
        return {
          queryId,
          total,
          listings: [],
          browserUrl,
          queryPayload,
          rateLimit: this.rateLimiter.getSnapshot(),
          fromCache: false,
          error: `Found ${total} results, but fetching listing details failed (HTTP ${fetchRes.status}).`,
        };
      }

      const fetchJson = (await fetchRes.json()) as {
        result?: Array<{
          id: string;
          listing?: {
            indexed?: string;
            whisper?: string;
            price?: { amount?: number; currency?: string };
            account?: { name?: string; lastCharacterName?: string };
          };
          item?: {
            name?: string;
            typeLine?: string;
            baseType?: string;
            rarity?: string;
            ilvl?: number;
            corrupted?: boolean;
            note?: string;
            sockets?: unknown[];
            properties?: Array<{ name?: string; values?: Array<[string, number]> }>;
            implicitMods?: Array<string | RawTradeModObject>;
            explicitMods?: Array<string | RawTradeModObject>;
            enchantMods?: Array<string | RawTradeModObject>;
            runeMods?: Array<string | RawTradeModObject>;
            fracturedMods?: Array<string | RawTradeModObject>;
            desecratedMods?: Array<string | RawTradeModObject>;
          };
        }>;
      };

      const listings: TradeListingItem[] = (fetchJson.result ?? [])
        .filter((entry) => entry?.listing?.price?.amount !== undefined)
        .map((entry) => {
          const rawItem = entry.item;
          const properties: TradeListingProperty[] = (rawItem?.properties ?? [])
            .map((p) => ({
              name: stripPoeMarkup(p.name ?? ''),
              value: (p.values ?? []).map((v) => v[0]).join(', '),
            }))
            .filter((p) => p.name && p.value);

          const implicits: TradeListingMod[] = (rawItem?.implicitMods ?? [])
            .map((m) => parseRawTradeModEntry(m, 'implicit'))
            .filter((m): m is TradeListingMod => m !== null);

          const prefixes: TradeListingMod[] = [];
          const suffixes: TradeListingMod[] = [];
          const otherMods: TradeListingMod[] = [];

          const classify = (
            list: Array<string | RawTradeModObject> | undefined,
            origin: TradeListingMod['origin'],
          ) => {
            for (const rawMod of list ?? []) {
              const parsedMod = parseRawTradeModEntry(rawMod, origin);
              if (!parsedMod) continue;
              if (parsedMod.affixType === 'prefix') prefixes.push(parsedMod);
              else if (parsedMod.affixType === 'suffix') suffixes.push(parsedMod);
              else otherMods.push(parsedMod);
            }
          };

          classify(rawItem?.fracturedMods, 'fractured');
          classify(rawItem?.explicitMods, 'explicit');
          classify(rawItem?.desecratedMods, 'desecrated');
          classify(rawItem?.enchantMods, 'enchant');
          classify(rawItem?.runeMods, 'rune');

          return {
            id: entry.id,
            priceAmount: entry.listing?.price?.amount ?? 0,
            priceCurrency: entry.listing?.price?.currency ?? 'exalted',
            accountName: entry.listing?.account?.name ?? 'Unknown',
            characterName: entry.listing?.account?.lastCharacterName ?? 'Unknown',
            indexedIso: entry.listing?.indexed ?? '',
            itemLevel: rawItem?.ilvl,
            corrupted: rawItem?.corrupted,
            rarity: rawItem?.rarity,
            socketsCount: rawItem?.sockets?.length,
            note: rawItem?.note,
            whisper: entry.listing?.whisper,
            itemName: rawItem?.name || rawItem?.typeLine || options.item.name,
            baseType: rawItem?.baseType || rawItem?.typeLine || options.item.baseType,
            properties,
            prefixes,
            suffixes,
            implicits,
            otherMods,
          };
        });

      const finalResult: TradeSearchResult = {
        queryId,
        total,
        listings,
        browserUrl,
        queryPayload,
        rateLimit: this.rateLimiter.getSnapshot(),
        fromCache: false,
      };

      this.searchCache.set(cacheKey, { expiresAt: now + 90_000, result: finalResult });
      return finalResult;
    } catch (err) {
      return {
        total: 0,
        listings: [],
        browserUrl: fallbackBrowserUrl,
        queryPayload,
        rateLimit: this.rateLimiter.getSnapshot(),
        fromCache: false,
        error: err instanceof Error ? err.message : 'Network error reaching PoE 2 Trade API.',
      };
    }
  }
}
