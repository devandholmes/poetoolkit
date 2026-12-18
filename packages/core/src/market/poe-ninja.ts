/**
 * poe.ninja PoE 2 economy client and the injectable `fetch` contract used by every network
 * service in `@poetoolkit/core`.
 *
 * @module
 */
import { POETOOLKIT_USER_AGENT } from '../version.js';
import type { ParsedItem } from '../types/item.js';

/** Minimal `fetch` `Response` surface, so services can run on Electron `net.fetch`, Node, or a test stub. */
export interface FetchResponseLike {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  /** Parses the body as JSON. */
  json(): Promise<unknown>;
  /** Reads the body as text. */
  text(): Promise<string>;
  /** Optional binary body reader used for verified archive downloads (for example PoB runtime updates). */
  arrayBuffer?(): Promise<ArrayBuffer>;
  /** Optional streaming body, used to write large downloads to disk without buffering them. */
  body?: ReadableStream<Uint8Array> | null;
  /** Final URL after redirects, when the client reports it. */
  url?: string;
}

/** Minimal `fetch` signature injected into every network service in `@poetoolkit/core`. */
export type FetchLike = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    /** Aborts the request (timeouts, cancellation). */
    signal?: AbortSignal;
  },
) => Promise<FetchResponseLike>;

/** Price of one currency item, unique, or other tradable, as reported by poe.ninja. */
export interface EconomyPriceEntry {
  id: string;
  name: string;
  category: string;
  primaryValue: number;
  primaryCurrency: 'exalted' | 'divine' | 'chaos';
  divineValue?: number;
  exaltedValue?: number;
  chaosValue?: number;
  sparkline?: number[];
  changePercent24h?: number;
  iconUrl?: string;
  volume?: number;
  source: 'poe.ninja' | 'fallback';
}

/** Summary of the loaded economy data for one league. */
export interface EconomySnapshot {
  league: string;
  updatedAtMs: number;
  divineToExalted?: number;
  divineToChaos?: number;
  entriesCount: number;
  source: 'poe.ninja' | 'fallback';
  error?: string;
}

const POE2_EXCHANGE_CATEGORIES = [
  'Currency',
  'Runes',
  'SoulCores',
  'Essences',
  'Ritual',
  'Breach',
  'Delirium',
  'Fragments',
  'UncutGems',
];

const POE2_STASH_CATEGORIES = [
  'UniqueWeapons',
  'UniqueArmours',
  'UniqueAccessories',
  'UniqueFlasks',
  'UniqueCharms',
  'UniqueJewels',
  'UniqueTablets',
];

function normalizeKey(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Curated fallback reference prices used only when offline or before the first
 * live poe.ninja refresh completes (clearly marked `source: 'fallback'`).
 */
const FALLBACK_ENTRIES: EconomyPriceEntry[] = [
  { id: 'divine', name: 'Divine Orb', category: 'Currency', primaryValue: 1, primaryCurrency: 'divine', divineValue: 1, exaltedValue: 120, chaosValue: 60, source: 'fallback' },
  { id: 'exalted', name: 'Exalted Orb', category: 'Currency', primaryValue: 1, primaryCurrency: 'exalted', exaltedValue: 1, divineValue: 0.0083, chaosValue: 0.5, source: 'fallback' },
  { id: 'chaos', name: 'Chaos Orb', category: 'Currency', primaryValue: 2, primaryCurrency: 'exalted', exaltedValue: 2, chaosValue: 1, source: 'fallback' },
  { id: 'annul', name: 'Orb of Annulment', category: 'Currency', primaryValue: 8, primaryCurrency: 'exalted', exaltedValue: 8, source: 'fallback' },
  { id: 'chance', name: 'Orb of Chance', category: 'Currency', primaryValue: 5, primaryCurrency: 'exalted', exaltedValue: 5, source: 'fallback' },
  { id: 'vaal', name: 'Vaal Orb', category: 'Currency', primaryValue: 1.2, primaryCurrency: 'exalted', exaltedValue: 1.2, source: 'fallback' },
  { id: 'alch', name: 'Orb of Alchemy', category: 'Currency', primaryValue: 0.4, primaryCurrency: 'exalted', exaltedValue: 0.4, source: 'fallback' },
  { id: 'regal', name: 'Regal Orb', category: 'Currency', primaryValue: 0.25, primaryCurrency: 'exalted', exaltedValue: 0.25, source: 'fallback' },
  { id: 'mirror', name: 'Mirror of Kalandra', category: 'Currency', primaryValue: 950, primaryCurrency: 'divine', divineValue: 950, source: 'fallback' },
  { id: 'perfect-jeweller', name: "Perfect Jeweller's Orb", category: 'Currency', primaryValue: 2.5, primaryCurrency: 'divine', divineValue: 2.5, exaltedValue: 300, source: 'fallback' },
  { id: 'greater-jeweller', name: "Greater Jeweller's Orb", category: 'Currency', primaryValue: 18, primaryCurrency: 'exalted', exaltedValue: 18, source: 'fallback' },
  { id: 'ingenuity', name: 'Ingenuity', category: 'UniqueAccessories', primaryValue: 18, primaryCurrency: 'divine', divineValue: 18, source: 'fallback' },
  { id: 'astramentis', name: 'Astramentis', category: 'UniqueAccessories', primaryValue: 140, primaryCurrency: 'divine', divineValue: 140, source: 'fallback' },
  { id: 'headhunter', name: 'Headhunter', category: 'UniqueAccessories', primaryValue: 55, primaryCurrency: 'divine', divineValue: 55, source: 'fallback' },
  { id: 'dream-fragments', name: 'Dream Fragments', category: 'UniqueAccessories', primaryValue: 28, primaryCurrency: 'divine', divineValue: 28, source: 'fallback' },
];

interface NinjaExchangeResponse {
  core?: {
    primary?: string;
    rates?: Record<string, number>;
  };
  lines?: Array<{
    id?: string;
    primaryValue?: number;
    volumePrimaryValue?: number;
    sparkline?: { data?: number[]; totalChange?: number };
  }>;
  items?: Array<{
    id?: string;
    name?: string;
    image?: string;
    category?: string;
  }>;
}

interface NinjaStashItemResponse {
  lines?: Array<{
    id?: string | number;
    name?: string;
    baseType?: string;
    icon?: string;
    divineValue?: number;
    exaltedValue?: number;
    chaosValue?: number;
    sparkline?: { data?: number[]; totalChange?: number };
    listingCount?: number;
  }>;
}

/**
 * Loads and indexes poe.ninja PoE 2 prices (currency exchange and unique/stash categories).
 *
 * Starts with bundled reference prices so lookups never fail offline; {@link PoeNinjaEconomyService.refresh}
 * replaces them with live data when poe.ninja is reachable. The Main process caches the result in
 * SQLite for 15 minutes ({@link PoeNinjaEconomyService.exportCache} / {@link PoeNinjaEconomyService.hydrateCache}).
 */
export class PoeNinjaEconomyService {
  private entriesByKey = new Map<string, EconomyPriceEntry>();
  private snapshot: EconomySnapshot = {
    league: 'Standard',
    updatedAtMs: 0,
    entriesCount: 0,
    source: 'fallback',
  };

  /** @param fetcher - HTTP client used for poe.ninja requests. */
  constructor(private readonly fetcher: FetchLike) {
    this.seedFallback();
  }

  private seedFallback(): void {
    this.entriesByKey.clear();
    for (const entry of FALLBACK_ENTRIES) {
      this.entriesByKey.set(normalizeKey(entry.name), entry);
    }
    this.snapshot = {
      league: this.snapshot.league,
      updatedAtMs: Date.now(),
      divineToExalted: 120,
      divineToChaos: 60,
      entriesCount: this.entriesByKey.size,
      source: 'fallback',
    };
  }

  /**
   * Downloads every exchange and stash category for a league and swaps in the new prices.
   *
   * If nothing could be fetched, the previous prices stay in place and the snapshot reports
   * `source: 'fallback'` with an `error`.
   *
   * @param league - Trade league name (blank means `Standard`).
   * @returns The new snapshot.
   */
  async refresh(league: string): Promise<EconomySnapshot> {
    const cleanLeague = league.trim() || 'Standard';
    const nextMap = new Map<string, EconomyPriceEntry>();
    let fetchedAny = false;
    let divineToExalted: number | undefined;
    let divineToChaos: number | undefined;
    let lastError: string | undefined;

    // 1. Fetch PoE 2 Exchange Overview categories
    for (const category of POE2_EXCHANGE_CATEGORIES) {
      const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(cleanLeague)}&type=${encodeURIComponent(category)}`;
      try {
        const res = await this.fetcher(url, {
          headers: {
            Accept: 'application/json',
            'User-Agent': POETOOLKIT_USER_AGENT,
          },
        });
        if (!res.ok) {
          lastError = `poe.ninja ${category} HTTP ${res.status}`;
          continue;
        }
        const data = (await res.json()) as NinjaExchangeResponse;
        const primaryCurrency =
          data.core?.primary === 'divine'
            ? 'divine'
            : data.core?.primary === 'chaos'
              ? 'chaos'
              : 'exalted';

        if (data.core?.rates?.divine && primaryCurrency === 'exalted') {
          divineToExalted = Number((1 / data.core.rates.divine).toFixed(1));
        }

        const itemMeta = new Map<string, { name: string; image?: string }>();
        for (const item of data.items ?? []) {
          if (item.id && item.name) {
            itemMeta.set(item.id, { name: item.name, image: item.image });
          }
        }

        for (const line of data.lines ?? []) {
          if (!line.id || typeof line.primaryValue !== 'number') continue;
          const meta = itemMeta.get(line.id);
          const name = meta?.name ?? line.id;
          const entry: EconomyPriceEntry = {
            id: line.id,
            name,
            category,
            primaryValue: Number(line.primaryValue.toFixed(2)),
            primaryCurrency,
            exaltedValue: primaryCurrency === 'exalted' ? Number(line.primaryValue.toFixed(2)) : undefined,
            divineValue:
              primaryCurrency === 'divine'
                ? Number(line.primaryValue.toFixed(2))
                : divineToExalted && divineToExalted > 0
                  ? Number((line.primaryValue / divineToExalted).toFixed(3))
                  : undefined,
            chaosValue: primaryCurrency === 'chaos' ? Number(line.primaryValue.toFixed(2)) : undefined,
            sparkline: line.sparkline?.data,
            changePercent24h: line.sparkline?.totalChange,
            iconUrl: meta?.image,
            volume: line.volumePrimaryValue,
            source: 'poe.ninja',
          };
          nextMap.set(normalizeKey(name), entry);
          fetchedAny = true;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    // 2. Fetch PoE 2 Stash Unique Item Overviews
    for (const category of POE2_STASH_CATEGORIES) {
      const url = `https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=${encodeURIComponent(cleanLeague)}&type=${encodeURIComponent(category)}`;
      try {
        const res = await this.fetcher(url, {
          headers: {
            Accept: 'application/json',
            'User-Agent': POETOOLKIT_USER_AGENT,
          },
        });
        if (!res.ok) continue;
        const data = (await res.json()) as NinjaStashItemResponse;
        for (const line of data.lines ?? []) {
          if (!line.name) continue;
          const divineVal = line.divineValue;
          const exaltedVal = line.exaltedValue;
          const chaosVal = line.chaosValue;
          const primaryCurrency: 'divine' | 'exalted' | 'chaos' =
            divineVal !== undefined && divineVal >= 1
              ? 'divine'
              : exaltedVal !== undefined
                ? 'exalted'
                : 'chaos';
          const primaryValue =
            primaryCurrency === 'divine'
              ? divineVal ?? 0
              : primaryCurrency === 'exalted'
                ? exaltedVal ?? 0
                : chaosVal ?? 0;

          nextMap.set(normalizeKey(line.name), {
            id: String(line.id ?? line.name),
            name: line.name,
            category,
            primaryValue: Number(primaryValue.toFixed(2)),
            primaryCurrency,
            divineValue: divineVal !== undefined ? Number(divineVal.toFixed(2)) : undefined,
            exaltedValue: exaltedVal !== undefined ? Number(exaltedVal.toFixed(2)) : undefined,
            chaosValue: chaosVal !== undefined ? Number(chaosVal.toFixed(2)) : undefined,
            sparkline: line.sparkline?.data,
            changePercent24h: line.sparkline?.totalChange,
            iconUrl: line.icon,
            volume: line.listingCount,
            source: 'poe.ninja',
          });
          fetchedAny = true;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    if (fetchedAny && nextMap.size > 0) {
      this.entriesByKey = nextMap;
      const divineEntry = this.entriesByKey.get('divine orb');
      if (!divineToExalted && divineEntry?.exaltedValue) {
        divineToExalted = divineEntry.exaltedValue;
      }
      if (divineEntry?.chaosValue) {
        divineToChaos = divineEntry.chaosValue;
      }

      this.snapshot = {
        league: cleanLeague,
        updatedAtMs: Date.now(),
        divineToExalted,
        divineToChaos,
        entriesCount: this.entriesByKey.size,
        source: 'poe.ninja',
      };
    } else {
      this.snapshot = {
        ...this.snapshot,
        league: cleanLeague,
        error: lastError ?? 'Unable to reach poe.ninja; using local reference values.',
      };
    }

    return this.snapshot;
  }

  /** Returns the summary of the currently loaded prices. */
  getSnapshot(): EconomySnapshot {
    return this.snapshot;
  }

  /**
   * Serializes the live economy snapshot + price entries for local SQLite caching.
   */
  exportCache(): { snapshot: EconomySnapshot; entries: EconomyPriceEntry[] } {
    return {
      snapshot: this.snapshot,
      entries: Array.from(this.entriesByKey.values()),
    };
  }

  /**
   * Hydrates economy prices directly from local SQLite cache (zero network requests).
   */
  hydrateCache(cached: { snapshot: EconomySnapshot; entries: EconomyPriceEntry[] }): boolean {
    if (!cached?.snapshot || !Array.isArray(cached.entries) || cached.entries.length === 0) {
      return false;
    }
    this.entriesByKey.clear();
    for (const entry of cached.entries) {
      if (entry?.name) {
        this.entriesByKey.set(normalizeKey(entry.name), entry);
      }
    }
    this.snapshot = {
      ...cached.snapshot,
      entriesCount: this.entriesByKey.size,
    };
    return this.entriesByKey.size > 0;
  }

  /**
   * Finds a price by item name (case- and punctuation-insensitive).
   *
   * @param name - Item name, for example `Divine Orb`.
   */
  lookupByName(name: string): EconomyPriceEntry | undefined {
    const key = normalizeKey(name);
    if (!key) return undefined;
    return this.entriesByKey.get(key);
  }

  /**
   * Finds the instant price of a parsed item by name, then base type. Rare and Magic items have
   * no instant price (their value depends on affixes) and return `undefined`.
   *
   * @param item - Parsed item.
   */
  lookupItem(item: ParsedItem): EconomyPriceEntry | undefined {
    if (item.rarity === 'Rare' || item.rarity === 'Magic') {
      return undefined;
    }
    return this.lookupByName(item.name) ?? this.lookupByName(item.baseType);
  }

  /**
   * Searches loaded prices by name or category, prefix matches first, then by divine value.
   *
   * @param query - Search text; empty returns the first `limit` entries.
   * @param limit - Maximum results.
   */
  searchEntries(query: string, limit = 25): EconomyPriceEntry[] {
    const q = normalizeKey(query);
    const all = Array.from(this.entriesByKey.values());
    if (!q) {
      return all.slice(0, limit);
    }

    return all
      .filter((entry) => normalizeKey(entry.name).includes(q) || entry.category.toLowerCase().includes(q))
      .sort((a, b) => {
        const aStarts = normalizeKey(a.name).startsWith(q) ? 0 : 1;
        const bStarts = normalizeKey(b.name).startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return (b.divineValue ?? 0) - (a.divineValue ?? 0);
      })
      .slice(0, limit);
  }
}
