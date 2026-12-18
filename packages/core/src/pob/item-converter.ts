/**
 * Converts in-game PoE 2 clipboard item tooltips (`Ctrl+C` / `Ctrl+Alt+C`) into clean
 * Path of Building `<Item>` text blocks, infers candidate PoE 2 equipment slots, and
 * applies item equips cleanly onto a {@link PobBuildDocument}.
 *
 * @module
 */
import { parsePoE2Item } from '../item-parser/parser.js';
import type { ParsedItem } from '../types/item.js';
import type { PobBuildDocument, PobBuildItem } from './types.js';

const ADVANCED_HEADER_LINE_RE =
  /^\{\s*(?:Prefix|Suffix|Implicit|Enchant|Rune|Corrupted Implicit|Master Crafted|Fractured|Desecrated)?\s*Modifier\b.*\}$/i;
const INLINE_ROLL_RANGE_RE = /([+-]?\d+(?:\.\d+)?)\([+-]?\d+(?:\.\d+)?-[+-]?\d+(?:\.\d+)?\)/g;
const AUGMENTED_PAREN_RE = /\s*\(augmented\)/gi;
const REMINDER_LINE_RE = /^\([^)]+\)$/;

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
