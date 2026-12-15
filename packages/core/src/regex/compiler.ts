/**
 * PoE 2 stash/vendor search-expression compiler: numeric thresholds, include/exclude terms,
 * the 250-character budget, and a local matcher that mimics the game's search.
 *
 * @module
 */
/** Maximum length PoE 2 accepts in a stash or vendor search box. */
export const POE2_REGEX_MAX_LENGTH = 250;

/** Grouping of a saved regex preset in the preset library. */
export type RegexCategory = 'waystones' | 'tablets' | 'vendor-stash' | 'custom';

/** Which in-game search box a preset is meant for. */
export type RegexTargetMode = 'stash' | 'vendor' | 'both';

/** A compiled search expression with its length budget against {@link POE2_REGEX_MAX_LENGTH}. */
export interface CompiledRegexResult {
  /** The expression to paste into the game. */
  regex: string;
  length: number;
  maxLength: number;
  remaining: number;
  status: 'ok' | 'warning' | 'overflow';
  includeCount: number;
  excludeCount: number;
}

/** A user-saved search expression (persisted in `AppSettings.savedRegexPresets`). */
export interface SavedRegexPreset {
  id: string;
  name: string;
  category: RegexCategory;
  target: RegexTargetMode;
  regex: string;
  /** Base items / slots chosen in the 3-step Item & Stat Builder */
  baseItems: string[];
  /** Selected stats with optional >= minValue chosen in the 3-step Builder */
  selectedStats: Array<{ statId: string; minValue?: number; intent: 'include' | 'exclude' }>;
  customIncludes: string[];
  customExcludes: string[];
  includeMode: 'or' | 'and';
  pinned: boolean;
  createdAtMs: number;
}

/**
 * Generates a concise numeric threshold regex for PoE 2 stash/vendor searches
 * (e.g. `buildMinNumberRegex(30, 99)` -> `([3-9]\d)` or `buildMinNumberRegex(85, 99)` -> `(8[5-9]|9\d)`).
 */
export function buildMinNumberRegex(minValue: number, maxValue = 299): string {
  const min = Math.max(0, Math.floor(minValue));
  const max = Math.max(min, Math.floor(maxValue));

  if (min === 0) return '\\d+';
  if (min < 10) {
    return max < 10 ? `[${min}-${max}]` : `([${min}-9]|[1-9]\\d+)`;
  }

  const branches: string[] = [];
  if (min < 100) {
    const tens = Math.floor(min / 10);
    const ones = min % 10;
    if (ones === 0) {
      branches.push(tens === 9 ? '9\\d' : `[${tens}-9]\\d`);
    } else {
      branches.push(`${tens}[${ones}-9]`);
      if (tens < 8) {
        branches.push(`[${tens + 1}-9]\\d`);
      } else if (tens === 8) {
        branches.push('9\\d');
      }
    }
    if (max >= 100) {
      branches.push('\\d{3}');
    }
  } else {
    const hundreds = Math.floor(min / 100);
    const rem = min % 100;
    const tens = Math.floor(rem / 10);
    const ones = rem % 10;
    if (rem === 0) {
      branches.push(`[${hundreds}-9]\\d\\d`);
    } else {
      branches.push(`${hundreds}${tens}[${ones}-9]`);
      if (tens < 9) {
        branches.push(`${hundreds}[${tens + 1}-9]\\d`);
      }
      if (hundreds < 9) {
        branches.push(`[${hundreds + 1}-9]\\d\\d`);
      }
    }
  }

  return branches.length === 1 ? branches[0] : `(${branches.join('|')})`;
}

/**
 * Evaluates a compiled PoE 2 stash/vendor search string against a sample item text
 * (supporting PoE's space-separated AND clauses, quoted phrases, and `"!..."` negations).
 */
export function testPoE2RegexMatch(poeRegex: string, sampleText: string): {
  matched: boolean;
  error?: string;
} {
  const trimmed = poeRegex.trim();
  if (!trimmed) return { matched: true };

  // Tokenize quoted blocks and bare words
  const tokens: string[] = [];
  const tokenRe = /"([^"]*)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(trimmed)) !== null) {
    tokens.push(match[1] ?? match[2]);
  }

  for (const rawToken of tokens) {
    if (!rawToken) continue;
    const isNegated = rawToken.startsWith('!');
    const pattern = isNegated ? rawToken.slice(1) : rawToken;
    if (!pattern) continue;

    try {
      const re = new RegExp(pattern, 'i');
      const found = re.test(sampleText);
      if (isNegated && found) return { matched: false };
      if (!isNegated && !found) return { matched: false };
    } catch (err) {
      return {
        matched: false,
        error: err instanceof Error ? err.message : 'Invalid regular expression',
      };
    }
  }

  return { matched: true };
}
