/**
 * Data model of a parsed PoE 2 item tooltip, shared by the parser, the market services, and the
 * Price Check UI.
 *
 * @module
 */
/** Rarity line of a PoE 2 item tooltip (`Rarity: Rare`), plus `Unknown` when it could not be read. */
export type ItemRarity =
  | 'Normal'
  | 'Magic'
  | 'Rare'
  | 'Unique'
  | 'Currency'
  | 'Gem'
  | 'Quest'
  | 'Unknown';

/** Where a modifier comes from, as marked in the tooltip (`(implicit)`, `(rune)`, `(fractured)`, ...). */
export type ModOrigin =
  | 'implicit'
  | 'explicit'
  | 'enchant'
  | 'rune'
  | 'fractured'
  | 'desecrated'
  | 'crafted';

/** Affix slot of a modifier; prefix/suffix are only known from an advanced (`Ctrl+Alt+C`) copy. */
export type AffixType = 'prefix' | 'suffix' | 'implicit' | 'enchant' | 'rune' | 'unknown';

/** One numeric roll of a modifier, with its possible range when the advanced copy includes it. */
export interface ModValueRange {
  /** Rolled value. */
  value: number;
  /** Lowest possible roll for this tier. */
  min?: number;
  /** Highest possible roll for this tier. */
  max?: number;
}

/** One modifier line of a parsed item. */
export interface ParsedMod {
  /** Stable ID within the item (`mod_<n>` in reading order), used to key Trade2 stat matches. */
  id: string;
  /** Line exactly as copied from the game. */
  rawText: string;
  /** Cleaned display text without inline (min-max) roll brackets */
  displayText: string;
  /** Normalized pattern with numbers replaced by #, e.g. "#% increased Physical Damage" */
  template: string;
  /** Where the modifier comes from. */
  origin: ModOrigin;
  /** Prefix, suffix, or other slot. */
  affixType: AffixType;
  /** Affix name from the advanced copy, for example `Tyrannical`. */
  affixName?: string;
  /** Affix tier from the advanced copy (1 is best). */
  tier?: number;
  /** Mod tags from the advanced copy, for example `physical`, `attack`. */
  tags: string[];
  /** Numeric rolls in reading order. */
  values: ModValueRange[];
}

/** Weapon damage lines and the DPS computed from them. */
export interface WeaponMetrics {
  physicalMin?: number;
  physicalMax?: number;
  elementalMin?: number;
  elementalMax?: number;
  chaosMin?: number;
  chaosMax?: number;
  critChance?: number;
  attacksPerSecond?: number;
  physicalDps?: number;
  elementalDps?: number;
  chaosDps?: number;
  totalDps?: number;
}

/** Defence lines of armour pieces and shields. */
export interface DefenceMetrics {
  armour?: number;
  evasion?: number;
  energyShield?: number;
  blockChance?: number;
  spirit?: number;
}

/** Waystone (map) properties. */
export interface WaystoneMetrics {
  tier?: number;
  waystoneDropChance?: number;
  itemRarity?: number;
  itemQuantity?: number;
  packSize?: number;
  revivesAvailable?: number;
}

/** Level and attribute requirements. */
export interface ItemRequirements {
  level?: number;
  str?: number;
  dex?: number;
  int?: number;
}

/**
 * Structured view of a PoE 2 item tooltip, produced by {@link parsePoE2Item} from the text the
 * game copies with `Ctrl+C` (standard) or `Ctrl+Alt+C` (advanced, includes affix tiers).
 */
export interface ParsedItem {
  /** Original clipboard text. */
  rawText: string;
  /** `true` when the text came from `Ctrl+Alt+C` and includes affix names and tiers. */
  isAdvancedCopy: boolean;
  /** `Item Class:` line, for example `Bows` or `Stackable Currency`. */
  itemClass: string;
  /** Rarity. */
  rarity: ItemRarity;
  /** Item name (for Rare/Unique) or full title (for Normal/Magic/Currency/Gem) */
  name: string;
  /** Base item type (e.g. "Dualstring Bow", "Gold Ring", "Divine Orb") */
  baseType: string;
  /** Item level. */
  itemLevel?: number;
  /** Area level (waystones and some currency). */
  areaLevel?: number;
  /** Gem level. */
  gemLevel?: number;
  /** Quality percentage. */
  quality?: number;
  /** Current stack size of stackable items. */
  stackSize?: number;
  /** Maximum stack size. */
  maxStackSize?: number;
  /** Number of rune sockets. */
  socketsCount?: number;
  /** Whether the item is corrupted. */
  corrupted: boolean;
  /** Whether the item is mirrored. */
  mirrored: boolean;
  /** Whether the item is unidentified. */
  unidentified: boolean;
  /** Requirements block. */
  requirements: ItemRequirements;
  /** Weapon stats, for weapons. */
  weapon?: WeaponMetrics;
  /** Defence stats, for armour. */
  defences?: DefenceMetrics;
  /** Waystone stats, for waystones. */
  waystone?: WaystoneMetrics;
  /** Every modifier line, implicits first. */
  mods: ParsedMod[];
  /** Lines the parser could not interpret; empty for a clean parse. */
  parseWarnings: string[];
}
