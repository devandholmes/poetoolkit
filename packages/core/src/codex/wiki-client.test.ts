import { describe, expect, it } from 'vitest';
import {
  buildGuideHubLinks,
  cleanWikiHtmlSnippet,
  Poe2WikiClient,
} from './wiki-client.js';

function emptyHeaders() {
  return { get: () => null };
}

describe('Poe2WikiClient & Guide Hub Helpers', () => {
  it('strips MediaWiki HTML highlight spans and decodes HTML entities cleanly', () => {
    expect(
      cleanWikiHtmlSnippet(
        '<span class="searchmatch">Count Geonor</span> &amp; &quot;The Putrid Wolf&quot; &#039;Act 1&#039; &lt;Boss&gt;&nbsp;&nbsp;guide &apos;ok&apos;',
      ),
    ).toBe(`Count Geonor & "The Putrid Wolf" 'Act 1' <Boss> guide 'ok'`);
  });

  it('builds Guide Hub links for both populated and empty queries', () => {
    const withQuery = buildGuideHubLinks('King in the Mists', 'Conquerors of Wraeclast');
    expect(withQuery.wikiSearchUrl).toContain('poe2wiki.net/w/index.php?search=King%20in%20the%20Mists');
    expect(withQuery.poe2dbSearchUrl).toBe('https://poe2db.tw/us/search?q=King%20in%20the%20Mists');
    expect(withQuery.maxrollSearchUrl).toContain('maxroll.gg');
    expect(withQuery.mobalyticsSearchUrl).toContain('mobalytics.gg');
    expect(withQuery.craftOfExileUrl).toBe('https://www.craftofexile.com/?game=poe2');
    expect(withQuery.tradeSearchUrl).toContain('Conquerors%20of%20Wraeclast');

    const empty = buildGuideHubLinks('   ', 'Standard');
    expect(empty.wikiSearchUrl).toBe('https://www.poe2wiki.net/wiki/Path_of_Exile_2_Wiki');
    expect(empty.poe2dbSearchUrl).toBe('https://poe2db.tw/us/');
    expect(empty.maxrollSearchUrl).toBe('https://maxroll.gg/poe2');
    expect(empty.mobalyticsSearchUrl).toBe('https://mobalytics.gg/poe-2/guides');
    expect(empty.tradeSearchUrl).toBe('https://www.pathofexile.com/trade2/search/poe2/Standard');
  });

  it('searches live poe2wiki.net articles, caches results, and handles short/error responses', async () => {
    let calls = 0;
    const client = new Poe2WikiClient(async (url) => {
      calls += 1;
      if (url.includes('list=search')) {
        return {
          ok: true,
          status: 200,
          headers: emptyHeaders(),
          json: async () => ({
            query: {
              search: [
                {
                  pageid: 101,
                  title: 'Count Geonor',
                  snippet: '<span class="searchmatch">Count Geonor</span> is the final boss of Act 1.',
                },
                { pageid: 102, title: 'Ogham Manor' }, // missing snippet
                { pageid: undefined, title: 'Invalid Row' }, // filtered out
              ],
            },
          }),
          text: async () => '',
        };
      }
      return { ok: false, status: 404, headers: emptyHeaders(), json: async () => ({}), text: async () => '' };
    });

    // Queries shorter than 2 chars return immediately without fetching
    expect(await client.searchArticles('a')).toEqual([]);
    expect(calls).toBe(0);

    const hits = await client.searchArticles('Count Geonor', 5);
    expect(hits).toHaveLength(2);
    expect(hits[0]).toMatchObject({
      pageId: 101,
      title: 'Count Geonor',
      snippet: 'Count Geonor is the final boss of Act 1.',
      wikiUrl: 'https://www.poe2wiki.net/wiki/Count_Geonor',
    });
    expect(hits[1].snippet).toBe('');
    expect(calls).toBe(1);

    // Second identical search serves from 5-minute cache
    const cachedHits = await client.searchArticles('count geonor', 5);
    expect(cachedHits).toEqual(hits);
    expect(calls).toBe(1);

    // Empty/missing query payload, HTTP non-ok, and network throws return []
    const emptyPayloadClient = new Poe2WikiClient(async () => ({
      ok: true,
      status: 200,
      headers: emptyHeaders(),
      json: async () => ({}),
      text: async () => '',
    }));
    expect(await emptyPayloadClient.searchArticles('Zarokh')).toEqual([]);

    const failClient = new Poe2WikiClient(async () => ({
      ok: false,
      status: 503,
      headers: emptyHeaders(),
      json: async () => ({}),
      text: async () => '',
    }));
    expect(await failClient.searchArticles('Jamanra')).toEqual([]);

    const throwClient = new Poe2WikiClient(async () => {
      throw new Error('network offline');
    });
    expect(await throwClient.searchArticles('Doryani')).toEqual([]);
  });

  it('fetches inline Wiki article summaries, caches them, and handles missing/empty/error pages', async () => {
    let summaryCalls = 0;
    const client = new Poe2WikiClient(async (url) => {
      summaryCalls += 1;
      if (url.includes('Count%20Geonor')) {
        return {
          ok: true,
          status: 200,
          headers: emptyHeaders(),
          json: async () => ({
            query: {
              pages: {
                '101': {
                  title: 'Count Geonor',
                  extract: 'Count Geonor is the Act 1 boss fought in Ogham Manor.',
                },
              },
            },
          }),
          text: async () => '',
        };
      }
      if (url.includes('EmptyExtract')) {
        return {
          ok: true,
          status: 200,
          headers: emptyHeaders(),
          json: async () => ({
            query: {
              pages: {
                '102': { title: 'EmptyExtract', extract: '   ' },
              },
            },
          }),
          text: async () => '',
        };
      }
      if (url.includes('MissingPage')) {
        return {
          ok: true,
          status: 200,
          headers: emptyHeaders(),
          json: async () => ({
            query: {
              pages: {
                '-1': { title: 'MissingPage', missing: '' },
              },
            },
          }),
          text: async () => '',
        };
      }
      return {
        ok: true,
        status: 200,
        headers: emptyHeaders(),
        json: async () => ({}),
        text: async () => '',
      };
    });

    expect(await client.fetchArticleSummary('   ')).toBeNull();
    expect(summaryCalls).toBe(0);

    const summary = await client.fetchArticleSummary('Count Geonor');
    expect(summary).toMatchObject({
      title: 'Count Geonor',
      extract: 'Count Geonor is the Act 1 boss fought in Ogham Manor.',
      wikiUrl: 'https://www.poe2wiki.net/wiki/Count_Geonor',
    });
    expect(summaryCalls).toBe(1);

    // Cache hit
    expect(await client.fetchArticleSummary('count geonor')).toEqual(summary);
    expect(summaryCalls).toBe(1);

    // Fallback text when extract is blank
    const fallback = await client.fetchArticleSummary('EmptyExtract');
    expect(fallback?.extract).toContain('Open the full article on PoE2 Wiki');

    // Missing page & empty pages map return null
    expect(await client.fetchArticleSummary('MissingPage')).toBeNull();
    expect(await client.fetchArticleSummary('NoPagesField')).toBeNull();

    // Non-ok & thrown network errors return null
    const httpErrClient = new Poe2WikiClient(async () => ({
      ok: false,
      status: 500,
      headers: emptyHeaders(),
      json: async () => ({}),
      text: async () => '',
    }));
    expect(await httpErrClient.fetchArticleSummary('Count Geonor')).toBeNull();

    const throwErrClient = new Poe2WikiClient(async () => {
      throw new Error('timeout');
    });
    expect(await throwErrClient.fetchArticleSummary('Count Geonor')).toBeNull();
  });
});
