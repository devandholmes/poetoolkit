import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  Search,
  Skull,
  Sparkles,
  X,
} from 'lucide-react';
import {
  buildGuideHubLinks,
  DEFAULT_WIKI_LOOKUP_PLUGIN_CONFIG,
  type CodexCategory,
  type CodexSearchResult,
  type WikiLookupPluginConfig,
} from '@poetoolkit/core';
import { useToolkitStore } from '../store/useToolkitStore.js';
import { cn } from '../lib/utils.js';

const CATEGORIES: Array<CodexCategory | 'All'> = [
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
];

function getCategoryBadgeClass(category: CodexCategory): string {
  switch (category) {
    case 'Quest & Bonus':
      return 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35';
    case 'Boss':
      return 'bg-red-500/15 text-red-300 ring-1 ring-red-500/35';
    case 'Guide & Mechanic':
      return 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/35';
    case 'Unique':
      return 'bg-[#af6025]/25 text-[#f0a56b] ring-1 ring-[#af6025]/45';
    default:
      return 'bg-zinc-800/90 text-zinc-300';
  }
}

export function ItemLookupPanel() {
  const { settings, plugins, wikiSearchDraft, updateWikiSearchDraft, showToast } = useToolkitStore();
  const { query, category, expandedId, wikiHits, activeSummary } = wikiSearchDraft;

  const pluginCfg: WikiLookupPluginConfig = useMemo(() => {
    const snap = plugins.find((p) => p.manifest.id === 'item-lookup');
    return (snap?.config as WikiLookupPluginConfig | undefined) ?? DEFAULT_WIKI_LOOKUP_PLUGIN_CONFIG;
  }, [plugins]);

  const [localResults, setLocalResults] = useState<CodexSearchResult[]>([]);
  const [wikiSearching, setWikiSearching] = useState(false);
  const [loadingSummaryTitle, setLoadingSummaryTitle] = useState<string | null>(null);
  const lastFetchedQueryRef = useRef<string>(wikiHits.length > 0 ? query.trim() : '');

  const request = useRef(0);
  useEffect(() => {
    setLoadingSummaryTitle(null);
    return () => { request.current++; };
  }, [query]);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (document.activeElement === document.body) searchInputRef.current?.focus({ preventScroll: true });
    }, 50);
    return () => clearTimeout(timer);
  }, []);

  // Local offline curated Quests, Bosses, Guides & Items search (instant)
  useEffect(() => {
    let active = true;
    void window.poetoolkit.searchCodex(query, category).then((rows) => {
      if (active) setLocalResults(rows);
    }).catch(() => {
      if (active) {
        setLocalResults([]);
        showToast('Local guides could not be loaded.', 'warn');
      }
    });
    return () => {
      active = false;
    };
  }, [query, category, settings.league, showToast]);

  // Live poe2wiki.net MediaWiki search (debounced 250ms; preserves cached hits across open/close!)
  useEffect(() => {
    if (!pluginCfg.enableLiveWikiSearch) {
      setWikiSearching(false);
      return;
    }
    const clean = query.trim();
    if (clean.length < 2) {
      if (wikiHits.length > 0) updateWikiSearchDraft({ wikiHits: [] });
      lastFetchedQueryRef.current = '';
      setWikiSearching(false);
      return;
    }

    if (clean === lastFetchedQueryRef.current && wikiHits.length > 0) {
      setWikiSearching(false);
      return;
    }

    let cancelled = false;
    setWikiSearching(true);
    const timer = setTimeout(() => {
      void window.poetoolkit.searchWiki(clean).then((hits) => {
        if (!cancelled) {
          lastFetchedQueryRef.current = clean;
          updateWikiSearchDraft({ wikiHits: hits });
          setWikiSearching(false);
        }
      }).catch(() => {
        if (!cancelled) {
          setWikiSearching(false);
          showToast('Wiki search unavailable. Local guides are still available.', 'warn');
        }
      });
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, wikiHits.length, pluginCfg.enableLiveWikiSearch, updateWikiSearchDraft, showToast]);

  const hubLinks = useMemo(
    () => buildGuideHubLinks(query, settings.league),
    [query, settings.league],
  );

  const openExternal = async (url: string) => {
    const res = await window.poetoolkit.openExternalUrl(url);
    if (!res.ok && res.error) showToast(res.error, 'warn');
  };

  const handleQuickRead = async (title: string) => {
    const id = ++request.current;
    setLoadingSummaryTitle(title);
    try {
      const summary = await window.poetoolkit.fetchWikiSummary(title);
      if (id !== request.current) return;
      if (summary) {
        updateWikiSearchDraft({ activeSummary: summary });
      } else {
        showToast(`Could not load summary for "${title}" — opening in browser instead.`, 'warn');
        await openExternal(hubLinks.wikiSearchUrl);
      }
    } catch {
      if (id === request.current) showToast('Wiki preview unavailable. Try again.', 'warn');
    } finally {
      if (id === request.current) setLoadingSummaryTitle(null);
    }
  };

  const toggleExpanded = (id: string) => {
    updateWikiSearchDraft({ expandedId: expandedId === id ? null : id });
  };

  return (
    <div className="tool-workspace flex h-full flex-col gap-2.5 overflow-hidden">
      {/* Universal Wiki, Boss, Quest & Guide Search Header */}
      <div className="rounded-xl border border-zinc-800/90 bg-obsidian-900/95 p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-amber-400/80" />
          <input
            aria-label="Search the wiki"
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={(e) => updateWikiSearchDraft({ query: e.target.value, activeSummary: null, wikiHits: [] })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && query.trim()) {
                const targetUrl =
                  pluginCfg.preferredGuideHub === 'poe2db'
                    ? hubLinks.poe2dbSearchUrl
                    : pluginCfg.preferredGuideHub === 'maxroll'
                      ? hubLinks.maxrollSearchUrl
                      : pluginCfg.preferredGuideHub === 'mobalytics'
                        ? hubLinks.mobalyticsSearchUrl
                        : hubLinks.wikiSearchUrl;
                void openExternal(targetUrl);
              }
            }}
            placeholder="Search any PoE 2 quest, boss, act bonus, ascendancy, mechanic, or item (Enter -> PoE2 Wiki)..."
            className="w-full rounded-xl border border-zinc-700/80 bg-obsidian-950 py-2 pr-8 pl-9 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500/60 focus:outline-none"
          />
          {query && (
            <button
              aria-label="Clear search"
              onClick={() => {
                updateWikiSearchDraft({ query: '', activeSummary: null, wikiHits: [] });
                searchInputRef.current?.focus();
              }}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-zinc-500 hover:text-zinc-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Multi-Database & Guide Hub Launch Strip */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Search in:
            </span>
            <button
              onClick={() => void openExternal(hubLinks.wikiSearchUrl)}
              className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/25"
            >
              <BookOpen className="h-3 w-3" />
              PoE2 Wiki
            </button>
            <button
              onClick={() => void openExternal(hubLinks.poe2dbSearchUrl)}
              className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-obsidian-850 px-2 py-1 text-[10px] font-medium text-zinc-200 hover:border-zinc-500"
            >
              <ExternalLink className="h-2.5 w-2.5" />
              PoE2DB
            </button>
            <button
              onClick={() => void openExternal(hubLinks.maxrollSearchUrl)}
              className="inline-flex items-center gap-1 rounded-md border border-sky-500/35 bg-sky-500/12 px-2 py-1 text-[10px] font-medium text-sky-200 hover:bg-sky-500/22"
            >
              <Compass className="h-3 w-3" />
              Maxroll Guides
            </button>
            <button
              onClick={() => void openExternal(hubLinks.mobalyticsSearchUrl)}
              className="inline-flex items-center gap-1 rounded-md border border-purple-500/35 bg-purple-500/12 px-2 py-1 text-[10px] font-medium text-purple-200 hover:bg-purple-500/22"
            >
              <ExternalLink className="h-2.5 w-2.5" />
              Mobalytics
            </button>
            <button
              onClick={() => void openExternal(hubLinks.craftOfExileUrl)}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-1 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/22"
            >
              <ExternalLink className="h-2.5 w-2.5" />
              Craft of Exile 2
            </button>
          </div>
        </div>

        {/* Category Filter Pills */}
        <div className="mt-2 flex flex-wrap gap-1 border-t border-zinc-800/70 pt-2">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
                aria-pressed={category === cat}
              onClick={() => updateWikiSearchDraft({ category: cat })}
              className={cn(
                'rounded-lg px-2 py-1 text-[10px] font-semibold transition',
                category === cat
                  ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/45'
                  : 'bg-obsidian-950 text-zinc-400 hover:text-zinc-200',
              )}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Inline Official PoE2 Wiki Summary Reader (when user clicks "Quick Read") */}
      {pluginCfg.showInlineQuickRead && activeSummary && (
        <div className="rounded-xl border border-amber-500/40 bg-obsidian-900/95 p-3 shadow-lg">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-400">
                <Globe className="h-3 w-3" />
                Live PoE2 Wiki Extract
              </div>
              <h3 className="mt-0.5 text-sm font-bold text-zinc-100">{activeSummary.title}</h3>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => void openExternal(activeSummary.wikiUrl)}
                className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-2 py-1 text-[10px] font-semibold text-amber-200 ring-1 ring-amber-500/40 hover:bg-amber-500/30"
              >
                <ExternalLink className="h-3 w-3" />
                Full Article
              </button>
              <button
                onClick={() => void openExternal(activeSummary.maxrollSearchUrl)}
                className="rounded-md border border-sky-500/35 bg-sky-500/12 px-2 py-1 text-[10px] text-sky-200"
              >
                Maxroll
              </button>
              <button
                aria-label="Close article summary"
                onClick={() => { request.current++; setLoadingSummaryTitle(null); updateWikiSearchDraft({ activeSummary: null }); }}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <p className="mt-2 max-h-32 overflow-y-auto whitespace-pre-line text-xs leading-relaxed text-zinc-300">
            {activeSummary.extract}
          </p>
        </div>
      )}

      {/* Unified Scrollable Results: Live PoE2 Wiki Hits + Curated Guides/Quests/Bosses/Items */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto rounded-xl border border-zinc-800/90 bg-obsidian-900/88 p-3">
        {/* SECTION 1: Live poe2wiki.net Search Results */}
        {pluginCfg.enableLiveWikiSearch && query.trim().length >= 2 && (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                <Globe className="h-3 w-3" />
                Live PoE2 Wiki Articles (poe2wiki.net)
              </span>
              {wikiSearching && (
                <span className="inline-flex items-center gap-1 text-[10px] text-zinc-400">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Searching wiki...
                </span>
              )}
            </div>

            {wikiHits.length > 0 ? (
              <div className="grid grid-cols-1 gap-1.5 @min-[42rem]/tool:grid-cols-2">
                {wikiHits.map((hit) => (
                  <div
                    key={hit.pageId}
                    className="flex flex-col justify-between rounded-xl border border-zinc-800/90 bg-obsidian-950/80 p-2.5 transition hover:border-amber-500/40"
                  >
                    <div>
                      <div className="text-xs font-bold text-amber-200">{hit.title}</div>
                      {hit.snippet && (
                        <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-zinc-400">
                          {hit.snippet}...
                        </p>
                      )}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-1 border-t border-zinc-800/70 pt-1.5">
                      <button
                        onClick={() => void handleQuickRead(hit.title)}
                        disabled={loadingSummaryTitle === hit.title}
                        className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200 ring-1 ring-amber-500/35 hover:bg-amber-500/25"
                      >
                        {loadingSummaryTitle === hit.title ? (
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        ) : (
                          <BookOpen className="h-2.5 w-2.5" />
                        )}
                        Quick Read
                      </button>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => void openExternal(hit.wikiUrl)}
                          className="rounded border border-zinc-700 bg-obsidian-900 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:border-amber-500/50"
                        >
                          Wiki
                        </button>
                        <button
                          onClick={() => void openExternal(hit.poe2dbSearchUrl)}
                          className="rounded border border-zinc-700 bg-obsidian-900 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-zinc-500"
                        >
                          PoE2DB
                        </button>
                        <button
                          onClick={() => void openExternal(hit.maxrollSearchUrl)}
                          className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-200 hover:bg-sky-500/20"
                        >
                          Guide
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : !wikiSearching ? (
              <div className="rounded-lg border border-zinc-800/70 bg-obsidian-950/50 px-3 py-2 text-[11px] text-zinc-400">
                No direct PoE2 Wiki title matches — click <strong>PoE2 Wiki</strong>, <strong>PoE2DB</strong>, or <strong>Maxroll Guides</strong> above to open full web search.
              </div>
            ) : null}
          </div>
        )}

        {/* SECTION 2: Curated Offline Quick-Guides, Quests, Bosses & Items */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              <Sparkles className="h-3 w-3 text-amber-400" />
              Built-in PoE 2 Quick Guides, Quests, Bosses &amp; Reference ({localResults.length})
            </span>
          </div>

          {localResults.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-6 text-center text-xs text-zinc-400">
              <p>
                No built-in guide card matches “{query}”. Check the <strong>Live PoE2 Wiki Articles</strong> above or open <strong>PoE2DB / Maxroll / Mobalytics</strong>.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 @min-[42rem]/tool:grid-cols-2">
              {localResults.map((entry) => {
                const hasGuide = Boolean(entry.guideSteps && entry.guideSteps.length > 0);
                const isExpanded = expandedId === entry.id || (query.trim().length >= 3 && hasGuide);

                return (
                  <div
                    key={entry.id}
                    className="flex flex-col justify-between rounded-xl border border-zinc-800/90 bg-obsidian-950/75 p-3 transition hover:border-amber-500/35"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase',
                                getCategoryBadgeClass(entry.category),
                              )}
                            >
                              {entry.category === 'Boss' && <Skull className="h-2.5 w-2.5" />}
                              {entry.category}
                            </span>
                            <span className="truncate text-[10px] text-zinc-400">
                              {entry.subtitle}
                            </span>
                          </div>
                          <h3 className="mt-1 text-xs font-bold text-zinc-100">{entry.name}</h3>
                        </div>

                        {entry.price && (
                          <div className="shrink-0 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-right">
                            <div className="text-[11px] font-bold text-amber-300">
                              {entry.price.primaryValue} {entry.price.primaryCurrency}
                            </div>
                          </div>
                        )}
                      </div>

                      {entry.location && (
                        <div className="mt-1.5 flex items-center gap-1 text-[10px] text-sky-300">
                          <MapPin className="h-3 w-3 shrink-0" />
                          <span>{entry.location}</span>
                        </div>
                      )}

                      {entry.reward && (
                        <div className="mt-1 flex items-center gap-1 text-[10px] font-medium text-emerald-300">
                          <Award className="h-3 w-3 shrink-0" />
                          <span>{entry.reward}</span>
                        </div>
                      )}

                      <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-300">
                        {entry.summary}
                      </p>

                      {/* Collapsible Step-by-Step Quest Walkthrough / Boss Mechanics Guide */}
                      {hasGuide && (
                        <div className="mt-2">
                          <button
                            onClick={() => toggleExpanded(entry.id)}
                            className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-300 hover:text-amber-200"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                            {isExpanded ? 'Hide Walkthrough / Tips' : 'Show Walkthrough & Tips'}
                          </button>
                          {isExpanded && (
                            <ol className="mt-1.5 space-y-1 rounded-lg border border-zinc-800/80 bg-obsidian-900/70 p-2 text-[11px] leading-snug text-zinc-200">
                              {entry.guideSteps!.map((step, i) => (
                                <li key={i} className="flex gap-1.5">
                                  <span className="font-mono text-[10px] font-bold text-amber-400">
                                    {i + 1}.
                                  </span>
                                  <span>{step}</span>
                                </li>
                              ))}
                            </ol>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Multi-Database & Action Strip */}
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 border-t border-zinc-800/80 pt-2">
                      {entry.stashRegex ? (
                        <button
                          onClick={async () => {
                            await window.poetoolkit.copyText(entry.stashRegex!);
                            showToast(`Copied stash regex: ${entry.stashRegex}`, 'success');
                          }}
                          className="inline-flex items-center gap-1 rounded border border-zinc-700/80 bg-obsidian-900 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300 hover:border-emerald-500/40"
                        >
                          <Copy className="h-2.5 w-2.5" />
                          {entry.stashRegex}
                        </button>
                      ) : (
                        <button
                          onClick={() => void handleQuickRead(entry.wikiTitle ?? entry.name)}
                          className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/20"
                        >
                          <BookOpen className="h-2.5 w-2.5" />
                          Wiki Intro
                        </button>
                      )}

                      <div className="flex flex-wrap items-center gap-1">
                        {entry.links.tradeSearchUrl && (
                          <button
                            onClick={() => void openExternal(entry.links.tradeSearchUrl!)}
                            className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 ring-1 ring-amber-500/35 hover:bg-amber-500/25"
                          >
                            Trade2
                          </button>
                        )}
                        <button
                          onClick={() => void openExternal(entry.links.poe2WikiUrl)}
                          className="rounded border border-zinc-700 bg-obsidian-900 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:border-amber-500/50"
                        >
                          Wiki
                        </button>
                        <button
                          onClick={() => void openExternal(entry.links.poe2dbUrl)}
                          className="rounded border border-zinc-700 bg-obsidian-900 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-zinc-500"
                        >
                          PoE2DB
                        </button>
                        <button
                          onClick={() => void openExternal(entry.links.maxrollSearchUrl)}
                          className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-200 hover:bg-sky-500/20"
                        >
                          Maxroll
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
