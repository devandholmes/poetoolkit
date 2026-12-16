/**
 * IPC: offline codex search and cached poe2wiki.net search and summaries (`codex:search`,
 * `wiki:*`).
 *
 * @module
 */
import {
  searchCodex,
  type CodexCategory,
  type WikiArticleSummary,
  type WikiSearchHit,
} from '@poetoolkit/core';
import { WIKI_SEARCH_TTL_MS, WIKI_SUMMARY_TTL_MS } from '../constants.js';
import type { MainContext } from '../context.js';
import { createHandleIpc } from './handle-ipc.js';

/**
 * Registers `codex:search`, `wiki:search`, and `wiki:summary`. Wiki results are cached in
 * SQLite (2 hours for searches, 6 hours for summaries).
 *
 * @param ctx - Host context.
 */
export function registerCodexHandlers(ctx: MainContext): void {
  const handleIpc = createHandleIpc(ctx);
  const { settings, localDb } = ctx;
  const { economy, wiki } = ctx.services;

  handleIpc(
    'codex:search',
    async (_ev, query: string, category?: CodexCategory | 'All') => {
      return searchCodex(query, {
        league: settings.get().league,
        category,
        priceLookup: (name) => economy.lookupByName(name),
      });
    },
    (query, category) => ({ query, category }),
  );

  handleIpc(
    'wiki:search',
    async (_ev, query: string) => {
      const clean = query.trim();
      if (clean.length < 2) return [];
      const cacheKey = `wiki:search:${clean.toLowerCase()}`;
      const cached = localDb.getCachedApi<WikiSearchHit[]>(cacheKey);
      if (cached) return cached;
      const hits = await wiki.searchArticles(clean, 8);
      if (hits.length > 0) {
        localDb.setCachedApi(cacheKey, 'wiki', hits, WIKI_SEARCH_TTL_MS);
      }
      return hits;
    },
    (query) => ({ query }),
  );

  handleIpc(
    'wiki:summary',
    async (_ev, title: string) => {
      const clean = title.trim();
      if (!clean) return null;
      const cacheKey = `wiki:summary:${clean.toLowerCase()}`;
      const cached = localDb.getCachedApi<WikiArticleSummary>(cacheKey);
      if (cached) return cached;
      const summary = await wiki.fetchArticleSummary(clean);
      if (summary) {
        localDb.setCachedApi(cacheKey, 'wiki', summary, WIKI_SUMMARY_TTL_MS);
      }
      return summary;
    },
    (title) => ({ title }),
  );
}
