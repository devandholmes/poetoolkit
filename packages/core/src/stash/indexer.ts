/**
 * Public stash indexing and local search: sync public tabs through Trade2, evaluate a search
 * expression against the cached items, and map matching tabs to rows of the in-game tab list
 * (the Stash Rail).
 *
 * @module
 */
import { POETOOLKIT_USER_AGENT } from '../version.js';
import { GggDynamicRateLimiter, type RateLimitSnapshot } from '../market/rate-limiter.js';
import type { FetchLike } from '../market/poe-ninja.js';
import { stripPoeMarkup } from '../market/trade2-client.js';
import { testPoE2RegexMatch } from '../regex/compiler.js';

/** Where a stash snapshot came from. */
export type StashIndexSource = 'trade2-public' | 'oauth-private' | 'local-snapshot' | 'none';

/** One stash item, indexed for instant local regex matching. */
export interface IndexedStashItem {
  id: string;
  tabName: string;
  x?: number;
  y?: number;
  name: string;
  baseType: string;
  rarity: string;
  itemLevel?: number;
  corrupted?: boolean;
  /** Tooltip-equivalent plain text used for instant local PoE 2 regex matching */
  searchableText: string;
  priceText?: string;
}

/**
 * An indexed snapshot of a player's public stash tabs for one league, cached in SQLite and
 * searched locally with no network requests.
 */
export interface StashSyncSnapshot {
  source: StashIndexSource;
  accountName: string;
  league: string;
  syncedAtMs: number;
  tabs: string[];
  items: IndexedStashItem[];
  totalReportedByApi: number;
  truncated?: boolean;
  requiresBrowserAuth?: boolean;
  error?: string;
}

/** Inputs of {@link IStashIndexProvider.syncStash}. */
export interface StashSyncRequest {
  accountName: string;
  league: string;
  /** Cap fetched listings to remain gentle on GGG Trade2 rate limits (default 80) */
  maxItems?: number;
}

/**
 * Provider contract for PoE 2 stash indexing.
 *
 * v1.0 ships `Trade2PublicStashProvider` (reads user's Public priced/unpriced tabs
 * via GGG's official Trade2 API). Once GGG enables `GET /stash/poe2/<league>` on OAuth,
 * an `OAuthPoE2StashProvider` can implement this exact interface with zero UI changes.
 */
export interface IStashIndexProvider {
  readonly providerId: 'trade2-public' | 'oauth-private';
  /**
   * Fetches and indexes the account's stash items.
   *
   * @param req - Account, league, and item cap.
   * @returns The snapshot; failures are reported in `error` (and `requiresBrowserAuth`) rather than thrown.
   */
  syncStash(req: StashSyncRequest): Promise<StashSyncSnapshot>;
}

/**
 * Where PoE 2's pinned stash-tab list sits on screen, as fractions of the game viewport. The
 * Stash Rail draws its match arrows from this.
 */
export interface StashRailCalibration {
  /** Normalized left edge of the pinned right-side stash dropdown (0..1) */
  xPct: number;
  /** Normalized top edge of row 0 inside the pinned stash dropdown (0..1) */
  yPct: number;
  /** Normalized width of the stash dropdown list (0..1) */
  widthPct: number;
  /** Normalized height of one stash tab row (0..1) */
  rowHeightPct: number;
  /** Number of tab rows visible in the pinned dropdown before scrolling */
  maxVisibleRows: number;
  /** Which side of the stash tab row to draw the glowing arrow badge on */
  arrowSide: 'right' | 'left';
}

/** Calibration that fits the default PoE 2 UI at 16:9; users fine-tune it in the calibrator. */
export const DEFAULT_STASH_RAIL_CALIBRATION: StashRailCalibration = {
  xPct: 0.354,
  yPct: 0.0855,
  widthPct: 0.072,
  rowHeightPct: 0.0219,
  maxVisibleRows: 28,
  arrowSide: 'right',
};

/** Matches of a search expression within one stash tab. */
export interface StashTabMatch {
  tabName: string;
  /** Index inside user's ordered stash tab list, or -1 if not present in tabOrder */
  tabIndex: number;
  /** 0-based visible row inside the pinned dropdown, or null if off-screen / unmapped */
  visibleRowIndex: number | null;
  matchCount: number;
  sampleItems: string[];
}

/** Result of {@link evaluateRegexAgainstStash}: matches grouped by tab, mapped to visible rows. */
export interface StashRegexEvaluation {
  regex: string;
  totalMatches: number;
  /** Tabs mapped in user's tabOrder (sorted by tabIndex) */
  matchingTabs: StashTabMatch[];
  /** Tabs containing matches that are NOT yet listed in user's tabOrder */
  unmappedMatchingTabs: StashTabMatch[];
  error?: string;
}

/** Shape of one entry returned by GGG's Trade2 fetch endpoint (only the fields the indexer reads). */
export interface RawTrade2StashEntry {
  id?: string;
  listing?: {
    stash?: { name?: string; x?: number; y?: number };
    price?: { amount?: number; currency?: string };
  };
  item?: {
    name?: string;
    typeLine?: string;
    baseType?: string;
    rarity?: string;
    ilvl?: number;
    corrupted?: boolean;
    note?: string;
    properties?: Array<{ name?: string; values?: Array<[string, number]> }>;
    implicitMods?: unknown[];
    explicitMods?: unknown[];
    enchantMods?: unknown[];
    fracturedMods?: unknown[];
    runeMods?: unknown[];
    desecratedMods?: unknown[];
  };
}

function extractModStrings(rawMods: unknown[] | undefined): string[] {
  if (!Array.isArray(rawMods)) return [];
  const out: string[] = [];
  for (const mod of rawMods) {
    if (typeof mod === 'string') {
      const clean = stripPoeMarkup(mod);
      if (clean) out.push(clean);
    } else if (mod && typeof mod === 'object' && 'description' in mod) {
      const desc = (mod as { description?: unknown }).description;
      if (typeof desc === 'string') {
        const clean = stripPoeMarkup(desc);
        if (clean) out.push(clean);
      }
    }
  }
  return out;
}

/**
 * Reconstructs a PoE 2 stash-search-faithful plain-text blob from a GGG Trade2 item
 * object so local `testPoE2RegexMatch` matches names, bases, tiers, properties,
 * implicits, explicits, runes, fractured mods, corrupted state, and notes identically
 * to PoE 2's in-game Stash Highlight bar.
 */
export function buildSearchableStashItemText(item: RawTrade2StashEntry['item']): string {
  if (!item) return '';
  const lines: string[] = [];

  if (item.rarity) lines.push(`Rarity: ${item.rarity}`);
  if (item.name) lines.push(stripPoeMarkup(item.name));
  if (item.typeLine) lines.push(stripPoeMarkup(item.typeLine));
  if (item.baseType && item.baseType !== item.typeLine) {
    lines.push(stripPoeMarkup(item.baseType));
  }

  for (const prop of item.properties ?? []) {
    const propName = stripPoeMarkup(prop.name ?? '').replace(/:\s*$/, '');
    const val = prop.values?.[0]?.[0] ? stripPoeMarkup(String(prop.values[0][0])) : '';
    if (propName && val) {
      lines.push(`${propName}: ${val}`);
    } else if (propName) {
      lines.push(propName);
    }
  }

  if (typeof item.ilvl === 'number' && item.ilvl > 0) {
    lines.push(`Item Level: ${item.ilvl}`);
  }

  lines.push(...extractModStrings(item.enchantMods));
  lines.push(...extractModStrings(item.runeMods));
  lines.push(...extractModStrings(item.implicitMods));
  lines.push(...extractModStrings(item.fracturedMods));
  lines.push(...extractModStrings(item.explicitMods));
  lines.push(...extractModStrings(item.desecratedMods));

  if (item.corrupted) lines.push('Corrupted');
  if (item.note) lines.push(stripPoeMarkup(item.note));

  return lines.join('\n');
}

/**
 * Extracts a Path of Exile 2 account name (`Name#1234`) from a redirected profile URL
 * such as `https://www.pathofexile.com/account/view-profile/ExileName-1234`.
 */
export function parseAccountNameFromPoeProfileUrl(url: string): string | null {
  const match = url.match(/\/account\/view-profile\/([^/?#]+)/i);
  if (!match) return null;
  let segment: string;
  try {
    segment = decodeURIComponent(match[1]).trim();
  } catch {
    segment = match[1].trim();
  }
  if (!segment) return null;
  if (segment.includes('#')) return segment;
  // GGG encodes `Name#1234` in profile URLs as `Name-1234`
  const discrim = segment.match(/^(.+)-(\d{4})$/);
  if (discrim) {
    return `${discrim[1]}#${discrim[2]}`;
  }
  return segment;
}

/**
 * Extracts a logged-in Path of Exile 2 `AccountName#1234` from official
 * `pathofexile.com` HTML (`/my-account` or `/trade2`) without scraping any third-party site.
 */
export function parseAccountNameFromPoeHtml(html: string): string | null {
  if (!html) return null;

  // 1. Header `.profile-link` element (handles both `Name#1234` and `Name<span class="discriminator">#1234</span>`)
  const profileLinkBlock = html.match(/class=["'][^"']*profile-link[^"']*["'][^>]*>([\s\S]{1,300}?)<\/span>/i);
  if (profileLinkBlock) {
    const hrefMatch = profileLinkBlock[1].match(/href=["']([^"']*\/account\/view-profile\/[^"']+)["']/i);
    if (hrefMatch) {
      const fromHref = parseAccountNameFromPoeProfileUrl(hrefMatch[1]);
      if (fromHref) return fromHref;
    }
    const stripped = profileLinkBlock[1].replace(/<[^>]+>/g, '').replace(/\s+/g, '').trim();
    if (stripped && !stripped.includes('@')) {
      return stripped;
    }
  }

  // 2. Direct `/account/view-profile/...` link inside loggedInStatus bar
  const loggedInBlock = html.match(/id=["']loggedInStatus["'][\s\S]{0,600}?href=["']([^"']*\/account\/view-profile\/[^"']+)["']/i);
  if (loggedInBlock) {
    const fromHref = parseAccountNameFromPoeProfileUrl(loggedInBlock[1]);
    if (fromHref) return fromHref;
  }

  // 3. Embedded JSON `"accountName": "Name#1234"` or `"name":"Name","discriminator":"1234"`
  const jsonAccount = html.match(/"accountName"\s*:\s*"([^"\\@]{2,64})"/);
  if (jsonAccount?.[1]) {
    return jsonAccount[1].trim();
  }
  const jsonPair = html.match(/"name"\s*:\s*"([^"\\@]{2,50})"\s*,\s*"discriminator"\s*:\s*"(\d{4})"/);
  if (jsonPair?.[1] && jsonPair?.[2]) {
    return `${jsonPair[1].trim()}#${jsonPair[2]}`;
  }

  return null;
}

const NON_PUBLIC_PLACEHOLDERS = new Set(['-', '_', 'private', 'non-public', 'nonpublic', '(private)']);

/**
 * Normalizes a comma/newline-separated stash tab list into clean tab entries
 * while preserving the exact top-to-bottom order shown in PoE 2's right-side Stash menu.
 *
 * Supports both **non-public** and **public** tabs — including repeated placeholder tokens
 * (`-`, `_`, `private`, `non-public`) so users can quickly represent non-public tabs above
 * or between public tabs without naming every private tab.
 */
export function parseTabOrderInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\r\n,]+/)) {
    const clean = part.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (NON_PUBLIC_PLACEHOLDERS.has(key)) {
      out.push('-');
      continue;
    }
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

/**
 * Preserves the user's configured tab order and appends any newly discovered tabs.
 * Used only when explicitly requested (NEVER auto-assigns public tabs to row 0).
 */
export function mergeStashTabOrder(configuredOrder: string[], discoveredTabs: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  for (const tab of configuredOrder) {
    const clean = tab.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (NON_PUBLIC_PLACEHOLDERS.has(key)) {
      result.push('-');
      continue;
    }
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }

  for (const tab of discoveredTabs) {
    const clean = tab.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }

  return result;
}

/**
 * Zips sorted 0-based `publicRowIndices` (rows toggled as **Public** in the right-side
 * Stash dropdown, skipping all **Non-Public** rows) with `publicTabOrder` (the user's
 * Public tab names in top-to-bottom order of placement).
 *
 * Example:
 * - `publicRowIndices = [19, 20, 21]` (Rows #20, #21, #22 are Public; #1–#19 are Non-Public)
 * - `publicTabOrder = ['Trade1', 'Q1', 'Q2']`
 * -> `{ Trade1: 19, Q1: 20, Q2: 21 }`
 */
export function buildTabRowMapFromPublicSlots(
  publicRowIndices: number[],
  publicTabOrder: string[],
): Record<string, number> {
  const sortedRows = Array.from(
    new Set(publicRowIndices.filter((n) => Number.isInteger(n) && n >= 0)),
  ).sort((a, b) => a - b);

  const orderedTabs: string[] = [];
  const seen = new Set<string>();
  for (const raw of publicTabOrder) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      orderedTabs.push(clean);
    }
  }

  const map: Record<string, number> = {};
  const count = Math.min(sortedRows.length, orderedTabs.length);
  for (let i = 0; i < count; i += 1) {
    map[orderedTabs[i]] = sortedRows[i];
  }
  return map;
}

/**
 * Merges newly discovered Public tab names into the user's ordered `publicTabOrder`
 * without disturbing the relative placement of existing tabs.
 */
export function mergePublicTabOrder(existingPublicTabs: string[], discoveredPublicTabs: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...existingPublicTabs, ...discoveredPublicTabs]) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }
  return result;
}

/**
 * Resolves a tab's exact 0-based row index in PoE 2's full right-side Stash dropdown
 * (accounting for both non-public and public tabs):
 * 1. Explicit `publicRowIndices` + `publicTabOrder` zip (if configured)
 * 2. Explicit `tabRowMap` override
 * 3. Position inside the user's full `tabOrder` list (which includes non-public tabs / `-` slots)
 * 4. Returns `null` if unmapped (so the overlay NEVER points at Row 0 by mistake).
 */
export function resolveStashTabRowIndex(
  tabName: string,
  tabOrder: string[],
  tabRowMap?: Record<string, number>,
  publicSlots?: { publicRowIndices?: number[]; publicTabOrder?: string[] },
): { index: number; canonicalName: string } | null {
  const key = tabName.trim().toLowerCase();
  if (!key) return null;

  const effectiveMap: Record<string, number> = {
    ...(tabRowMap ?? {}),
    ...(publicSlots?.publicRowIndices?.length && publicSlots?.publicTabOrder?.length
      ? buildTabRowMapFromPublicSlots(publicSlots.publicRowIndices, publicSlots.publicTabOrder)
      : {}),
  };

  for (const [mappedName, rowIdx] of Object.entries(effectiveMap)) {
    if (
      mappedName.trim().toLowerCase() === key &&
      Number.isInteger(rowIdx) &&
      rowIdx >= 0
    ) {
      return { index: rowIdx, canonicalName: mappedName.trim() };
    }
  }

  for (let i = 0; i < tabOrder.length; i += 1) {
    const entry = tabOrder[i]?.trim() ?? '';
    if (!entry || NON_PUBLIC_PLACEHOLDERS.has(entry.toLowerCase())) continue;
    if (entry.toLowerCase() === key) {
      return { index: i, canonicalName: entry };
    }
  }

  return null;
}

/**
 * Evaluates a PoE 2 stash/vendor regex string instantaneously against all locally
 * indexed stash items and resolves each matching tab's row position inside the
 * pinned right-side Stash dropdown menu (accounting for both non-public and public tabs).
 *
 * Returns `totalMatches: 0` and empty tab arrays when nothing matches or the regex is blank.
 */
export function evaluateRegexAgainstStash(
  regex: string,
  items: IndexedStashItem[],
  tabOrder: string[],
  options?: {
    scrollOffset?: number;
    maxVisibleRows?: number;
    tabRowMap?: Record<string, number>;
    publicRowIndices?: number[];
    publicTabOrder?: string[];
  },
): StashRegexEvaluation {
  const trimmed = regex.trim();
  if (!trimmed || items.length === 0) {
    return {
      regex: trimmed,
      totalMatches: 0,
      matchingTabs: [],
      unmappedMatchingTabs: [],
    };
  }

  // Validate syntax up-front so invalid regexes fail fast without looping
  const syntaxCheck = testPoE2RegexMatch(trimmed, '');
  if (syntaxCheck.error) {
    return {
      regex: trimmed,
      totalMatches: 0,
      matchingTabs: [],
      unmappedMatchingTabs: [],
      error: syntaxCheck.error,
    };
  }

  const grouped = new Map<
    string,
    { tabName: string; tabIndex: number; count: number; samples: string[] }
  >();
  let totalMatches = 0;

  for (const item of items) {
    const evalRes = testPoE2RegexMatch(trimmed, item.searchableText);
    if (!evalRes.matched) continue;

    totalMatches += 1;
    const rawTab = item.tabName.trim() || 'Unknown';
    const mapped = resolveStashTabRowIndex(rawTab, tabOrder, options?.tabRowMap, {
      publicRowIndices: options?.publicRowIndices,
      publicTabOrder: options?.publicTabOrder,
    });
    const key = mapped ? `idx:${mapped.index}:${mapped.canonicalName.toLowerCase()}` : `raw:${rawTab.toLowerCase()}`;
    const displayTabName = mapped ? mapped.canonicalName : rawTab;

    const bucket = grouped.get(key) ?? {
      tabName: displayTabName,
      tabIndex: mapped ? mapped.index : -1,
      count: 0,
      samples: [],
    };
    bucket.count += 1;
    const itemTitle = item.name && item.name !== item.baseType
      ? `${item.name} (${item.baseType})`
      : item.baseType || item.name;
    if (itemTitle && bucket.samples.length < 3 && !bucket.samples.includes(itemTitle)) {
      bucket.samples.push(itemTitle);
    }
    grouped.set(key, bucket);
  }

  const scrollOffset = Math.max(0, options?.scrollOffset ?? 0);
  const maxVisibleRows = Math.max(1, options?.maxVisibleRows ?? DEFAULT_STASH_RAIL_CALIBRATION.maxVisibleRows);

  const matchingTabs: StashTabMatch[] = [];
  const unmappedMatchingTabs: StashTabMatch[] = [];

  for (const bucket of grouped.values()) {
    if (bucket.tabIndex >= 0) {
      const row = bucket.tabIndex - scrollOffset;
      const visibleRowIndex = row >= 0 && row < maxVisibleRows ? row : null;
      matchingTabs.push({
        tabName: bucket.tabName,
        tabIndex: bucket.tabIndex,
        visibleRowIndex,
        matchCount: bucket.count,
        sampleItems: bucket.samples,
      });
    } else {
      unmappedMatchingTabs.push({
        tabName: bucket.tabName,
        tabIndex: -1,
        visibleRowIndex: null,
        matchCount: bucket.count,
        sampleItems: bucket.samples,
      });
    }
  }

  matchingTabs.sort((a, b) => a.tabIndex - b.tabIndex);
  unmappedMatchingTabs.sort((a, b) => b.matchCount - a.matchCount || a.tabName.localeCompare(b.tabName));

  return {
    regex: trimmed,
    totalMatches,
    matchingTabs,
    unmappedMatchingTabs,
  };
}

/**
 * Parses a user-imported JSON stash snapshot (either poetoolkit's own StashSyncSnapshot
 * format or a simple `{ tabs: [{ name, items: [...] }] }` export) cleanly into a
 * normalized `StashSyncSnapshot`.
 */
export function parseImportedStashSnapshotJson(
  rawJson: string,
  fallbackLeague = 'Standard',
): StashSyncSnapshot {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  const items: IndexedStashItem[] = [];
  const tabSet = new Set<string>();

  if (Array.isArray(parsed.items)) {
    for (let i = 0; i < parsed.items.length; i += 1) {
      const row = parsed.items[i] as Record<string, unknown>;
      const tabName = String(row.tabName ?? row.tab ?? 'Stash').trim() || 'Stash';
      const name = String(row.name ?? '').trim();
      const baseType = String(row.baseType ?? row.typeLine ?? name).trim();
      const searchableText =
        typeof row.searchableText === 'string' && row.searchableText.trim()
          ? row.searchableText
          : buildSearchableStashItemText({
              name,
              typeLine: baseType,
              baseType,
              rarity: typeof row.rarity === 'string' ? row.rarity : undefined,
              ilvl: typeof row.itemLevel === 'number' ? row.itemLevel : undefined,
              explicitMods: Array.isArray(row.mods) ? row.mods : undefined,
            });
      if (!searchableText) continue;
      tabSet.add(tabName);
      items.push({
        id: String(row.id ?? `imp_${i}`),
        tabName,
        x: typeof row.x === 'number' ? row.x : undefined,
        y: typeof row.y === 'number' ? row.y : undefined,
        name,
        baseType,
        rarity: String(row.rarity ?? 'Normal'),
        itemLevel: typeof row.itemLevel === 'number' ? row.itemLevel : undefined,
        corrupted: Boolean(row.corrupted),
        searchableText,
      });
    }
  } else if (Array.isArray(parsed.tabs)) {
    for (const tabObj of parsed.tabs as Array<Record<string, unknown>>) {
      const tabName = String(tabObj.name ?? 'Stash').trim() || 'Stash';
      tabSet.add(tabName);
      const tabItems = Array.isArray(tabObj.items) ? tabObj.items : [];
      for (let i = 0; i < tabItems.length; i += 1) {
        const rawItem = tabItems[i] as RawTrade2StashEntry['item'] & { id?: string; x?: number; y?: number };
        const searchableText = buildSearchableStashItemText(rawItem);
        if (!searchableText) continue;
        items.push({
          id: String(rawItem?.id ?? `${tabName}_${i}`),
          tabName,
          x: typeof rawItem?.x === 'number' ? rawItem.x : undefined,
          y: typeof rawItem?.y === 'number' ? rawItem.y : undefined,
          name: stripPoeMarkup(rawItem?.name ?? ''),
          baseType: stripPoeMarkup(rawItem?.baseType ?? rawItem?.typeLine ?? ''),
          rarity: rawItem?.rarity ?? 'Normal',
          itemLevel: rawItem?.ilvl,
          corrupted: Boolean(rawItem?.corrupted),
          searchableText,
        });
      }
    }
  } else {
    throw new Error('JSON must contain an "items" array or a "tabs" array.');
  }

  return {
    source: 'local-snapshot',
    accountName: typeof parsed.accountName === 'string' ? parsed.accountName : 'Imported Snapshot',
    league: typeof parsed.league === 'string' && parsed.league ? parsed.league : fallbackLeague,
    syncedAtMs: Date.now(),
    tabs: Array.from(tabSet),
    items,
    totalReportedByApi: items.length,
  };
}

/**
 * Official GGG Trade2 Public Stash indexer (`status: any`, `sale_type: any`,
 * `account: <AccountName#1234>`).
 *
 * Indexes every item in any Premium, Quad, or Special stash tab marked Public
 * (including unpriced tabs) while strictly honoring GGG's dynamic rate limits.
 */
export class Trade2PublicStashProvider implements IStashIndexProvider {
  readonly providerId = 'trade2-public' as const;
  private readonly rateLimiter: GggDynamicRateLimiter;

  constructor(
    private readonly fetcher: FetchLike,
    rateLimiter?: GggDynamicRateLimiter,
  ) {
    this.rateLimiter = rateLimiter ?? new GggDynamicRateLimiter({ safetyBufferMs: 180 });
  }

  /** Returns the live rate-limit state of this provider. */
  getRateLimitSnapshot(): RateLimitSnapshot {
    return this.rateLimiter.getSnapshot();
  }

  /**
   * Indexes the account's public tabs through Trade2 search + fetch, capped at
   * `maxItems` (10-250, default 180) to stay gentle on rate limits.
   *
   * @param req - Account (`Name#1234`), league, and item cap.
   * @returns The snapshot; a missing account or required login is reported in the result.
   */
  async syncStash(req: StashSyncRequest): Promise<StashSyncSnapshot> {
    const accountName = req.accountName.trim();
    const league = req.league.trim() || 'Standard';
    const maxItems = Math.max(10, Math.min(250, req.maxItems ?? 180));

    if (!accountName) {
      return {
        source: 'trade2-public',
        accountName: '',
        league,
        syncedAtMs: Date.now(),
        tabs: [],
        items: [],
        totalReportedByApi: 0,
        error: 'Enter your PoE 2 Account Name (e.g. ExileName#1234) first.',
      };
    }

    const searchUrl = `https://www.pathofexile.com/api/trade2/search/poe2/${encodeURIComponent(league)}`;

    const runSearchPass = async (options: {
      sortDir: 'desc' | 'asc';
      category?: string;
    }) => {
      const filters: Record<string, unknown> = {
        trade_filters: {
          filters: {
            account: { input: accountName },
            sale_type: { option: 'any' },
          },
        },
      };
      if (options.category) {
        filters.type_filters = {
          filters: {
            category: { option: options.category },
          },
        };
      }
      const payload = {
        query: {
          status: { option: 'any' },
          filters,
        },
        sort: { indexed: options.sortDir },
      };

      return this.rateLimiter.schedule(async () => {
        const res = await this.fetcher(searchUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': POETOOLKIT_USER_AGENT,
          },
          body: JSON.stringify(payload),
        });
        this.rateLimiter.updateFromHeaders(res.headers, res.status);
        return res;
      });
    };

    try {
      const searchRes = await runSearchPass({ sortDir: 'desc' });

      if (searchRes.status === 401 || searchRes.status === 403) {
        return {
          source: 'trade2-public',
          accountName,
          league,
          syncedAtMs: Date.now(),
          tabs: [],
          items: [],
          totalReportedByApi: 0,
          requiresBrowserAuth: true,
          error: 'GGG Trade2 requires browser sign-in. Click "Sign In to PoE2 Trade" in Settings.',
        };
      }

      if (searchRes.status === 429) {
        return {
          source: 'trade2-public',
          accountName,
          league,
          syncedAtMs: Date.now(),
          tabs: [],
          items: [],
          totalReportedByApi: 0,
          error: 'GGG Trade2 rate limit reached — please wait a few seconds before syncing again.',
        };
      }

      if (!searchRes.ok) {
        const errBody = await searchRes.text().catch(() => '');
        return {
          source: 'trade2-public',
          accountName,
          league,
          syncedAtMs: Date.now(),
          tabs: [],
          items: [],
          totalReportedByApi: 0,
          error: `Trade2 returned HTTP ${searchRes.status}${errBody ? `: ${errBody.slice(0, 140)}` : ''}`,
        };
      }

      const searchJson = (await searchRes.json()) as {
        id?: string;
        result?: string[];
        total?: number;
      };

      const primaryQueryId = searchJson.id ?? '';
      const primaryIds = Array.isArray(searchJson.result) ? searchJson.result : [];
      const totalReportedByApi =
        typeof searchJson.total === 'number' ? searchJson.total : primaryIds.length;

      if (primaryIds.length === 0) {
        return {
          source: 'trade2-public',
          accountName,
          league,
          syncedAtMs: Date.now(),
          tabs: [],
          items: [],
          totalReportedByApi: 0,
        };
      }

      // Collect `(queryId, ids[])` batches to fetch, deduplicating item IDs across passes.
      // When the account has > 100 public items, run an oldest-first pass (`indexed: 'asc'`)
      // plus broad item-category passes so ALL public tabs (not just the newest dump tab)
      // are discovered and indexed!
      const seenIds = new Set<string>();
      const batches: Array<{ queryId: string; ids: string[] }> = [];
      let queuedCount = 0;

      const queueIds = (queryId: string, rawIds: string[]) => {
        const fresh: string[] = [];
        for (const id of rawIds) {
          if (queuedCount >= maxItems) break;
          if (!seenIds.has(id)) {
            seenIds.add(id);
            fresh.push(id);
            queuedCount += 1;
          }
        }
        if (fresh.length > 0) {
          batches.push({ queryId, ids: fresh });
        }
      };

      queueIds(primaryQueryId, primaryIds);

      if (totalReportedByApi > primaryIds.length && queuedCount < maxItems) {
        const extraPasses: Array<{ sortDir: 'desc' | 'asc'; category?: string }> = [
          { sortDir: 'asc' },
          { sortDir: 'desc', category: 'weapon' },
          { sortDir: 'desc', category: 'armour' },
          { sortDir: 'desc', category: 'accessory' },
          { sortDir: 'desc', category: 'map' },
          { sortDir: 'desc', category: 'currency' },
          { sortDir: 'desc', category: 'gem' },
          { sortDir: 'desc', category: 'jewel' },
        ];

        for (const pass of extraPasses) {
          if (queuedCount >= maxItems) break;
          const extraRes = await runSearchPass(pass);
          if (!extraRes.ok) {
            if (extraRes.status === 429) break;
            continue;
          }
          const extraJson = (await extraRes.json()) as { id?: string; result?: string[] };
          const extraIds = Array.isArray(extraJson.result) ? extraJson.result : [];
          queueIds(extraJson.id ?? primaryQueryId, extraIds);
        }
      }

      const items: IndexedStashItem[] = [];
      const tabSet = new Set<string>();

      for (const batch of batches) {
        for (let offset = 0; offset < batch.ids.length; offset += 10) {
          const chunk = batch.ids.slice(offset, offset + 10);
          const fetchUrl = `https://www.pathofexile.com/api/trade2/fetch/${chunk.join(',')}?query=${encodeURIComponent(batch.queryId)}`;
          const fetchRes = await this.rateLimiter.schedule(async () => {
            const res = await this.fetcher(fetchUrl, {
              headers: {
                Accept: 'application/json',
                'User-Agent': POETOOLKIT_USER_AGENT,
              },
            });
            this.rateLimiter.updateFromHeaders(res.headers, res.status);
            return res;
          });

          if (!fetchRes.ok) {
            if (items.length > 0) {
              return {
                source: 'trade2-public',
                accountName,
                league,
                syncedAtMs: Date.now(),
                tabs: Array.from(tabSet),
                items,
                totalReportedByApi,
                truncated: true,
                error: `Partial sync (${items.length} items) — Trade2 fetch returned HTTP ${fetchRes.status}.`,
              };
            }
            return {
              source: 'trade2-public',
              accountName,
              league,
              syncedAtMs: Date.now(),
              tabs: [],
              items: [],
              totalReportedByApi,
              error: `Trade2 fetch returned HTTP ${fetchRes.status}.`,
            };
          }

          const fetchJson = (await fetchRes.json()) as { result?: RawTrade2StashEntry[] };
          for (const entry of fetchJson.result ?? []) {
            if (!entry?.item) continue;
            const tabName = (entry.listing?.stash?.name ?? 'Public').trim() || 'Public';
            tabSet.add(tabName);

            const price = entry.listing?.price;
            const priceText =
              price && typeof price.amount === 'number' && price.currency
                ? `${price.amount} ${price.currency}`
                : undefined;

            items.push({
              id: entry.id ?? `${tabName}_${items.length}`,
              tabName,
              x: entry.listing?.stash?.x,
              y: entry.listing?.stash?.y,
              name: stripPoeMarkup(entry.item.name ?? ''),
              baseType: stripPoeMarkup(entry.item.baseType ?? entry.item.typeLine ?? ''),
              rarity: entry.item.rarity ?? 'Normal',
              itemLevel: entry.item.ilvl,
              corrupted: Boolean(entry.item.corrupted),
              searchableText: buildSearchableStashItemText(entry.item),
              priceText,
            });
          }
        }
      }

      return {
        source: 'trade2-public',
        accountName,
        league,
        syncedAtMs: Date.now(),
        tabs: Array.from(tabSet),
        items,
        totalReportedByApi,
        truncated: totalReportedByApi > items.length,
      };
    } catch (err) {
      return {
        source: 'trade2-public',
        accountName,
        league,
        syncedAtMs: Date.now(),
        tabs: [],
        items: [],
        totalReportedByApi: 0,
        error: err instanceof Error ? err.message : 'Unable to sync public stash tabs.',
      };
    }
  }
}
