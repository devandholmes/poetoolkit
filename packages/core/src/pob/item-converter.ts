/**
 * Converts in-game PoE 2 clipboard item tooltips (`Ctrl+C` / `Ctrl+Alt+C`) into clean
 * Path of Building `<Item>` text blocks, parses PoB `<Item>` / clipboard stats into
 * structured properties, implicits, runes, prefixes, and suffixes, infers candidate PoE 2
 * equipment slots, and applies item equips cleanly onto a {@link PobBuildDocument}.
 *
 * @module
 */
import { parsePoE2Item } from '../item-parser/parser.js';
import type { ParsedItem } from '../types/item.js';
import type { PobBuildDocument, PobBuildItem } from './types.js';

/** Classification of a single modifier line parsed from a PoB `<Item>` or clipboard tooltip. */
export type PobItemModKind =
  | 'enchant'
  | 'rune'
  | 'implicit'
  | 'prefix'
  | 'suffix'
  | 'explicit'
  | 'unique';

/** One cleaned modifier line displayed in the PoB Gear and Migration views. */
export interface PobItemModLine {
  /** Human-readable modifier text with PoB `{tags:...}` / `{range:...}` metadata stripped. */
  text: string;
  /** Affix category (`prefix`, `suffix`, `implicit`, `rune`, `enchant`, `unique`, or `explicit`). */
  kind: PobItemModKind;
  /** Optional affix name when preserved from `Ctrl+Alt+C` advanced tooltips. */
  affixName?: string;
  /** Optional affix tier label (e.g. `T1`) when preserved from `Ctrl+Alt+C`. */
  tier?: string;
  /** `true` for bench-crafted modifiers (`{crafted}` / `(crafted)`). */
  crafted?: boolean;
  /** `true` for fractured modifiers (`{fractured}` / `(fractured)`). */
  fractured?: boolean;
  /** `true` for desecrated modifiers (`{desecrated}` / `(desecrated)`). */
  desecrated?: boolean;
}

/** Structured item properties and affix breakdown parsed from PoB `<Item>` XML or clipboard text. */
export interface PobParsedItemDetails {
  /** Item display name. */
  name: string;
  /** Base item type name. */
  baseType: string;
  /** Normalized rarity (`Normal`, `Magic`, `Rare`, `Unique`, etc.). */
  rarity: string;
  /** Optional item class when present. */
  itemClass?: string;
  /** Optional item level (`Item Level:`). */
  itemLevel?: number;
  /** Optional required character level (`LevelReq:` or `Level:`). */
  levelReq?: number;
  /** Optional required Strength. */
  reqStr?: number;
  /** Optional required Dexterity. */
  reqDex?: number;
  /** Optional required Intelligence. */
  reqInt?: number;
  /** Optional quality percentage (`Quality:`). */
  quality?: number;
  /** Optional socket layout string (`Sockets:`). */
  sockets?: string;
  /** `true` when the item is corrupted. */
  corrupted: boolean;
  /** Compact weapon/defence property chips (e.g. `Armour: 420`, `Phys: 82-154`, `APS: 1.45`). */
  properties: Array<{ label: string; value: string }>;
  /** Enchantment modifiers. */
  enchants: PobItemModLine[];
  /** Socketed rune / soul core lines and `{rune}` modifiers. */
  runes: PobItemModLine[];
  /** Implicit modifiers. */
  implicits: PobItemModLine[];
  /** Prefix explicit modifiers (Rare / Magic items). */
  prefixes: PobItemModLine[];
  /** Suffix explicit modifiers (Rare / Magic items). */
  suffixes: PobItemModLine[];
  /** Unique explicit modifiers (Unique items). */
  uniqueMods: PobItemModLine[];
  /** Any remaining explicit modifiers not classified as prefix, suffix, or unique. */
  otherExplicits: PobItemModLine[];
}

const ADVANCED_HEADER_LINE_RE =
  /^\{\s*(Prefix|Suffix|Implicit|Enchant|Rune|Corrupted Implicit|Master Crafted|Fractured|Desecrated)?\s*Modifier(?:\s+"([^"]+)")?(?:\s*\(Tier:\s*(\d+)\))?.*\}$/i;
const INLINE_ROLL_RANGE_RE = /([+-]?\d+(?:\.\d+)?)\([+-]?\d+(?:\.\d+)?-[+-]?\d+(?:\.\d+)?\)/g;
const AUGMENTED_PAREN_RE = /\s*\(augmented\)/gi;
const REMINDER_LINE_RE = /^\([^)]+\)$/;

const POB_METADATA_SKIP_PREFIXES = [
  'Unique ID:',
  'Crafted:',
  'ArmourBasePercentile:',
  'EvasionBasePercentile:',
  'EnergyShieldBasePercentile:',
  'WardBasePercentile:',
  'Catalyst:',
  'CatalystQuality:',
  'League:',
  'Radius:',
  'Limited to:',
  'Cluster Jewel',
  'Variant:',
  'Selected Variant:',
  'Has Alt Variant:',
  'Selected Alt Variant:',
  'Foil Unique',
  'Item Rarity:',
  'Note:',
];

const SUFFIX_MOD_PATTERNS: RegExp[] = [
  /\b(?:fire|cold|lightning|chaos|all elemental|elemental)\s+resistances?\b/i,
  /\bmaximum\s+(?:fire|cold|lightning|chaos)\s+resistance\b/i,
  /\bto\s+(?:strength|dexterity|intelligence|all\s+attributes)\b/i,
  /\bincreased\s+(?:strength|dexterity|intelligence|attributes)\b/i,
  /\bincreased\s+(?:attack|cast|skill|projectile|reload)\s+speed\b/i,
  /\b(?:critical\s+hit\s+chance|critical\s+damage\s+bonus|critical\s+strike)\b/i,
  /\b(?:life|mana)\s+regeneration\b/i,
  /\bregenerate\b.*\b(?:life|mana)\b/i,
  /\bgain\b.*\b(?:life|mana)\s+per\s+enemy\s+(?:killed|hit)\b/i,
  /\b(?:stun|ailment|freeze|chill|shock|ignite)\s+(?:threshold|duration|chance)\b/i,
  /\bchance\s+to\s+(?:poison|bleed|ignite|shock|freeze|chill|blind|maim|daze|pin)\b/i,
  /\b(?:attribute\s+requirements|light\s+radius|cooldown\s+recovery|skill\s+effect\s+duration)\b/i,
  /\b(?:charm|flask)\s+(?:charges?|duration|effect|recovery)\b/i,
  /\b(?:life|mana)\s+recovery\s+from\s+flasks\b/i,
  /\b(?:cost\s+of\s+skills|mana\s+cost|life\s+cost|rage\s+on\s+(?:melee\s+)?hit)\b/i,
  /\b(?:projectiles?\s+pierce|additional\s+arrow|chains?\s+\+\d+|fork)\b/i,
  /\b(?:causes?\s+bleeding|inflicts?\s+exposure|withered|armour\s+break)\b/i,
  /\b(?:reduced\s+slowing\s+potency|reduced\s+curse\s+effect|reduced\s+ignite\s+duration)\b/i,
  /\bto\s+accuracy\s+rating\b/i,
  /\bincreased\s+accuracy\s+rating\b/i,
  /\bincreased\s+rarity\s+of\s+items\s+found\b/i,
  /\bto\s+level\s+of\s+all\s+(?:projectile|melee|attack)\s+skills\b/i,
];

const PREFIX_MOD_PATTERNS: RegExp[] = [
  /\badds\s+\d+\s+to\s+\d+\s+(?:physical|fire|cold|lightning|chaos|elemental)\s+damage\b/i,
  /\bincreased\s+(?:physical|spell|elemental|fire|cold|lightning|chaos|minion|projectile|melee|attack|area)\s+damage\b/i,
  /\bgain\s+\d+(?:\.\d+)?%\s+of\s+damage\s+as\s+extra\b/i,
  /\bto\s+maximum\s+(?:life|mana|energy\s+shield)\b/i,
  /\bincreased\s+maximum\s+(?:life|mana|energy\s+shield|spirit)\b/i,
  /\bto\s+(?:spirit|armour|evasion\s+rating|ward)\b/i,
  /\bincreased\s+(?:armour|evasion|energy\s+shield|spirit|defences|ward|block\s+chance)\b/i,
  /\bincreased\s+movement\s+speed\b/i,
  /\bleech\b.*\bas\s+(?:life|mana)\b/i,
  /\bto\s+level\s+of\s+all\s+(?:spell|minion|fire|cold|lightning|chaos|physical|occult|elemental|all)\s+skills\b/i,
  /\bminions\s+(?:deal|have)\b/i,
  /\breflects?\s+\d+\s+(?:to\s+\d+\s+)?physical\s+damage\b/i,
  /\bthorns\s+damage\b/i,
  /\b(?:increased\s+area\s+of\s+effect|increased\s+presence\s+area)\b/i,
  /\b(?:allies\s+in\s+your\s+presence)\b/i,
];

function classifyRareExplicit(text: string, tags: string[]): 'prefix' | 'suffix' | 'explicit' {
  // Hybrid physical + accuracy is always a Prefix in PoE 2
  if (/\bphysical\s+damage\b/i.test(text) && /\baccuracy\b/i.test(text)) return 'prefix';
  // Hybrid life/mana + defence is always a Prefix
  if (/\bmaximum\s+(?:life|mana|energy\s+shield)\b/i.test(text)) return 'prefix';

  for (const re of PREFIX_MOD_PATTERNS) {
    if (re.test(text)) return 'prefix';
  }
  for (const re of SUFFIX_MOD_PATTERNS) {
    if (re.test(text)) return 'suffix';
  }

  // Fallback using upstream PoB `{tags:...}` metadata when present
  const tagSet = new Set(tags.map((t) => t.toLowerCase()));
  if (tagSet.has('resistance') || tagSet.has('attribute') || tagSet.has('speed') || tagSet.has('critical')) {
    return 'suffix';
  }
  if (
    tagSet.has('physical_damage') ||
    tagSet.has('elemental_damage') ||
    tagSet.has('chaos_damage') ||
    tagSet.has('life') ||
    tagSet.has('defences')
  ) {
    return 'prefix';
  }

  return 'explicit';
}

function stripPobInlineTags(rawLine: string, selectedVariant: number): {
  included: boolean;
  text: string;
  tags: string[];
  crafted: boolean;
  fractured: boolean;
  desecrated: boolean;
  forcedKind?: 'enchant' | 'rune' | 'implicit';
} {
  let line = rawLine.trim();
  const tags: string[] = [];
  let crafted = false;
  let fractured = false;
  let desecrated = false;
  let forcedKind: 'enchant' | 'rune' | 'implicit' | undefined;
  let included = true;

  // Peel leading `{...}` PoB directives
  while (line.startsWith('{')) {
    const close = line.indexOf('}');
    if (close < 0) break;
    const directive = line.slice(1, close).trim();
    line = line.slice(close + 1).trim();

    const lower = directive.toLowerCase();
    if (lower.startsWith('variant:')) {
      const nums = directive
        .slice('variant:'.length)
        .split(',')
        .map((n) => Number(n.trim()))
        .filter((n) => Number.isFinite(n));
      if (nums.length > 0 && !nums.includes(selectedVariant)) {
        included = false;
      }
    } else if (lower.startsWith('tags:')) {
      tags.push(
        ...directive
          .slice('tags:'.length)
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      );
    } else if (lower === 'crafted') {
      crafted = true;
    } else if (lower === 'fractured') {
      fractured = true;
    } else if (lower === 'desecrated') {
      desecrated = true;
    } else if (lower === 'rune') {
      forcedKind = 'rune';
    } else if (lower === 'enchant') {
      forcedKind = 'enchant';
    } else if (lower === 'implicit') {
      forcedKind = 'implicit';
    }
    // Ignore `{range:...}`, `{custom}`, `{scourge}`, `{mutated}`, `{exarch}`, `{eater}`
  }

  // Peel trailing clipboard origin suffixes like `(implicit)`, `(rune)`, `(crafted)`
  const suffixTags: Array<[RegExp, () => void]> = [
    [/\s*\(implicit\)\s*$/i, () => (forcedKind = 'implicit')],
    [/\s*\(enchant\)\s*$/i, () => (forcedKind = 'enchant')],
    [/\s*\(rune\)\s*$/i, () => (forcedKind = 'rune')],
    [/\s*\(crafted\)\s*$/i, () => (crafted = true)],
    [/\s*\(fractured\)\s*$/i, () => (fractured = true)],
    [/\s*\(desecrated\)\s*$/i, () => (desecrated = true)],
  ];
  for (const [re, apply] of suffixTags) {
    if (re.test(line)) {
      apply();
      line = line.replace(re, '').trim();
    }
  }

  line = line
    .replace(INLINE_ROLL_RANGE_RE, '$1')
    .replace(AUGMENTED_PAREN_RE, '')
    .trim();

  return { included, text: line, tags, crafted, fractured, desecrated, forcedKind };
}

/**
 * Parses either a Path of Building `<Item>` text block or an in-game PoE 2 clipboard tooltip
 * (`Ctrl+C` / `Ctrl+Alt+C`) into structured properties, implicits, runes/enchants, prefixes,
 * suffixes, and unique modifiers for the PoB Gear and Migration views.
 *
 * @param rawText - Raw item text stored in `PobBuildItem.rawText` or copied from PoE 2.
 * @param options - Optional variant override (from `<Item variant="...">`).
 * @returns Structured item details with clean modifier lines.
 */
export function parsePobItemDetails(
  rawText: string,
  options?: { variant?: string },
): PobParsedItemDetails {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim());

  let rarity = 'Rare';
  let itemClass: string | undefined;
  const titles: string[] = [];
  let itemLevel: number | undefined;
  let levelReq: number | undefined;
  let reqStr: number | undefined;
  let reqDex: number | undefined;
  let reqInt: number | undefined;
  let quality: number | undefined;
  let sockets: string | undefined;
  let corrupted = false;
  let selectedVariant = Number(options?.variant) || 1;
  let declaredPrefixCount = 0;
  let declaredSuffixCount = 0;
  let implicitsCount: number | null = null;

  const properties: Array<{ label: string; value: string }> = [];
  const enchants: PobItemModLine[] = [];
  const runes: PobItemModLine[] = [];
  const implicits: PobItemModLine[] = [];
  const prefixes: PobItemModLine[] = [];
  const suffixes: PobItemModLine[] = [];
  const uniqueMods: PobItemModLine[] = [];
  const otherExplicits: PobItemModLine[] = [];

  // First pass: check Selected Variant early so variant-gated lines resolve accurately
  for (const line of lines) {
    if (line.startsWith('Selected Variant:')) {
      const v = Number(line.slice('Selected Variant:'.length).trim());
      if (Number.isInteger(v) && v >= 1) selectedVariant = v;
    }
  }

  let headerEnded = false;
  let inModsSection = false;
  let remainingImplicits = 0;
  let pendingAdvHeader: { kind?: 'prefix' | 'suffix' | 'implicit' | 'enchant' | 'rune'; affixName?: string; tier?: string } | null = null;
  let dividerCount = 0;

  const rawExplicits: Array<{
    text: string;
    tags: string[];
    crafted: boolean;
    fractured: boolean;
    desecrated: boolean;
    advKind?: 'prefix' | 'suffix';
    affixName?: string;
    tier?: string;
  }> = [];

  const propertyMatchers: Array<[RegExp, string]> = [
    [/^Physical Damage:\s*(.+)$/i, 'Phys'],
    [/^Elemental Damage:\s*(.+)$/i, 'Elem'],
    [/^Chaos Damage:\s*(.+)$/i, 'Chaos'],
    [/^Critical Hit Chance:\s*(.+)$/i, 'Crit'],
    [/^Attacks per Second:\s*(.+)$/i, 'APS'],
    [/^Armour:\s*(.+)$/i, 'Armour'],
    [/^Evasion(?: Rating)?:\s*(.+)$/i, 'Evasion'],
    [/^Energy Shield:\s*(.+)$/i, 'ES'],
    [/^Ward:\s*(.+)$/i, 'Ward'],
    [/^Spirit:\s*(.+)$/i, 'Spirit'],
    [/^Block Chance:\s*(.+)$/i, 'Block'],
  ];

  for (const rawLine of lines) {
    if (!rawLine) continue;

    if (rawLine === '--------') {
      headerEnded = true;
      dividerCount++;
      pendingAdvHeader = null;
      continue;
    }

    if (rawLine.startsWith('Rarity:')) {
      const r = rawLine.slice('Rarity:'.length).trim();
      rarity = r ? r.charAt(0).toUpperCase() + r.slice(1).toLowerCase() : 'Rare';
      continue;
    }
    if (rawLine.startsWith('Item Class:')) {
      itemClass = rawLine.slice('Item Class:'.length).trim();
      continue;
    }
    if (rawLine.startsWith('Implicits:')) {
      const count = Number(rawLine.slice('Implicits:'.length).trim());
      implicitsCount = Number.isInteger(count) && count >= 0 ? count : 0;
      remainingImplicits = implicitsCount;
      headerEnded = true;
      inModsSection = true;
      continue;
    }

    // Header / metadata lines before mods
    if (!inModsSection) {
      if (rawLine.startsWith('Item Level:')) {
        const n = parseInt(rawLine.slice('Item Level:'.length).trim(), 10);
        if (Number.isFinite(n)) itemLevel = n;
        headerEnded = true;
        continue;
      }
      if (rawLine.startsWith('LevelReq:') || rawLine.startsWith('Level:')) {
        const n = parseInt(rawLine.slice(rawLine.indexOf(':') + 1).trim(), 10);
        if (Number.isFinite(n)) levelReq = n;
        headerEnded = true;
        continue;
      }
      if (/^Str:\s*\d+/i.test(rawLine)) {
        reqStr = parseInt(rawLine.slice(rawLine.indexOf(':') + 1).trim(), 10);
        headerEnded = true;
        continue;
      }
      if (/^Dex:\s*\d+/i.test(rawLine)) {
        reqDex = parseInt(rawLine.slice(rawLine.indexOf(':') + 1).trim(), 10);
        headerEnded = true;
        continue;
      }
      if (/^Int:\s*\d+/i.test(rawLine)) {
        reqInt = parseInt(rawLine.slice(rawLine.indexOf(':') + 1).trim(), 10);
        headerEnded = true;
        continue;
      }
      if (rawLine === 'Requirements:') {
        headerEnded = true;
        continue;
      }
      if (rawLine.startsWith('Quality:')) {
        const m = rawLine.match(/\d+/);
        if (m) quality = Number(m[0]);
        headerEnded = true;
        continue;
      }
      if (rawLine.startsWith('Sockets:')) {
        sockets = rawLine.slice('Sockets:'.length).trim();
        headerEnded = true;
        continue;
      }
      if (rawLine.startsWith('Rune:')) {
        const runeName = rawLine.slice('Rune:'.length).trim();
        if (runeName) runes.push({ text: runeName, kind: 'rune' });
        headerEnded = true;
        continue;
      }
      if (rawLine.startsWith('Prefix:')) {
        const val = rawLine.slice('Prefix:'.length).trim();
        if (val && val.toLowerCase() !== 'none') declaredPrefixCount++;
        headerEnded = true;
        continue;
      }
      if (rawLine.startsWith('Suffix:')) {
        const val = rawLine.slice('Suffix:'.length).trim();
        if (val && val.toLowerCase() !== 'none') declaredSuffixCount++;
        headerEnded = true;
        continue;
      }
      if (POB_METADATA_SKIP_PREFIXES.some((p) => rawLine.startsWith(p))) {
        headerEnded = true;
        continue;
      }

      let matchedProp = false;
      for (const [re, label] of propertyMatchers) {
        const m = rawLine.match(re);
        if (m) {
          const cleanVal = m[1].replace(AUGMENTED_PAREN_RE, '').trim();
          properties.push({ label, value: cleanVal });
          headerEnded = true;
          matchedProp = true;
          break;
        }
      }
      if (matchedProp) continue;

      if (!headerEnded && titles.length < 2) {
        titles.push(rawLine);
        continue;
      }
    }

    // Status lines anywhere after header
    if (/^Corrupted$/i.test(rawLine)) {
      corrupted = true;
      continue;
    }
    if (/^(?:Mirrored|Unidentified|Split|Cannot be Modified)$/i.test(rawLine)) {
      continue;
    }
    if (REMINDER_LINE_RE.test(rawLine)) {
      continue;
    }

    // Ctrl+Alt+C advanced modifier header
    const advMatch = rawLine.match(ADVANCED_HEADER_LINE_RE);
    if (advMatch) {
      const rawType = (advMatch[1] ?? '').toLowerCase();
      let kind: 'prefix' | 'suffix' | 'implicit' | 'enchant' | 'rune' | undefined;
      if (rawType.includes('prefix')) kind = 'prefix';
      else if (rawType.includes('suffix')) kind = 'suffix';
      else if (rawType.includes('implicit')) kind = 'implicit';
      else if (rawType.includes('enchant')) kind = 'enchant';
      else if (rawType.includes('rune')) kind = 'rune';
      pendingAdvHeader = {
        kind,
        affixName: advMatch[2] || undefined,
        tier: advMatch[3] ? `T${advMatch[3]}` : undefined,
      };
      inModsSection = true;
      continue;
    }

    // Skip Requirements lines in clipboard items that come after `--------`
    if (/^(?:Level|Str|Dex|Int):\s*\d+/i.test(rawLine)) {
      const val = parseInt(rawLine.slice(rawLine.indexOf(':') + 1).trim(), 10);
      if (/^Level:/i.test(rawLine)) levelReq = val;
      else if (/^Str:/i.test(rawLine)) reqStr = val;
      else if (/^Dex:/i.test(rawLine)) reqDex = val;
      else if (/^Int:/i.test(rawLine)) reqInt = val;
      continue;
    }
    if (rawLine.startsWith('Requires ')) {
      const lvl = rawLine.match(/Level\s+(\d+)/i);
      const s = rawLine.match(/(\d+)\s+Str/i);
      const d = rawLine.match(/(\d+)\s+Dex/i);
      const i = rawLine.match(/(\d+)\s+Int/i);
      if (lvl) levelReq = Number(lvl[1]);
      if (s) reqStr = Number(s[1]);
      if (d) reqDex = Number(d[1]);
      if (i) reqInt = Number(i[1]);
      continue;
    }

    // Wait: if we haven't seen `Implicits:` and haven't passed a divider yet, treat remaining unknown key:value lines as header
    if (!inModsSection && dividerCount === 0 && /^[A-Za-z][A-Za-z0-9 ]+:\s*/.test(rawLine)) {
      continue;
    }

    inModsSection = true;
    const stripped = stripPobInlineTags(rawLine, selectedVariant);
    if (!stripped.included || !stripped.text) {
      if (remainingImplicits > 0) remainingImplicits--;
      continue;
    }

    const baseMod = {
      text: stripped.text,
      affixName: pendingAdvHeader?.affixName,
      tier: pendingAdvHeader?.tier,
      crafted: stripped.crafted || undefined,
      fractured: stripped.fractured || undefined,
      desecrated: stripped.desecrated || undefined,
    };

    // Route enchant / rune / implicit first
    const resolvedPreKind = stripped.forcedKind ?? (
      pendingAdvHeader?.kind === 'enchant' ||
      pendingAdvHeader?.kind === 'rune' ||
      pendingAdvHeader?.kind === 'implicit'
        ? pendingAdvHeader.kind
        : undefined
    );

    if (resolvedPreKind === 'enchant') {
      enchants.push({ ...baseMod, kind: 'enchant' });
      if (remainingImplicits > 0) remainingImplicits--;
      continue;
    }
    if (resolvedPreKind === 'rune') {
      runes.push({ ...baseMod, kind: 'rune' });
      if (remainingImplicits > 0) remainingImplicits--;
      continue;
    }
    if (resolvedPreKind === 'implicit' || remainingImplicits > 0) {
      implicits.push({ ...baseMod, kind: 'implicit' });
      if (remainingImplicits > 0) remainingImplicits--;
      continue;
    }

    rawExplicits.push({
      text: stripped.text,
      tags: stripped.tags,
      crafted: stripped.crafted,
      fractured: stripped.fractured,
      desecrated: stripped.desecrated,
      advKind:
        pendingAdvHeader?.kind === 'prefix' || pendingAdvHeader?.kind === 'suffix'
          ? pendingAdvHeader.kind
          : undefined,
      affixName: pendingAdvHeader?.affixName,
      tier: pendingAdvHeader?.tier,
    });
  }

  // Bucket explicit modifiers by rarity and exact/heuristic prefix-suffix classification
  const isUnique = rarity.toLowerCase() === 'unique' || rarity.toLowerCase() === 'relic';
  if (isUnique) {
    for (const m of rawExplicits) {
      uniqueMods.push({
        text: m.text,
        kind: 'unique',
        crafted: m.crafted || undefined,
        fractured: m.fractured || undefined,
        desecrated: m.desecrated || undefined,
      });
    }
  } else {
    const exactCraftedMatch =
      (declaredPrefixCount > 0 || declaredSuffixCount > 0) &&
      declaredPrefixCount + declaredSuffixCount === rawExplicits.length;

    rawExplicits.forEach((m, idx) => {
      const modBase = {
        text: m.text,
        affixName: m.affixName,
        tier: m.tier,
        crafted: m.crafted || undefined,
        fractured: m.fractured || undefined,
        desecrated: m.desecrated || undefined,
      };
      if (m.advKind === 'prefix') {
        prefixes.push({ ...modBase, kind: 'prefix' });
        return;
      }
      if (m.advKind === 'suffix') {
        suffixes.push({ ...modBase, kind: 'suffix' });
        return;
      }
      if (exactCraftedMatch) {
        if (idx < declaredPrefixCount) {
          prefixes.push({ ...modBase, kind: 'prefix' });
        } else {
          suffixes.push({ ...modBase, kind: 'suffix' });
        }
        return;
      }

      const inferred = classifyRareExplicit(m.text, m.tags);
      if (inferred === 'prefix') prefixes.push({ ...modBase, kind: 'prefix' });
      else if (inferred === 'suffix') suffixes.push({ ...modBase, kind: 'suffix' });
      else otherExplicits.push({ ...modBase, kind: 'explicit' });
    });
  }

  const name = titles[0] || 'Unknown Item';
  const baseType = titles[1] || titles[0] || '';

  return {
    name,
    baseType,
    rarity,
    itemClass,
    itemLevel,
    levelReq,
    reqStr,
    reqDex,
    reqInt,
    quality,
    sockets,
    corrupted,
    properties,
    enchants,
    runes,
    implicits,
    prefixes,
    suffixes,
    uniqueMods,
    otherExplicits,
  };
}

/**
 * Strips PoE 2 `Ctrl+Alt+C` advanced modifier headers (`{ Prefix Modifier ... }`) and inline
 * `(min-max)` roll ranges from a clipboard item tooltip so upstream Path of Building's
 * `Item:ParseRaw()` parses every property, rune, implicit, and explicit roll cleanly.
 *
 * @param rawClipboardText - Raw item text copied from PoE 2 with `Ctrl+C` or `Ctrl+Alt+C`.
 * @returns Clean PoB-compatible item text block.
 */
export function normalizeClipboardItemForPob(rawClipboardText: string): string {
  const lines = rawClipboardText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (ADVANCED_HEADER_LINE_RE.test(trimmed)) continue;
    if (REMINDER_LINE_RE.test(trimmed)) continue;
    if (trimmed.startsWith('Note:')) continue;

    const cleaned = trimmed
      .replace(INLINE_ROLL_RANGE_RE, '$1')
      .replace(AUGMENTED_PAREN_RE, '')
      .trim();

    if (cleaned) {
      out.push(cleaned);
    }
  }

  return out.join('\n');
}

const SLOT_PATTERNS: Array<{ match: RegExp; slots: string[] }> = [
  { match: /\bhelmets?\b/i, slots: ['Helmet'] },
  { match: /\bbody\s*armours?\b/i, slots: ['Body Armour'] },
  { match: /\bgloves?\b/i, slots: ['Gloves'] },
  { match: /\bboots?\b/i, slots: ['Boots'] },
  { match: /\bamulets?\b/i, slots: ['Amulet'] },
  { match: /\brings?\b/i, slots: ['Ring 1', 'Ring 2'] },
  { match: /\bbelts?\b/i, slots: ['Belt'] },
  { match: /\bcharms?\b/i, slots: ['Charm 1', 'Charm 2', 'Charm 3'] },
  { match: /\bflasks?\b/i, slots: ['Flask 1', 'Flask 2'] },
  { match: /\b(?:shields?|quivers?|foci|focus|bucklers?)\b/i, slots: ['Weapon 2', 'Weapon 2 Swap'] },
  {
    match: /\b(?:bows?|crossbows?|quarterstaves|staves|two\s*hand)\b/i,
    slots: ['Weapon 1', 'Weapon 1 Swap'],
  },
  {
    match: /\b(?:wands?|sceptres?|one\s*hand|daggers?|claws?|maces?|swords?|axes?|spears?|flails?|talismans?)\b/i,
    slots: ['Weapon 1', 'Weapon 2'],
  },
];

/**
 * Infers candidate PoB 2 equipment slots from a parsed PoE 2 item's `Item Class:` line.
 *
 * Returns an empty array for non-equippable classes (currency, waystones, gems, quest items, jewels).
 *
 * @param item - Parsed PoE 2 item tooltip.
 * @returns Candidate slot names in priority order (for example `['Ring 1', 'Ring 2']`).
 */
export function inferCandidatePobSlots(item: Pick<ParsedItem, 'itemClass' | 'rarity'>): string[] {
  if (item.rarity === 'Currency' || item.rarity === 'Gem' || item.rarity === 'Quest') {
    return [];
  }
  const cls = item.itemClass.trim();
  if (!cls || /\b(?:currency|waystone|tablet|gem|omen|rune|soul core|jewel|relic|quest)\b/i.test(cls)) {
    return [];
  }
  for (const rule of SLOT_PATTERNS) {
    if (rule.match.test(cls)) {
      return [...rule.slots];
    }
  }
  return [];
}

/**
 * Parses raw clipboard item text and produces both the cleaned PoB item text and candidate slots.
 *
 * @param rawClipboardText - Raw `Ctrl+C` or `Ctrl+Alt+C` text.
 * @returns Parsed summary + PoB item text + candidate slots, or `null` when not an equippable PoE 2 item.
 */
export function prepareClipboardItemForPob(rawClipboardText: string): {
  parsed: ParsedItem;
  pobItemText: string;
  candidateSlots: string[];
} | null {
  const parsed = parsePoE2Item(rawClipboardText);
  if (!parsed) return null;
  const candidateSlots = inferCandidatePobSlots(parsed);
  if (candidateSlots.length === 0) return null;
  return {
    parsed,
    pobItemText: normalizeClipboardItemForPob(rawClipboardText),
    candidateSlots,
  };
}

/**
 * Immutably equips a PoB item text block into `slot` of the active `<ItemSet>` on `doc`.
 *
 * Allocates the next unused numeric item ID in `doc.items` and updates `updatedAtMs`.
 *
 * @param doc - Target build document.
 * @param options - Equipment target slot, raw/cleaned PoB item text, optional metadata overrides.
 * @returns Updated {@link PobBuildDocument} and the newly inserted {@link PobBuildItem}.
 */
export function equipItemOnBuildDocument(
  doc: PobBuildDocument,
  options: {
    slot: string;
    pobItemText: string;
    name?: string;
    baseType?: string;
    rarity?: string;
    itemClass?: string;
    nowMs?: number;
  },
): { doc: PobBuildDocument; item: PobBuildItem } {
  const nowMs = options.nowMs ?? Date.now();
  const nextId = doc.items.reduce((max, it) => Math.max(max, it.id), 0) + 1;
  const parsed = parsePoE2Item(options.pobItemText);

  const newItem: PobBuildItem = {
    id: nextId,
    rawText: options.pobItemText.trim(),
    name: options.name ?? parsed?.name ?? 'Equipped Item',
    baseType: options.baseType ?? parsed?.baseType ?? '',
    rarity: options.rarity ?? parsed?.rarity ?? 'Rare',
    itemClass: options.itemClass ?? parsed?.itemClass,
  };

  const nextItems = [...doc.items, newItem];
  const hasActiveSet = doc.itemSets.some((s) => s.id === doc.activeItemSetId);
  const nextItemSets = hasActiveSet
    ? doc.itemSets.map((set) =>
        set.id === doc.activeItemSetId
          ? { ...set, slots: { ...set.slots, [options.slot]: nextId } }
          : set,
      )
    : [
        ...doc.itemSets,
        { id: doc.activeItemSetId, title: 'Default', slots: { [options.slot]: nextId } },
      ];

  return {
    item: newItem,
    doc: {
      ...doc,
      items: nextItems,
      itemSets: nextItemSets,
      updatedAtMs: nowMs,
    },
  };
}
