export type ItemRarity =
  | 'Normal'
  | 'Magic'
  | 'Rare'
  | 'Unique'
  | 'Currency'
  | 'Gem'
  | 'Quest'
  | 'Unknown';

export type ModOrigin =
  | 'implicit'
  | 'explicit'
  | 'enchant'
  | 'rune'
  | 'fractured'
  | 'desecrated'
  | 'crafted';

export type AffixType = 'prefix' | 'suffix' | 'implicit' | 'enchant' | 'rune' | 'unknown';

export interface ModValueRange {
  value: number;
  min?: number;
  max?: number;
}

export interface ParsedMod {
  id: string;
  rawText: string;
  /** Cleaned display text without inline (min-max) roll brackets */
  displayText: string;
  /** Normalized pattern with numbers replaced by #, e.g. "#% increased Physical Damage" */
  template: string;
  origin: ModOrigin;
  affixType: AffixType;
  affixName?: string;
  tier?: number;
  tags: string[];
  values: ModValueRange[];
}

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

export interface DefenceMetrics {
  armour?: number;
  evasion?: number;
  energyShield?: number;
  blockChance?: number;
  spirit?: number;
}

export interface WaystoneMetrics {
  tier?: number;
  waystoneDropChance?: number;
  itemRarity?: number;
  itemQuantity?: number;
  packSize?: number;
  revivesAvailable?: number;
}

export interface ItemRequirements {
  level?: number;
  str?: number;
  dex?: number;
  int?: number;
}

export interface ParsedItem {
  rawText: string;
  isAdvancedCopy: boolean;
  itemClass: string;
  rarity: ItemRarity;
  /** Item name (for Rare/Unique) or full title (for Normal/Magic/Currency/Gem) */
  name: string;
  /** Base item type (e.g. "Dualstring Bow", "Gold Ring", "Divine Orb") */
  baseType: string;
  itemLevel?: number;
  areaLevel?: number;
  gemLevel?: number;
  quality?: number;
  stackSize?: number;
  maxStackSize?: number;
  socketsCount?: number;
  corrupted: boolean;
  mirrored: boolean;
  unidentified: boolean;
  requirements: ItemRequirements;
  weapon?: WeaponMetrics;
  defences?: DefenceMetrics;
  waystone?: WaystoneMetrics;
  mods: ParsedMod[];
  parseWarnings: string[];
}
