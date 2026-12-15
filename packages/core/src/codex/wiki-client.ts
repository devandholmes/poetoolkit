/**
 * poe2wiki.net (MediaWiki API) client and external guide-hub link builders.
 *
 * @module
 */
import { POETOOLKIT_USER_AGENT } from '../version.js';
import type { FetchLike } from '../market/poe-ninja.js';
import {
  buildCraftOfExile2Url,
  buildMaxrollGuideSearchUrl,
  buildMobalyticsGuideSearchUrl,
  buildPoe2DbSearchUrl,
  buildPoe2WikiSearchUrl,
  buildPoe2WikiUrl,
  buildTrade2BrowserUrl,
} from '../market/urls.js';

/** One poe2wiki.net search result, with companion lookup links. */
export interface WikiSearchHit {
  pageId: number;
  title: string;
  snippet: string;
  wikiUrl: string;
  poe2dbSearchUrl: string;
  maxrollSearchUrl: string;
}

/** Plain-text Quick Read summary of a poe2wiki.net article. */
export interface WikiArticleSummary {
  title: string;
  extract: string;
  wikiUrl: string;
  poe2dbSearchUrl: string;
  maxrollSearchUrl: string;
  mobalyticsSearchUrl: string;
}

/** Search URLs for one query across every external guide database. */
export interface GuideHubLinks {
  wikiSearchUrl: string;
  poe2dbSearchUrl: string;
  maxrollSearchUrl: string;
  mobalyticsSearchUrl: string;
  craftOfExileUrl: string;
  tradeSearchUrl: string;
}

/**
 * Strips tags and decodes common entities from a MediaWiki search snippet.
 *
 * @param rawHtml - Snippet HTML from the MediaWiki API.
 * @returns Single-line plain text.
 */
export function cleanWikiHtmlSnippet(rawHtml: string): string {
  return rawHtml
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Builds the Multi-Database Hub links for a query.
 *
 * @param query - Search text.
 * @param league - League used for the Trade2 link.
 */
export function buildGuideHubLinks(query: string, league: string): GuideHubLinks {
  const clean = query.trim();
  return {
    wikiSearchUrl: buildPoe2WikiSearchUrl(clean),
    poe2dbSearchUrl: clean ? buildPoe2DbSearchUrl(clean) : 'https://poe2db.tw/us/',
    maxrollSearchUrl: buildMaxrollGuideSearchUrl(clean),
    mobalyticsSearchUrl: buildMobalyticsGuideSearchUrl(clean),
    craftOfExileUrl: buildCraftOfExile2Url(),
    tradeSearchUrl: buildTrade2BrowserUrl(league, clean ? { term: clean } : undefined),
  };
}

/**
 * Live MediaWiki API client for official `poe2wiki.net` (quests, bosses, zones,
 * mechanics, NPCs, skill gems, uniques, and lore) with 5-minute in-memory caching.
 */
export class Poe2WikiClient {
  private searchCache = new Map<string, { expiresAt: number; hits: WikiSearchHit[] }>();
  private summaryCache = new Map<string, { expiresAt: number; summary: WikiArticleSummary }>();

  /** @param fetcher - HTTP client used for MediaWiki requests. */
  constructor(private readonly fetcher: FetchLike) {}

  /**
   * Full-text search of poe2wiki.net. Network errors return `[]` instead of throwing.
   *
   * @param query - Search text; fewer than 2 characters returns `[]`.
   * @param limit - Maximum hits.
   */
  async searchArticles(query: string, limit = 8): Promise<WikiSearchHit[]> {
    const clean = query.trim();
    if (clean.length < 2) return [];

    const cacheKey = `${clean.toLowerCase()}:${limit}`;
    const now = Date.now();
    const cached = this.searchCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.hits;
    }

    const url = `https://www.poe2wiki.net/api.php?action=query&list=search&srsearch=${encodeURIComponent(clean)}&srlimit=${limit}&format=json`;
    try {
      const res = await this.fetcher(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': POETOOLKIT_USER_AGENT,
        },
      });
      if (!res.ok) return [];
      const json = (await res.json()) as {
        query?: {
          search?: Array<{ pageid?: number; title?: string; snippet?: string }>;
        };
      };

      const hits: WikiSearchHit[] = (json.query?.search ?? [])
        .filter((row): row is { pageid: number; title: string; snippet?: string } =>
          Boolean(row.title && row.pageid !== undefined),
        )
        .map((row) => ({
          pageId: row.pageid,
          title: row.title,
          snippet: cleanWikiHtmlSnippet(row.snippet ?? ''),
          wikiUrl: buildPoe2WikiUrl(row.title),
          poe2dbSearchUrl: buildPoe2DbSearchUrl(row.title),
          maxrollSearchUrl: buildMaxrollGuideSearchUrl(row.title),
        }));

      this.searchCache.set(cacheKey, { expiresAt: now + 5 * 60_000, hits });
      return hits;
    } catch {
      return [];
    }
  }

  /**
   * Fetches the plain-text intro of an article for Quick Read.
   *
   * @param title - Exact article title.
   * @returns The summary, or `null` when the article does not exist or the request fails.
   */
  async fetchArticleSummary(title: string): Promise<WikiArticleSummary | null> {
    const clean = title.trim();
    if (!clean) return null;

    const cacheKey = clean.toLowerCase();
    const now = Date.now();
    const cached = this.summaryCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.summary;
    }

    const url = `https://www.poe2wiki.net/api.php?action=query&prop=extracts&exintro=1&explaintext=1&redirects=1&titles=${encodeURIComponent(clean)}&format=json`;
    try {
      const res = await this.fetcher(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': POETOOLKIT_USER_AGENT,
        },
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        query?: {
          pages?: Record<string, { title?: string; extract?: string; missing?: string }>;
        };
      };

      const pages = Object.values(json.query?.pages ?? {});
      const page = pages[0];
      if (!page || page.missing !== undefined || !page.title) {
        return null;
      }

      const summary: WikiArticleSummary = {
        title: page.title,
        extract: (page.extract ?? '').trim() || 'Open the full article on PoE2 Wiki for complete details.',
        wikiUrl: buildPoe2WikiUrl(page.title),
        poe2dbSearchUrl: buildPoe2DbSearchUrl(page.title),
        maxrollSearchUrl: buildMaxrollGuideSearchUrl(page.title),
        mobalyticsSearchUrl: buildMobalyticsGuideSearchUrl(page.title),
      };

      this.summaryCache.set(cacheKey, { expiresAt: now + 10 * 60_000, summary });
      return summary;
    } catch {
      return null;
    }
  }
}
