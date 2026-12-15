/**
 * URL builders for external PoE 2 resources (Trade2, PoE2DB, poe2wiki.net, poe.ninja, guides).
 *
 * All builders are pure and encode their inputs; open the results with
 * `window.poetoolkit.openExternalUrl`.
 *
 * @module
 */
import type { ParsedItem } from '../types/item.js';

/** One-click lookup URLs for a parsed item, built by {@link buildLinksForItem}. */
export interface ExternalItemLinks {
  /** Official Trade2 search, pre-filled with the item's query when available. */
  tradeSearchUrl: string;
  /** PoE2DB page for the item. */
  poe2dbUrl: string;
  /** poe2wiki.net article for the item. */
  poe2WikiUrl: string;
  /** poe.ninja economy page filtered to the item. */
  poeNinjaUrl: string;
}

function toPoe2DbSlug(term: string): string {
  return term
    .trim()
    .replace(/['’]/g, '')
    .replace(/\s+/g, '_');
}

function toWikiSlug(term: string): string {
  return encodeURIComponent(term.trim().replace(/\s+/g, '_'));
}

function toPoeNinjaLeagueSlug(league: string): string {
  return encodeURIComponent(league.trim().toLowerCase().replace(/\s+/g, '-'));
}

/**
 * Builds a direct Path of Exile 2 official Trade website URL with an optional
 * pre-filled JSON query payload (opens straight to live results in the user's browser).
 */
export function buildTrade2BrowserUrl(
  league: string,
  options?: { queryId?: string; queryPayload?: Record<string, unknown>; term?: string },
): string {
  const encodedLeague = encodeURIComponent(league || 'Standard');
  if (options?.queryId) {
    return `https://www.pathofexile.com/trade2/search/poe2/${encodedLeague}/${encodeURIComponent(options.queryId)}`;
  }

  const payload =
    options?.queryPayload ??
    (options?.term
      ? {
          query: {
            status: { option: 'available' },
            term: options.term,
          },
          sort: { price: 'asc' },
        }
      : undefined);

  if (payload) {
    const q = encodeURIComponent(JSON.stringify(payload));
    return `https://www.pathofexile.com/trade2/search/poe2/${encodedLeague}?q=${q}`;
  }

  return `https://www.pathofexile.com/trade2/search/poe2/${encodedLeague}`;
}

/** PoE2DB page URL for an item or mechanic name (PoE2DB home for an empty term). */
export function buildPoe2DbUrl(term: string): string {
  if (!term.trim()) return 'https://poe2db.tw/us/';
  return `https://poe2db.tw/us/${encodeURIComponent(toPoe2DbSlug(term))}`;
}

/** PoE2DB search URL. */
export function buildPoe2DbSearchUrl(term: string): string {
  return `https://poe2db.tw/us/search?q=${encodeURIComponent(term.trim())}`;
}

/** poe2wiki.net article URL for a page title (wiki home for an empty term). */
export function buildPoe2WikiUrl(term: string): string {
  if (!term.trim()) return 'https://www.poe2wiki.net/wiki/Path_of_Exile_2_Wiki';
  return `https://www.poe2wiki.net/wiki/${toWikiSlug(term)}`;
}

/** poe2wiki.net full-text search URL. */
export function buildPoe2WikiSearchUrl(term: string): string {
  if (!term.trim()) return 'https://www.poe2wiki.net/wiki/Path_of_Exile_2_Wiki';
  return `https://www.poe2wiki.net/w/index.php?search=${encodeURIComponent(term.trim())}`;
}

/** Web search scoped to Maxroll's PoE 2 guides (Maxroll PoE 2 home for an empty term). */
export function buildMaxrollGuideSearchUrl(term: string): string {
  if (!term.trim()) return 'https://maxroll.gg/poe2';
  return `https://www.google.com/search?q=${encodeURIComponent(`site:maxroll.gg/poe2 ${term.trim()}`)}`;
}

/** Web search scoped to Mobalytics' PoE 2 guides (guides home for an empty term). */
export function buildMobalyticsGuideSearchUrl(term: string): string {
  if (!term.trim()) return 'https://mobalytics.gg/poe-2/guides';
  return `https://www.google.com/search?q=${encodeURIComponent(`site:mobalytics.gg/poe-2 ${term.trim()}`)}`;
}

/** Craft of Exile 2 simulator URL. */
export function buildCraftOfExile2Url(): string {
  return 'https://www.craftofexile.com/?game=poe2';
}

/**
 * poe.ninja PoE 2 economy URL for a league, optionally filtered by item name.
 *
 * @param league - League name (slugified; blank means `standard`).
 * @param term - Optional item name filter.
 */
export function buildPoeNinjaUrl(league: string, term?: string): string {
  const slug = toPoeNinjaLeagueSlug(league || 'standard');
  if (term?.trim()) {
    return `https://poe.ninja/poe2/economy/${slug}/currency?name=${encodeURIComponent(term.trim())}`;
  }
  return `https://poe.ninja/poe2/economy/${slug}/currency`;
}

/**
 * Generates all 1-click browser lookup URLs for a parsed PoE 2 item.
 */
export function buildLinksForItem(
  item: ParsedItem,
  league: string,
  tradeQueryPayload?: Record<string, unknown>,
  liveQueryId?: string,
): ExternalItemLinks {
  const lookupTerm =
    item.rarity === 'Unique' || item.rarity === 'Currency' || item.rarity === 'Gem'
      ? item.name || item.baseType
      : item.baseType || item.name;

  return {
    tradeSearchUrl: buildTrade2BrowserUrl(league, {
      queryId: liveQueryId,
      queryPayload: tradeQueryPayload,
      term: tradeQueryPayload ? undefined : lookupTerm,
    }),
    poe2dbUrl: buildPoe2DbUrl(lookupTerm),
    poe2WikiUrl: buildPoe2WikiUrl(lookupTerm),
    poeNinjaUrl: buildPoeNinjaUrl(league, lookupTerm),
  };
}
