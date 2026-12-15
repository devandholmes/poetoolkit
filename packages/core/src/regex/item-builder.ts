/**
 * The 3-step Item & Stat regex builder: pick bases, pick stats (with minimum rolls), and compile
 * a search expression that fits PoE 2's 250-character limit.
 *
 * @module
 */
import {
  buildMinNumberRegex,
  POE2_REGEX_MAX_LENGTH,
  type CompiledRegexResult,
} from './compiler.js';

/** Equipment slot family used to group base items and recommend stats in the regex builder. */
export type ItemSlotGroup =
  | 'sceptre'
  | 'boots'
  | 'bow'
  | 'weapon'
  | 'caster'
  | 'jewellery'
  | 'armour'
  | 'waystone'
  | 'tablet'
  | 'salvage'
  | 'all';

/** A base item (or a whole slot such as "Any Boots") selectable in step 1 of the regex builder. */
export interface PoE2BaseItemEntry {
  /** Display name, for example `Dualstring Bow` or `Any Boots`. */
  name: string;
  /** Slot family. */
  slot: ItemSlotGroup;
  /** Compact PoE 2 search fragment for matching this base item or slot */
  pattern: string;
  /** True for broad equipment slot filters like "Any Boots" or "Any Sceptre" */
  isSlotFilter?: boolean;
  /** Optional helper text shown next to the entry. */
  hint?: string;
}

/** A stat selectable in step 2 of the regex builder, with the search pattern that matches it. */
export interface StatFilterOption {
  /** Stable ID stored in presets. */
  id: string;
  /** Display label. */
  label: string;
  /** Group heading in the stat picker. */
  group: string;
  /** Tooltip text. */
  description: string;
  /** Which item slots prioritize this stat in "Recommended Stats" */
  slots: ItemSlotGroup[];
  /** Compact PoE 2 regex when no minimum roll value is specified */
  pattern: string;
  /** Whether the user can optionally type a Min >= roll number */
  supportsMin?: boolean;
  /** Placeholder of the minimum-value input. */
  minPlaceholder?: string;
  /** Unit shown after the minimum-value input (for example `%`). */
  minUnit?: string;
  /** Max range hint passed to buildMinNumberRegex */
  maxNumber?: number;
  /** Builds a compact numeric threshold regex given `minRegex` (e.g. `([23][5-9]|3\d)`) */
  buildNumericPattern?: (minRegex: string) => string;
  /** Whether picking the stat includes or excludes matching items by default. */
  defaultIntent: 'include' | 'exclude';
}

/** A stat chosen in the builder, with an optional minimum roll and include/exclude intent. */
export interface SelectedStatRule {
  /** ID of a {@link StatFilterOption}. */
  statId: string;
  /** Minimum roll; compiled with {@link buildMinNumberRegex}. */
  minValue?: number;
  /** Whether matching items are kept or filtered out. */
  intent: 'include' | 'exclude';
}

/** Inputs of {@link compileItemSearchRegex}. */
export interface ItemRegexBuildInput {
  /** Selected base item names or slot names (combined with OR inside one block) */
  baseItems: string[];
  /** Selected stats with optional >= minValue and include/exclude intent */
  selectedStats: SelectedStatRule[];
  /** Optional freeform extra include keywords */
  customIncludes?: string[];
  /** Optional freeform extra exclude keywords */
  customExcludes?: string[];
  /** How included stats combine: AND (item must have all selected stats) vs OR (any stat) */
  includeMode?: 'and' | 'or';
}

/** Bundled catalog of PoE 2 base items and slot filters for the builder's base picker. */
export const POE2_BASE_ITEMS_CATALOG: PoE2BaseItemEntry[] = [
  // ---- Broad Equipment Slot Filters ----
  { name: 'Any Boots', slot: 'boots', pattern: 'boots|greaves|shoes|slippers|sandals|leggings|sabatons', isSlotFilter: true, hint: 'All boot bases' },
  { name: 'Any Sceptre', slot: 'sceptre', pattern: 'sceptre', isSlotFilter: true, hint: 'Minion & Spirit sceptres' },
  { name: 'Any Bow', slot: 'bow', pattern: 'bow', isSlotFilter: true, hint: 'All bow bases' },
  { name: 'Any Crossbow', slot: 'bow', pattern: 'crossbow', isSlotFilter: true, hint: 'All crossbow bases' },
  { name: 'Any Quarterstaff', slot: 'weapon', pattern: 'quarterstaff', isSlotFilter: true, hint: 'Monk / quarterstaff bases' },
  { name: 'Any Wand', slot: 'caster', pattern: 'wand', isSlotFilter: true, hint: 'All caster wands' },
  { name: 'Any Staff', slot: 'caster', pattern: 'staff', isSlotFilter: true, hint: 'Two-hand caster staves' },
  { name: 'Any Focus', slot: 'caster', pattern: 'focus', isSlotFilter: true, hint: 'Off-hand caster focuses' },
  { name: 'Any Amulet', slot: 'jewellery', pattern: 'amulet', isSlotFilter: true, hint: 'All amulet bases' },
  { name: 'Any Ring', slot: 'jewellery', pattern: 'ring', isSlotFilter: true, hint: 'All ring bases' },
  { name: 'Any Belt', slot: 'jewellery', pattern: 'belt', isSlotFilter: true, hint: 'All belt bases' },
  { name: 'Any Helmet', slot: 'armour', pattern: 'helm|hood|circlet|crown|mask|cap|tiara|visor', isSlotFilter: true, hint: 'All helmet bases' },
  { name: 'Any Body Armour', slot: 'armour', pattern: 'armour|robe|vest|coat|plate|cuirass|garb|brigandine|mantle|tunic|jacket|raiment', isSlotFilter: true, hint: 'All chest bases' },
  { name: 'Any Gloves', slot: 'armour', pattern: 'gloves|gauntlets|mitts|wraps|bracers|cuffs', isSlotFilter: true, hint: 'All glove bases' },
  { name: 'Any Quiver', slot: 'bow', pattern: 'quiver', isSlotFilter: true, hint: 'All quiver bases' },
  { name: 'Any Shield / Buckler', slot: 'armour', pattern: 'shield|buckler|targe', isSlotFilter: true, hint: 'All shields & bucklers' },
  { name: 'Waystone', slot: 'waystone', pattern: 'waystone', isSlotFilter: true, hint: 'Endgame Atlas Waystones' },
  { name: 'Precursor Tablet', slot: 'tablet', pattern: 'precursor', isSlotFilter: true, hint: 'Atlas Tower Tablets' },

  // ---- High-Demand Specific PoE 2 Base Items ----
  { name: 'Rattling Sceptre', slot: 'sceptre', pattern: 'rattling sceptre', hint: 'Grants Skeletal Warrior + Spirit' },
  { name: 'Omen Sceptre', slot: 'sceptre', pattern: 'omen sceptre', hint: 'Grants Malice aura + Spirit' },
  { name: 'Stoic Sceptre', slot: 'sceptre', pattern: 'stoic sceptre', hint: 'Grants Discipline aura + Spirit' },
  { name: 'Shrine Sceptre', slot: 'sceptre', pattern: 'shrine sceptre', hint: 'Grants Purity aura + Spirit' },
  { name: 'Ochre Sceptre', slot: 'sceptre', pattern: 'ochre sceptre', hint: 'Sceptre base' },

  { name: 'Dualstring Bow', slot: 'bow', pattern: 'dualstring bow', hint: 'Implicit: +1 Arrow' },
  { name: 'Zealot Bow', slot: 'bow', pattern: 'zealot bow', hint: 'High physical bow base' },
  { name: 'Cultist Bow', slot: 'bow', pattern: 'cultist bow', hint: 'Chaos damage bow base' },
  { name: 'Composite Bow', slot: 'bow', pattern: 'composite bow', hint: 'Early/mid bow base' },
  { name: 'Warden Bow', slot: 'bow', pattern: 'warden bow', hint: 'High base physical bow' },
  { name: 'Bombard Crossbow', slot: 'bow', pattern: 'bombard crossbow', hint: 'Implicit: +1 Grenade' },
  { name: 'Dyad Crossbow', slot: 'bow', pattern: 'dyad crossbow', hint: 'Implicit: +1 Bolt loaded' },
  { name: 'Forlorn Crossbow', slot: 'bow', pattern: 'forlorn crossbow', hint: 'High physical crossbow' },

  { name: 'Attuned Wand', slot: 'caster', pattern: 'attuned wand', hint: 'Mana Drain / Spell wand' },
  { name: 'Siphoning Wand', slot: 'caster', pattern: 'siphoning wand', hint: 'Power Siphon wand' },
  { name: 'Volatile Wand', slot: 'caster', pattern: 'volatile wand', hint: 'Volatile Dead wand' },
  { name: 'Withered Wand', slot: 'caster', pattern: 'withered wand', hint: 'Chaos Bolt wand' },
  { name: 'Chiming Staff', slot: 'caster', pattern: 'chiming staff', hint: 'Sigil of Power staff' },
  { name: 'Gelid Staff', slot: 'caster', pattern: 'gelid staff', hint: 'Cold spell staff' },
  { name: 'Voltaic Staff', slot: 'caster', pattern: 'voltaic staff', hint: 'Lightning spell staff' },
  { name: 'Pyrophyte Staff', slot: 'caster', pattern: 'pyrophyte staff', hint: 'Fire spell staff' },

  { name: 'Gothic Quarterstaff', slot: 'weapon', pattern: 'gothic quarterstaff', hint: 'High crit quarterstaff' },
  { name: 'Crescent Quarterstaff', slot: 'weapon', pattern: 'crescent quarterstaff', hint: 'High physical quarterstaff' },
  { name: 'Slicing Quarterstaff', slot: 'weapon', pattern: 'slicing quarterstaff', hint: 'High physical quarterstaff' },
  { name: 'Crackling Quarterstaff', slot: 'weapon', pattern: 'crackling quarterstaff', hint: 'Lightning quarterstaff' },

  { name: 'Stellar Amulet', slot: 'jewellery', pattern: 'stellar amulet', hint: 'Implicit: +All Attributes (Astramentis chance)' },
  { name: 'Solar Amulet', slot: 'jewellery', pattern: 'solar amulet', hint: 'Implicit: +Spirit' },
  { name: 'Gold Amulet', slot: 'jewellery', pattern: 'gold amulet', hint: 'Implicit: Item Rarity' },
  { name: 'Amber Amulet', slot: 'jewellery', pattern: 'amber amulet', hint: 'Implicit: Strength' },
  { name: 'Jade Amulet', slot: 'jewellery', pattern: 'jade amulet', hint: 'Implicit: Dexterity' },
  { name: 'Lapis Amulet', slot: 'jewellery', pattern: 'lapis amulet', hint: 'Implicit: Intelligence' },

  { name: 'Breach Ring', slot: 'jewellery', pattern: 'breach ring', hint: '50% max Catalyst quality' },
  { name: 'Amethyst Ring', slot: 'jewellery', pattern: 'amethyst ring', hint: 'Implicit: Chaos Resistance' },
  { name: 'Prismatic Ring', slot: 'jewellery', pattern: 'prismatic ring', hint: 'Implicit: All Elemental Res' },
  { name: 'Sapphire Ring', slot: 'jewellery', pattern: 'sapphire ring', hint: 'Implicit: Cold Res (Dream Fragments chance)' },
  { name: 'Ruby Ring', slot: 'jewellery', pattern: 'ruby ring', hint: 'Implicit: Fire Resistance' },
  { name: 'Topaz Ring', slot: 'jewellery', pattern: 'topaz ring', hint: 'Implicit: Lightning Resistance' },
  { name: 'Gold Ring', slot: 'jewellery', pattern: 'gold ring', hint: 'Implicit: Item Rarity' },

  { name: 'Heavy Belt', slot: 'jewellery', pattern: 'heavy belt', hint: 'Implicit: Strength (Headhunter chance)' },
  { name: 'Utility Belt', slot: 'jewellery', pattern: 'utility belt', hint: 'Implicit: Instant Flask Recovery' },
  { name: 'Fine Belt', slot: 'jewellery', pattern: 'fine belt', hint: 'Implicit: Flask Charges' },
  { name: 'Ornate Belt', slot: 'jewellery', pattern: 'ornate belt', hint: 'Implicit: Reduced Charm Charges' },
];

/** Bundled catalog of stat filters with their compact search patterns. */
export const POE2_ITEM_STATS_CATALOG: StatFilterOption[] = [
  // ---- Movement & Boots ----
  {
    id: 'stat-move-speed',
    label: 'Movement Speed',
    group: 'Boots & Speed',
    description: '% increased Movement Speed',
    slots: ['boots'],
    pattern: 'movement speed',
    supportsMin: true,
    minPlaceholder: '25',
    minUnit: '%',
    maxNumber: 45,
    buildNumericPattern: (minRe) => `${minRe}%.*mov`,
    defaultIntent: 'include',
  },

  // ---- Sceptre & Minion ----
  {
    id: 'stat-spirit',
    label: 'Spirit (Base or +Flat)',
    group: 'Spirit & Minions',
    description: 'Spirit on Sceptres, Body Armours, and Amulets',
    slots: ['sceptre', 'jewellery', 'armour'],
    pattern: 'spirit',
    supportsMin: true,
    minPlaceholder: '120',
    maxNumber: 299,
    buildNumericPattern: (minRe) => `spirit: ${minRe}|\\+${minRe} to spirit`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-minion-skills',
    label: '+Level of Minion Skills',
    group: 'Spirit & Minions',
    description: '+ to Level of all Minion Skills',
    slots: ['sceptre', 'armour', 'jewellery'],
    pattern: 'level of all minion',
    supportsMin: true,
    minPlaceholder: '2',
    maxNumber: 9,
    buildNumericPattern: (minRe) => `\\+${minRe} to level of all minion`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-allies-damage',
    label: 'Allies Deal % Damage',
    group: 'Spirit & Minions',
    description: 'Allies in your Presence deal % increased Damage',
    slots: ['sceptre'],
    pattern: 'allies.*deal',
    supportsMin: true,
    minPlaceholder: '30',
    minUnit: '%',
    maxNumber: 120,
    buildNumericPattern: (minRe) => `allies.*${minRe}%.*damage`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-allies-speed',
    label: 'Allies Attack / Cast Speed',
    group: 'Spirit & Minions',
    description: 'Allies in your Presence have % increased Attack/Cast Speed',
    slots: ['sceptre'],
    pattern: 'allies.*speed',
    defaultIntent: 'include',
  },

  // ---- Skill Levels ----
  {
    id: 'stat-all-skills',
    label: '+Level of Any Skills',
    group: 'Skill Levels',
    description: 'Matches any + to Level of Skills modifier',
    slots: ['sceptre', 'caster', 'bow', 'weapon', 'jewellery', 'armour'],
    pattern: 'to level of',
    supportsMin: true,
    minPlaceholder: '2',
    maxNumber: 9,
    buildNumericPattern: (minRe) => `\\+${minRe} to level of`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-spell-skills',
    label: '+Level of Spell Skills',
    group: 'Skill Levels',
    description: '+ to Level of all Spell / Fire / Cold / Lightning / Chaos Skills',
    slots: ['caster', 'jewellery'],
    pattern: 'level of all (spell|fire|cold|lightning|chaos)',
    supportsMin: true,
    minPlaceholder: '3',
    maxNumber: 9,
    buildNumericPattern: (minRe) => `\\+${minRe} to level of all (spell|fire|cold|lightning|chaos)`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-proj-skills',
    label: '+Level of Projectile Skills',
    group: 'Skill Levels',
    description: '+ to Level of all Projectile Skills (Bows, Crossbows, Quivers, Amulets)',
    slots: ['bow', 'jewellery'],
    pattern: 'level of all proj',
    supportsMin: true,
    minPlaceholder: '2',
    maxNumber: 9,
    buildNumericPattern: (minRe) => `\\+${minRe} to level of all proj`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-melee-skills',
    label: '+Level of Melee Skills',
    group: 'Skill Levels',
    description: '+ to Level of all Melee Skills (Quarterstaves, Weapons, Gloves, Amulets)',
    slots: ['weapon', 'armour', 'jewellery'],
    pattern: 'level of all melee',
    supportsMin: true,
    minPlaceholder: '2',
    maxNumber: 9,
    buildNumericPattern: (minRe) => `\\+${minRe} to level of all melee`,
    defaultIntent: 'include',
  },

  // ---- Life, Mana, ES & Resistances ----
  {
    id: 'stat-max-life',
    label: 'Maximum Life',
    group: 'Life, ES & Resistances',
    description: '+ to Maximum Life',
    slots: ['boots', 'armour', 'jewellery'],
    pattern: 'maximum life',
    supportsMin: true,
    minPlaceholder: '80',
    maxNumber: 250,
    buildNumericPattern: (minRe) => `\\+${minRe} to maximum life`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-max-es',
    label: 'Energy Shield',
    group: 'Life, ES & Resistances',
    description: 'Flat or % increased Energy Shield',
    slots: ['armour', 'boots', 'caster', 'jewellery'],
    pattern: 'energy shield',
    supportsMin: true,
    minPlaceholder: '100',
    maxNumber: 299,
    buildNumericPattern: (minRe) => `${minRe}.*energy shield|energy shield: ${minRe}`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-max-mana',
    label: 'Maximum Mana',
    group: 'Life, ES & Resistances',
    description: '+ to Maximum Mana',
    slots: ['caster', 'jewellery', 'armour', 'boots'],
    pattern: 'maximum mana',
    supportsMin: true,
    minPlaceholder: '80',
    maxNumber: 250,
    buildNumericPattern: (minRe) => `\\+${minRe} to maximum mana`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-all-ele-res',
    label: 'All Elemental Resistances',
    group: 'Life, ES & Resistances',
    description: '+% to all Elemental Resistances',
    slots: ['boots', 'armour', 'jewellery'],
    pattern: 'all elem',
    supportsMin: true,
    minPlaceholder: '10',
    minUnit: '%',
    maxNumber: 45,
    buildNumericPattern: (minRe) => `\\+${minRe}% to all elem`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-any-ele-res',
    label: 'Fire / Cold / Lightning Res',
    group: 'Life, ES & Resistances',
    description: 'Any single Elemental Resistance roll',
    slots: ['boots', 'armour', 'jewellery'],
    pattern: '(fire|cold|lightning) res',
    supportsMin: true,
    minPlaceholder: '30',
    minUnit: '%',
    maxNumber: 60,
    buildNumericPattern: (minRe) => `\\+${minRe}% to (fire|cold|lightning) res`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-chaos-res',
    label: 'Chaos Resistance',
    group: 'Life, ES & Resistances',
    description: '+% to Chaos Resistance',
    slots: ['boots', 'armour', 'jewellery'],
    pattern: 'chaos res',
    supportsMin: true,
    minPlaceholder: '15',
    minUnit: '%',
    maxNumber: 50,
    buildNumericPattern: (minRe) => `\\+${minRe}% to chaos res`,
    defaultIntent: 'include',
  },

  // ---- Attack & Weapon Damage ----
  {
    id: 'stat-inc-phys',
    label: '% Increased Physical Damage',
    group: 'Weapons & Attacks',
    description: '% increased Physical Damage on weapons',
    slots: ['bow', 'weapon'],
    pattern: 'increased physical damage',
    supportsMin: true,
    minPlaceholder: '100',
    minUnit: '%',
    maxNumber: 250,
    buildNumericPattern: (minRe) => `${minRe}% increased phys`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-flat-phys',
    label: 'Adds Physical Damage',
    group: 'Weapons & Attacks',
    description: 'Adds # to # Physical Damage',
    slots: ['bow', 'weapon', 'jewellery', 'armour'],
    pattern: 'adds .* physical damage',
    defaultIntent: 'include',
  },
  {
    id: 'stat-flat-ele',
    label: 'Adds Elemental Damage',
    group: 'Weapons & Attacks',
    description: 'Adds Fire, Cold, or Lightning Damage',
    slots: ['bow', 'weapon', 'jewellery', 'armour'],
    pattern: 'adds .* (fire|cold|lightning) damage',
    defaultIntent: 'include',
  },
  {
    id: 'stat-attack-speed',
    label: 'Attack Speed',
    group: 'Weapons & Attacks',
    description: '% increased Attack Speed',
    slots: ['bow', 'weapon', 'armour'],
    pattern: 'attack speed',
    supportsMin: true,
    minPlaceholder: '15',
    minUnit: '%',
    maxNumber: 40,
    buildNumericPattern: (minRe) => `${minRe}%.*attack speed`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-crit-chance',
    label: 'Critical Hit Chance',
    group: 'Weapons & Attacks',
    description: 'Increased Critical Hit Chance',
    slots: ['bow', 'weapon', 'caster', 'jewellery'],
    pattern: 'critical hit chance',
    defaultIntent: 'include',
  },
  {
    id: 'stat-crit-bonus',
    label: 'Critical Damage Bonus',
    group: 'Weapons & Attacks',
    description: '+% to Critical Damage Bonus',
    slots: ['bow', 'weapon', 'caster', 'jewellery'],
    pattern: 'critical damage bonus',
    defaultIntent: 'include',
  },

  // ---- Caster Stats ----
  {
    id: 'stat-spell-damage',
    label: 'Spell / Elemental Damage',
    group: 'Caster & Spells',
    description: '% increased Spell, Fire, Cold, Lightning, or Chaos Damage',
    slots: ['caster', 'jewellery'],
    pattern: '(spell|fire|cold|lightning|chaos) damage',
    supportsMin: true,
    minPlaceholder: '60',
    minUnit: '%',
    maxNumber: 200,
    buildNumericPattern: (minRe) => `${minRe}% increased (spell|fire|cold|lightning|chaos) damage`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-cast-speed',
    label: 'Cast Speed',
    group: 'Caster & Spells',
    description: '% increased Cast Speed',
    slots: ['caster', 'jewellery'],
    pattern: 'cast speed',
    supportsMin: true,
    minPlaceholder: '15',
    minUnit: '%',
    maxNumber: 45,
    buildNumericPattern: (minRe) => `${minRe}%.*cast speed`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-extra-damage',
    label: 'Gain % as Extra Damage',
    group: 'Caster & Spells',
    description: 'Gain % of Damage as Extra Fire/Cold/Lightning/Chaos',
    slots: ['caster', 'weapon', 'bow'],
    pattern: 'as extra',
    defaultIntent: 'include',
  },

  // ---- Attributes, MF & Vendor Salvage ----
  {
    id: 'stat-attributes',
    label: 'Attributes (Str / Dex / Int)',
    group: 'Attributes, Rarity & Salvage',
    description: '+ to Strength, Dexterity, Intelligence, or all Attributes',
    slots: ['jewellery', 'armour', 'sceptre', 'boots'],
    pattern: 'to (all attributes|strength|dexterity|intelligence)',
    supportsMin: true,
    minPlaceholder: '20',
    maxNumber: 80,
    buildNumericPattern: (minRe) => `\\+${minRe} to (all attributes|strength|dexterity|intelligence)`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-rarity',
    label: 'Rarity of Items Found',
    group: 'Attributes, Rarity & Salvage',
    description: '% increased Rarity of Items found',
    slots: ['jewellery', 'armour', 'boots', 'waystone', 'tablet'],
    pattern: 'rarity of items',
    supportsMin: true,
    minPlaceholder: '20',
    minUnit: '%',
    maxNumber: 150,
    buildNumericPattern: (minRe) => `${minRe}%.*rarity of items`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-salvage-sockets',
    label: 'Socketed (Artificer Salvage)',
    group: 'Attributes, Rarity & Salvage',
    description: 'Items with Rune sockets for Artificer Shards',
    slots: ['salvage', 'armour', 'weapon', 'bow', 'boots'],
    pattern: 'sockets:',
    defaultIntent: 'include',
  },
  {
    id: 'stat-salvage-quality',
    label: 'Quality / Superior (Salvage)',
    group: 'Attributes, Rarity & Salvage',
    description: 'Quality items to salvage for Whetstones / Scraps / Etchers',
    slots: ['salvage', 'armour', 'weapon', 'bow', 'sceptre', 'caster'],
    pattern: 'quality:',
    defaultIntent: 'include',
  },
  {
    id: 'stat-corrupted',
    label: 'Corrupted',
    group: 'Attributes, Rarity & Salvage',
    description: 'Include or exclude Corrupted items',
    slots: ['waystone', 'armour', 'jewellery', 'weapon'],
    pattern: 'corrup',
    defaultIntent: 'exclude',
  },

  // ---- Waystones & Tablets ----
  {
    id: 'stat-ws-tier',
    label: 'Waystone Tier',
    group: 'Waystones & Tablets',
    description: 'Match Waystone Tier >= N (e.g. 15)',
    slots: ['waystone'],
    pattern: 'tier: 1[56]',
    supportsMin: true,
    minPlaceholder: '15',
    maxNumber: 16,
    buildNumericPattern: (minRe) => `tier: ${minRe}`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-ws-rarity',
    label: 'Waystone Item Rarity',
    group: 'Waystones & Tablets',
    description: 'Waystone explicit Item Rarity >= %',
    slots: ['waystone'],
    pattern: 'ity: \\+([89]\\d|\\d{3})%',
    supportsMin: true,
    minPlaceholder: '80',
    minUnit: '%',
    maxNumber: 250,
    buildNumericPattern: (minRe) => `ity: \\+${minRe}%`,
    defaultIntent: 'include',
  },
  {
    id: 'stat-ws-pack',
    label: 'Monster Pack Size',
    group: 'Waystones & Tablets',
    description: 'Increased Monster Pack Size',
    slots: ['waystone', 'tablet'],
    pattern: 'pack s',
    defaultIntent: 'include',
  },
  {
    id: 'stat-ws-burning',
    label: 'Burning Ground',
    group: 'Waystones & Tablets',
    description: 'Exclude Burning Ground patches',
    slots: ['waystone'],
    pattern: 'rning g',
    defaultIntent: 'exclude',
  },
  {
    id: 'stat-ws-temp-chains',
    label: 'Temporal Chains',
    group: 'Waystones & Tablets',
    description: 'Exclude Temporal Chains curse',
    slots: ['waystone'],
    pattern: 'mporal',
    defaultIntent: 'exclude',
  },
  {
    id: 'stat-ws-extra-chaos',
    label: 'Extra Chaos Damage',
    group: 'Waystones & Tablets',
    description: 'Exclude Monsters deal Extra Chaos Damage',
    slots: ['waystone'],
    pattern: 'a chaos',
    defaultIntent: 'exclude',
  },
  {
    id: 'stat-ws-ele-pen',
    label: 'Penetrate Elemental Res',
    group: 'Waystones & Tablets',
    description: 'Exclude Monster Damage Penetrates Elemental Res',
    slots: ['waystone'],
    pattern: 'penetr',
    defaultIntent: 'exclude',
  },
  {
    id: 'stat-ws-minus-max',
    label: '-Max Resistances',
    group: 'Waystones & Tablets',
    description: 'Exclude Players have -% to Maximum Resistances',
    slots: ['waystone'],
    pattern: 'um res',
    defaultIntent: 'exclude',
  },
  {
    id: 'stat-ws-less-recovery',
    label: 'Less Life/ES Recovery',
    group: 'Waystones & Tablets',
    description: 'Exclude Less Recovery Rate of Life & ES',
    slots: ['waystone'],
    pattern: 'very r',
    defaultIntent: 'exclude',
  },
  {
    id: 'stat-tab-quantity',
    label: 'Item Quantity (Tablet)',
    group: 'Waystones & Tablets',
    description: 'Increased Quantity of Items in Maps',
    slots: ['tablet'],
    pattern: 'quant',
    defaultIntent: 'include',
  },
  {
    id: 'stat-tab-breach',
    label: 'Breach / Ritual / Delirium',
    group: 'Waystones & Tablets',
    description: 'Breach, Ritual, or Delirium Tablets',
    slots: ['tablet'],
    pattern: 'breach|ritual|delir',
    defaultIntent: 'include',
  },
];

/**
 * Infers the equipment slot group for ANY PoE 2 base item name (including all ~3,500
 * bases from GGG's `/api/trade2/data/items`) so stats automatically prioritize cleanly.
 */
export function inferSlotFromBaseName(baseName: string): ItemSlotGroup {
  const lower = baseName.trim().toLowerCase();
  if (!lower) return 'all';

  const exact = POE2_BASE_ITEMS_CATALOG.find((b) => b.name.toLowerCase() === lower);
  if (exact) return exact.slot;

  if (lower.includes('sceptre')) return 'sceptre';
  if (/\b(boots|greaves|shoes|slippers|sandals|leggings|sabatons)\b/.test(lower)) return 'boots';
  if (/\b(bow|crossbow|quiver)s?\b/.test(lower)) return 'bow';
  if (/\b(wand|staff|focus)e?s?\b/.test(lower) && !lower.includes('quarterstaff')) return 'caster';
  if (/\b(quarterstaff|mace|hammer|maul|sword|axe|spear|flail|claw|dagger|club)s?\b/.test(lower)) {
    return 'weapon';
  }
  if (/\b(amulet|ring|belt|charm)s?\b/.test(lower)) return 'jewellery';
  if (lower.includes('waystone')) return 'waystone';
  if (lower.includes('tablet') || lower.includes('precursor')) return 'tablet';
  if (/(helm|hood|circlet|crown|mask|cap|tiara|visor|armour|robe|vest|coat|plate|cuirass|garb|mantle|tunic|jacket|raiment|gloves|gauntlets|mitts|wraps|bracers|cuffs|shield|buckler|targe)/.test(lower)) {
    return 'armour';
  }
  return 'all';
}

/**
 * Searches curated PoE 2 slots/bases plus any live official base names loaded from
 * GGG's `/api/trade2/data/items` registry.
 */
export function searchPoE2BaseItems(
  query: string,
  extraOfficialBases: string[] = [],
  limit = 14,
): PoE2BaseItemEntry[] {
  const q = query.trim().toLowerCase();
  const seen = new Set<string>();
  const combined: PoE2BaseItemEntry[] = [];

  for (const item of POE2_BASE_ITEMS_CATALOG) {
    seen.add(item.name.toLowerCase());
    combined.push(item);
  }

  for (const rawName of extraOfficialBases) {
    const clean = rawName.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push({
      name: clean,
      slot: inferSlotFromBaseName(clean),
      pattern: key,
    });
  }

  if (!q) {
    return combined.slice(0, limit);
  }

  const scored: Array<{ entry: PoE2BaseItemEntry; score: number }> = [];
  for (const entry of combined) {
    const lower = entry.name.toLowerCase();
    const hintLower = (entry.hint ?? '').toLowerCase();
    let score = 0;
    if (lower === q) score = 120;
    else if (lower.startsWith(q)) score = 95;
    else if (lower.includes(q)) score = 75;
    else if (hintLower.includes(q)) score = 45;

    if (score > 0) {
      // Slight bump for curated entries so popular bases rank right at top
      if (entry.hint) score += 8;
      scored.push({ entry, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
    .slice(0, limit)
    .map((s) => s.entry);
}

/**
 * Returns stats sorted so those matching the user's selected Base Item(s) appear first
 * ("Recommended"), followed by all remaining stats.
 */
export function getStatsForSelectedBases(
  baseItems: string[],
  searchQuery = '',
): { recommended: StatFilterOption[]; other: StatFilterOption[] } {
  const activeSlots = new Set<ItemSlotGroup>(baseItems.map(inferSlotFromBaseName));
  activeSlots.delete('all');

  const q = searchQuery.trim().toLowerCase();
  const filtered = q
    ? POE2_ITEM_STATS_CATALOG.filter(
        (s) =>
          s.label.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q) ||
          s.group.toLowerCase().includes(q) ||
          s.pattern.toLowerCase().includes(q),
      )
    : POE2_ITEM_STATS_CATALOG;

  if (activeSlots.size === 0) {
    return { recommended: [], other: filtered };
  }

  const recommended: StatFilterOption[] = [];
  const other: StatFilterOption[] = [];
  for (const stat of filtered) {
    if (stat.slots.some((slot) => activeSlots.has(slot))) {
      recommended.push(stat);
    } else {
      other.push(stat);
    }
  }
  return { recommended, other };
}

function wrapRegexBlock(pattern: string, negated = false): string {
  const needsQuotes = /[\s|!()[\]+*?^$]/.test(pattern) || negated;
  if (negated) return `"!${pattern}"`;
  return needsQuotes ? `"${pattern}"` : pattern;
}

function escapePlainTerm(raw: string): string {
  return raw.trim().replace(/"/g, '').toLowerCase();
}

/**
 * Compiles selected Base Items, Stats (with optional >= minimum numeric roll), and
 * custom terms into a compact PoE 2 Stash/Vendor regex enforcing the 250-char limit.
 */
export function compileItemSearchRegex(input: ItemRegexBuildInput): CompiledRegexResult {
  const baseByName = new Map(
    POE2_BASE_ITEMS_CATALOG.map((b) => [b.name.toLowerCase(), b.pattern]),
  );
  const statById = new Map(POE2_ITEM_STATS_CATALOG.map((s) => [s.id, s]));

  const basePatterns: string[] = [];
  for (const rawBase of input.baseItems) {
    const clean = escapePlainTerm(rawBase);
    if (!clean) continue;
    const pat = baseByName.get(clean) ?? clean;
    if (!basePatterns.includes(pat)) {
      basePatterns.push(pat);
    }
  }

  const includeStatPatterns: string[] = [];
  const excludePatterns: string[] = [];

  for (const rule of input.selectedStats) {
    const def = statById.get(rule.statId);
    if (!def) continue;

    let pat = def.pattern;
    if (
      def.supportsMin &&
      def.buildNumericPattern &&
      typeof rule.minValue === 'number' &&
      Number.isFinite(rule.minValue) &&
      rule.minValue > 0
    ) {
      const minRe = buildMinNumberRegex(rule.minValue, Math.max(rule.minValue + 50, def.maxNumber ?? 200));
      pat = def.buildNumericPattern(minRe);
    }

    if (rule.intent === 'exclude') {
      if (!excludePatterns.includes(pat)) excludePatterns.push(pat);
    } else if (!includeStatPatterns.includes(pat)) {
      includeStatPatterns.push(pat);
    }
  }

  for (const raw of input.customIncludes ?? []) {
    const clean = escapePlainTerm(raw);
    if (clean && !includeStatPatterns.includes(clean)) {
      includeStatPatterns.push(clean);
    }
  }

  for (const raw of input.customExcludes ?? []) {
    const clean = escapePlainTerm(raw);
    if (clean && !excludePatterns.includes(clean)) {
      excludePatterns.push(clean);
    }
  }

  const parts: string[] = [];

  if (excludePatterns.length > 0) {
    parts.push(wrapRegexBlock(excludePatterns.join('|'), true));
  }

  // Base items always combine with OR inside one block ("rattling sceptre|omen sceptre"),
  // ANDed with the desired stats!
  if (basePatterns.length > 0) {
    parts.push(wrapRegexBlock(basePatterns.join('|'), false));
  }

  if (includeStatPatterns.length > 0) {
    if ((input.includeMode ?? 'and') === 'and') {
      for (const pat of includeStatPatterns) {
        parts.push(wrapRegexBlock(pat, false));
      }
    } else {
      parts.push(wrapRegexBlock(includeStatPatterns.join('|'), false));
    }
  }

  const regex = parts.join(' ').trim();
  const length = regex.length;
  const remaining = POE2_REGEX_MAX_LENGTH - length;
  const status: 'ok' | 'warning' | 'overflow' =
    length > POE2_REGEX_MAX_LENGTH
      ? 'overflow'
      : length >= 210
        ? 'warning'
        : 'ok';

  return {
    regex,
    length,
    maxLength: POE2_REGEX_MAX_LENGTH,
    remaining,
    status,
    includeCount: basePatterns.length + includeStatPatterns.length,
    excludeCount: excludePatterns.length,
  };
}

/**
 * Generates a clean default preset name from the chosen base item(s) and stats.
 */
export function suggestItemPresetName(
  baseItems: string[],
  selectedStats: SelectedStatRule[],
  customIncludes: string[] = [],
): string {
  const statById = new Map(POE2_ITEM_STATS_CATALOG.map((s) => [s.id, s]));
  const baseLabel =
    baseItems.length > 0
      ? baseItems.slice(0, 2).join(' / ').replace(/^Any\s+/i, '')
      : '';

  const statLabels = selectedStats.slice(0, 2).map((rule) => {
    const def = statById.get(rule.statId);
    if (!def) return '';
    const prefix = rule.intent === 'exclude' ? 'No ' : '';
    const minText =
      rule.minValue && rule.minValue > 0 ? ` ≥${rule.minValue}${def.minUnit ?? ''}` : '';
    return `${prefix}${def.label}${minText}`;
  }).filter(Boolean);

  if (statLabels.length === 0 && customIncludes.length > 0) {
    statLabels.push(customIncludes[0]);
  }

  if (baseLabel && statLabels.length > 0) {
    return `${baseLabel} · ${statLabels.join(', ')}`.slice(0, 58);
  }
  if (baseLabel) return baseLabel.slice(0, 58);
  if (statLabels.length > 0) return statLabels.join(', ').slice(0, 58);
  return 'Custom Search Preset';
}
