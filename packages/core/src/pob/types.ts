/**
 * Canonical Path of Building (PoE 2) data models, Zod schemas, calculation summaries,
 * upgrade-delta contracts, passive-tree graph types, and runtime updater status types.
 *
 * Pure TypeScript (zero `electron` or `node:*` imports).
 *
 * @module
 */
import { z } from 'zod';

/** Canonical Path of Exile 2 equipment slot names used by Path of Building. */
export const POB_EQUIPMENT_SLOTS = [
  'Weapon 1',
  'Weapon 2',
  'Weapon 1 Swap',
  'Weapon 2 Swap',
  'Helmet',
  'Body Armour',
  'Gloves',
  'Boots',
  'Amulet',
  'Ring 1',
  'Ring 2',
  'Belt',
  'Charm 1',
  'Charm 2',
  'Charm 3',
  'Flask 1',
  'Flask 2',
] as const;

/** A PoE 2 equipment slot name supported by Path of Building. */
export type PobEquipmentSlot = (typeof POB_EQUIPMENT_SLOTS)[number];

/** Selectable attribute type on PoE 2 passive travel nodes. */
export type PobAttributeChoice = 'str' | 'dex' | 'int';

/** Pluggable zlib deflate/inflate adapter injected by the host (keeps `@poetoolkit/core` pure). */
export interface PobZlibCodec {
  /** Compresses raw UTF-8 XML bytes with standard zlib deflate (`0x78` header). */
  deflate(data: Uint8Array): Uint8Array;
  /**
   * Decompresses standard zlib-deflated bytes back into raw UTF-8 XML bytes.
   *
   * @param data - Compressed bytes.
   * @param maxOutputBytes - When set, implementations must throw instead of producing more than
   *   this many bytes (decompression-bomb guard).
   */
  inflate(data: Uint8Array, maxOutputBytes?: number): Uint8Array;
}

/** Schema of a single item stored in a PoB build's `<Items>` pool. */
export const PobBuildItemSchema = z.object({
  /** Numeric PoB item ID referenced by `<ItemSet>` slot mappings and jewel sockets. */
  id: z.number().int().min(1),
  /** Raw PoB-compatible item text block inside `<Item id="...">...</Item>`. */
  rawText: z.string().max(32_000),
  /** Display name parsed from the item header. */
  name: z.string().max(200).default('Unknown Item'),
  /** Base item type name (e.g. `Dualstring Bow`, `Gold Ring`). */
  baseType: z.string().max(200).default(''),
  /** Item rarity label (Normal, Magic, Rare, Unique, etc.). */
  rarity: z.string().max(32).default('Rare'),
  /** Optional PoE 2 item class (e.g. `Bows`, `Rings`, `Body Armours`). */
  itemClass: z.string().max(128).optional(),
  /** Optional PoB unique variant index string. */
  variant: z.string().max(64).optional(),
});

/** One item inside a PoB build's item pool. */
export type PobBuildItem = z.infer<typeof PobBuildItemSchema>;

/** Schema of an equipment loadout (`<ItemSet>`) mapping slot names to item IDs. */
export const PobItemSetSchema = z.object({
  /** Numeric PoB item-set identifier. */
  id: z.number().int().min(1).default(1),
  /** User-facing title of the item set. */
  title: z.string().max(128).default('Default'),
  /** Map from PoB slot name (e.g. `Weapon 1`, `Ring 1`) to item ID in `items`. */
  slots: z.record(z.string(), z.number().int().min(1)).default({}),
  /** Optional map of slots carrying `active="true"` (e.g. active Flasks and Charms). */
  activeSlots: z.record(z.string(), z.boolean()).optional(),
});

/** One equipment loadout (`<ItemSet>`) of a PoB build. */
export type PobItemSet = z.infer<typeof PobItemSetSchema>;

/** Schema of a single active skill or support gem inside a PoB `<Skill>` group. */
export const PobGemSchema = z.object({
  /** Display name of the skill or support gem (PoB `nameSpec`). */
  nameSpec: z.string().min(1).max(160),
  /** Optional upstream PoB `skillId`. */
  skillId: z.string().max(160).optional(),
  /** Optional upstream PoB `gemId`. */
  gemId: z.string().max(200).optional(),
  /** Optional upstream PoB `variantId`. */
  variantId: z.string().max(160).optional(),
  /** Gem level (1–40). */
  level: z.number().int().min(1).max(40).default(20),
  /** Gem quality percentage (0–30). */
  quality: z.number().int().min(0).max(30).default(0),
  /** Whether this gem contributes to calculations. */
  enabled: z.boolean().default(true),
  /** Instance count for multi-hit / minion / totem skills. */
  count: z.number().int().min(1).max(100).default(1),
});

/** One skill or support gem in a PoB build. */
export type PobGem = z.infer<typeof PobGemSchema>;

/** Schema of a linked skill setup (`<Skill>`) inside `<Skills>`. */
export const PobSkillGroupSchema = z.object({
  /** Optional custom label for the skill group. */
  label: z.string().max(160).default(''),
  /** Equipment slot hosting this skill group (or empty when unassigned). */
  slot: z.string().max(128).default(''),
  /** Optional upstream `source` attribute for item-granted skills. */
  source: z.string().max(200).optional(),
  /** Whether the skill group is active in calculations. */
  enabled: z.boolean().default(true),
  /** Whether to include this skill group in PoB's Full DPS total. */
  includeInFullDps: z.boolean().default(true),
  /** 1-based index of the primary active skill gem in this group. */
  mainActiveSkill: z.number().int().min(1).default(1),
  /** Ordered list of active and support gems in this setup. */
  gems: z.array(PobGemSchema).max(64).default([]),
});

/** One skill setup in a PoB build. */
export type PobSkillGroup = z.infer<typeof PobSkillGroupSchema>;

/** Schema of a skill loadout (`<SkillSet>`) inside `<Skills>`, representing one build stage. */
export const PobSkillSetSchema = z.object({
  /** Numeric PoB skill-set identifier. */
  id: z.number().int().min(1).default(1),
  /** User-facing title of the skill set (e.g. `Act 1`, `Maps`, `Endgame`). */
  title: z.string().max(128).default('Default'),
  /** Skill setups belonging to this skill set. */
  skillGroups: z.array(PobSkillGroupSchema).max(100).default([]),
});

/** One skill loadout (`<SkillSet>`) of a PoB build. */
export type PobSkillSet = z.infer<typeof PobSkillSetSchema>;

/** Schema of one passive skill tree spec (`<Spec>`) inside `<Tree>`. */
export const PobTreeSpecSchema = z.object({
  /** User-facing spec title (e.g. `Leveling`, `Endgame`). */
  title: z.string().max(128).default('Default'),
  /** Upstream PoB PoE 2 tree version identifier (e.g. `0_1`, `0_2`, `0_4`, `1_0`). */
  treeVersion: z.string().max(32).default('0_1'),
  /** Numeric class index matching upstream `TreeData` `classes`. */
  classId: z.number().int().min(0).default(0),
  /** Numeric ascendancy index within the chosen class (0 = unascended). */
  ascendClassId: z.number().int().min(0).default(0),
  /** Optional secondary ascendancy index preserved from upstream PoB `<Spec>`. */
  secondaryAscendClassId: z.number().int().min(0).optional(),
  /** Optional mastery effects string preserved from upstream PoB `<Spec>`. */
  masteryEffects: z.string().max(4096).optional(),
  /** Currently allocated passive node IDs. */
  nodes: z.array(z.number().int().min(0)).max(2000).default([]),
  /** Ordered progression queue of planned passive node IDs for leveling guidance. */
  plannedNodes: z.array(z.number().int().min(0)).max(2000).default([]),
  /** Passive node IDs allocated specifically to PoE 2 Weapon Set I. */
  weaponSet1Nodes: z.array(z.number().int().min(0)).max(2000).default([]),
  /** Passive node IDs allocated specifically to PoE 2 Weapon Set II. */
  weaponSet2Nodes: z.array(z.number().int().min(0)).max(2000).default([]),
  /** Jewel socket node ID (stringified) → item ID in `items`. */
  sockets: z.record(z.string(), z.number().int().min(1)).default({}),
  /** Attribute travel node ID (stringified) → chosen attribute (`str` | `dex` | `int`). */
  attributeChoices: z.record(z.string(), z.enum(['str', 'dex', 'int'])).default({}),
  /** Optional raw passive-tree URL preserved from `<URL>` inside `<Spec>`. */
  url: z.string().max(8192).optional(),
});

/** One passive tree specialization of a PoB build. */
export type PobTreeSpec = z.infer<typeof PobTreeSpecSchema>;

/** Schema of PoB combat/environment configuration inputs (`<Config>`). */
export const PobBuildConfigSchema = z.object({
  /** Enemy boss preset (`None`, `Boss`, `Pinnacle`). */
  enemyIsBoss: z.enum(['None', 'Boss', 'Pinnacle']).default('None'),
  /** Optional enemy level override. */
  enemyLevel: z.number().int().min(1).max(100).optional(),
  /** Arbitrary PoB `<Input name="..." .../>` entries preserved across round-trips. */
  entries: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])).default({}),
});

/** Combat/environment configuration flags of a PoB build. */
export type PobBuildConfig = z.infer<typeof PobBuildConfigSchema>;

/**
 * Schema of the canonical Path of Building (PoE 2) build document persisted in SQLite
 * and bidirectionally serialized to/from `<PathOfBuilding2>` XML and zlib share codes.
 */
export const PobBuildDocumentSchema = z.object({
  /** Stable local build ID (UUID or slug). */
  id: z.string().min(1).max(128),
  /** User-facing build name. */
  name: z.string().min(1).max(120).default('Untitled PoE 2 Build'),
  /** Base PoE 2 class name (e.g. `Ranger`, `Sorceress`, `Monk`, `Warrior`, `Witch`, `Mercenary`, `Huntress`). */
  className: z.string().max(64).default('Ranger'),
  /** Ascendancy name (`None` or empty when unascended). */
  ascendancyName: z.string().max(64).default('None'),
  /** Character level (1–100). */
  level: z.number().int().min(1).max(100).default(1),
  /** Free-form build notes stored in `<Notes>`. */
  notes: z.string().max(200_000).default(''),
  /** Optional originating `pobb.in` or guide URL when imported from the web. */
  sourceUrl: z.string().max(512).optional(),
  /** 1-based index of the primary `<Skill>` group used for DPS calculations. */
  mainSocketGroup: z.number().int().min(1).default(1),
  /** 0-based index into `treeSpecs` for the active passive tree specialization. */
  activeSpecIndex: z.number().int().min(0).default(0),
  /** Active `PobItemSet.id` from `itemSets`. */
  activeItemSetId: z.number().int().min(1).default(1),
  /** Active `PobSkillSet.id` from `skillSets` (defaults to `1` when omitted). */
  activeSkillSetId: z.number().int().min(1).optional(),
  /** Passive tree specializations (`<Tree><Spec .../></Tree>`). */
  treeSpecs: z.array(PobTreeSpecSchema).max(50).default([]),
  /** Item pool (`<Items><Item .../></Items>`). */
  items: z.array(PobBuildItemSchema).max(500).default([]),
  /** Equipment loadouts (`<Items><ItemSet .../></Items>`). */
  itemSets: z.array(PobItemSetSchema).max(50).default([]),
  /** Active skill setups (`<Skills><Skill .../></Skills>`). */
  skillGroups: z.array(PobSkillGroupSchema).max(100).default([]),
  /** All skill loadouts (`<Skills><SkillSet .../></Skills>`) preserved for multi-stage builds. */
  skillSets: z.array(PobSkillSetSchema).max(50).optional(),
  /** Combat & environment configuration (`<Config>`). */
  config: PobBuildConfigSchema.prefault({}),
  /** Unknown `<PathOfBuilding2>` XML fragments preserved verbatim for lossless re-export. */
  passthroughXml: z.array(z.string().max(1_000_000)).max(64).default([]),
  /** Epoch milliseconds when this build was created locally. */
  createdAtMs: z.number().default(0),
  /** Epoch milliseconds when this build was last modified. */
  updatedAtMs: z.number().default(0),
});

/** Canonical PoB 2 build document, inferred from {@link PobBuildDocumentSchema}. */
export type PobBuildDocument = z.infer<typeof PobBuildDocumentSchema>;

/** Per-skill offence breakdown entry returned by the headless PoB calculation worker. */
export interface PobSkillDpsEntry {
  /** Skill name. */
  name: string;
  /** Combined DPS for this skill. */
  dps: number;
  /** Direct hit DPS. */
  hitDps: number;
  /** Damage-over-time DPS (ignite, poison, bleed, etc.). */
  dotDps: number;
  /** Average damage per hit. */
  averageHit: number;
  /** Casts or attacks per second. */
  speed: number;
  /** Optional Spirit reservation cost (PoE 2 persistent buffs/minions). */
  spiritCost?: number;
}

/** Normalized character statistics calculated by upstream `PathOfBuilding-PoE2` Lua scripts. */
export interface PobCalculationSummary {
  /** Primary active skill combined DPS. */
  totalDps: number;
  /** Combined DPS including DoT / bleed / poison / ignite. */
  combinedDps: number;
  /** Full DPS summed across all `includeInFullDps` skill groups. */
  fullDps: number;
  /** Direct hit DPS of the active skill. */
  hitDps: number;
  /** Total DoT DPS of the active skill. */
  dotDps: number;
  /** Average hit damage. */
  averageHit: number;
  /** Effective critical hit chance percentage (0–100). */
  critChance: number;
  /** Effective critical damage bonus multiplier (percentage). */
  critMultiplier: number;
  /** Attacks or casts per second. */
  speed: number;
  /** Chance to hit percentage (0–100). */
  hitChance: number;
  /** Display name of the currently calculated active skill. */
  activeSkillName: string;
  /** Breakdown of calculated skill setups. */
  skillBreakdown: PobSkillDpsEntry[];

  /** Effective Hit Pool (EHP). */
  ehp: number;
  /** Maximum Life. */
  life: number;
  /** Unreserved Life. */
  lifeUnreserved: number;
  /** Maximum Energy Shield. */
  energyShield: number;
  /** Maximum Mana. */
  mana: number;
  /** Unreserved Mana. */
  manaUnreserved: number;
  /** Total Armour. */
  armour: number;
  /** Total Evasion Rating. */
  evasion: number;
  /** Block chance percentage. */
  blockChance: number;
  /** Effective Fire Resistance percentage. */
  fireRes: number;
  /** Effective Cold Resistance percentage. */
  coldRes: number;
  /** Effective Lightning Resistance percentage. */
  lightningRes: number;
  /** Effective Chaos Resistance percentage. */
  chaosRes: number;
  /** Fire resistance overcap percentage. */
  fireResOvercap: number;
  /** Cold resistance overcap percentage. */
  coldResOvercap: number;
  /** Lightning resistance overcap percentage. */
  lightningResOvercap: number;
  /** Chaos resistance overcap percentage. */
  chaosResOvercap: number;

  /** Maximum PoE 2 Spirit pool. */
  spirit: number;
  /** Reserved Spirit. */
  spiritReserved: number;
  /** Remaining unreserved Spirit. */
  spiritUnreserved: number;

  /** Total Strength. */
  str: number;
  /** Total Dexterity. */
  dex: number;
  /** Total Intelligence. */
  int: number;
  /** Required Strength across equipped items and active gems. */
  reqStr: number;
  /** Required Dexterity across equipped items and active gems. */
  reqDex: number;
  /** Required Intelligence across equipped items and active gems. */
  reqInt: number;
  /** Human-readable attribute/Spirit requirement deficits (empty when all requirements are met). */
  unmetRequirements: string[];

  /** Upstream `PathOfBuilding-PoE2` runtime version that produced this calculation. */
  runtimeVersion: string;
  /** Passive tree version used for this calculation. */
  treeVersion: string;
  /** Timestamp (epoch ms) when calculation completed. */
  calculatedAtMs: number;
  /** Calculation latency in milliseconds. */
  durationMs: number;
  /** Non-fatal calculation notices or warnings. */
  warnings: string[];
}

/** Exact signed stat difference between a baseline build and a candidate item or passive change. */
export interface PobStatDelta {
  /** Change in combined DPS (`after - before`). */
  dpsDelta: number;
  /** Percentage change in combined DPS (`0` when baseline DPS is 0). */
  dpsDeltaPct: number;
  /** Change in Effective Hit Pool. */
  ehpDelta: number;
  /** Percentage change in Effective Hit Pool. */
  ehpDeltaPct: number;
  /** Change in Maximum Life. */
  lifeDelta: number;
  /** Change in Maximum Energy Shield. */
  energyShieldDelta: number;
  /** Change in Maximum PoE 2 Spirit. */
  spiritDelta: number;
  /** Change in unreserved PoE 2 Spirit. */
  spiritUnreservedDelta: number;
  /** Change in Strength. */
  strDelta: number;
  /** Change in Dexterity. */
  dexDelta: number;
  /** Change in Intelligence. */
  intDelta: number;
  /** Change in Fire Resistance. */
  fireResDelta: number;
  /** Change in Cold Resistance. */
  coldResDelta: number;
  /** Change in Lightning Resistance. */
  lightningResDelta: number;
  /** Change in Chaos Resistance. */
  chaosResDelta: number;
  /** Attribute or Spirit requirements that would become unmet after applying this change. */
  unmetRequirements: string[];
}

/** Result of evaluating a candidate item in one specific equipment slot. */
export interface PobItemSlotComparison {
  /** Target PoB equipment slot (e.g. `Weapon 1`, `Ring 1`). */
  slot: string;
  /** Name of the currently equipped item being replaced, or `null` when the slot is empty. */
  replacedItemName: string | null;
  /** Baseline build stats prior to equipping the candidate item. */
  before: PobCalculationSummary;
  /** Build stats after equipping the candidate item into `slot`. */
  after: PobCalculationSummary;
  /** Signed stat deltas (`after - before`). */
  delta: PobStatDelta;
}

/** Full clipboard item upgrade delta evaluation pushed to the Upgrade Delta Card. */
export interface PobItemDeltaResult {
  /** Active build ID compared against. */
  buildId: string;
  /** Active build display name. */
  buildName: string;
  /** Candidate item display name. */
  itemName: string;
  /** Candidate item base type. */
  itemBaseType: string;
  /** Candidate item rarity. */
  itemRarity: string;
  /** Candidate item class. */
  itemClass: string;
  /** Original clipboard tooltip text. */
  itemRawText: string;
  /** Cleaned PoB-compatible item text ready to equip. */
  pobItemText: string;
  /** Candidate equipment slots evaluated (e.g. `['Ring 1', 'Ring 2']`). */
  candidateSlots: string[];
  /** Per-slot calculation comparisons. */
  comparisons: PobItemSlotComparison[];
  /** Recommended slot with the highest net upgrade score. */
  bestSlot: string;
  /** Timestamp (epoch ms) when the delta was computed. */
  computedAtMs: number;
}

/** Stat delta for allocating or refunding a passive tree node (and its shortest connecting path). */
export interface PobNodeDeltaResult {
  /** Hovered or selected passive node ID. */
  nodeId: number;
  /** Display name of the passive node. */
  nodeName: string;
  /** Whether the preview allocates or refunds the node(s). */
  action: 'allocate' | 'refund';
  /** Ordered node IDs that would be added or removed. */
  pathNodeIds: number[];
  /** Signed passive-point count change (`+N` allocate, `-N` refund). */
  pointsDelta: number;
  /** Exact stat delta computed by the upstream Lua engine. */
  delta: PobStatDelta;
  /** Timestamp (epoch ms) when computed. */
  computedAtMs: number;
}

/** Visual and mechanical classification of a PoE 2 passive skill tree node. */
export type PobTreeNodeKind =
  | 'normal'
  | 'notable'
  | 'keystone'
  | 'mastery'
  | 'socket'
  | 'class-start'
  | 'ascendancy-start'
  | 'attribute'
  | 'ascendancy';

/** Single resolved passive tree node exported from upstream `TreeData` + `PassiveTree.lua`. */
export interface PobTreeNode {
  /** Numeric PoE 2 passive skill ID. */
  id: number;
  /** Upstream GGG `PassiveSkills` table string ID (e.g. `strength89`, `AscendancyWarrior1Notable4`). */
  stringId?: string;
  /** Display name (used for search and `Ctrl+F` in-game search bar copy). */
  name: string;
  /** Node category controlling size, shape, and color on the tree canvas. */
  kind: PobTreeNodeKind;
  /** Resolved world X coordinate from upstream orbit geometry. */
  x: number;
  /** Resolved world Y coordinate from upstream orbit geometry. */
  y: number;
  /** Parent cluster group ID. */
  group: number;
  /** Concentric orbit ring index. */
  orbit: number;
  /** Slot index along the orbit ring. */
  orbitIndex: number;
  /** Modifier description lines granted by allocating this node. */
  stats: string[];
  /** Connected neighbor node IDs (undirected adjacency). */
  neighbors: number[];
  /** Ascendancy name when this node belongs to an ascendancy cluster. */
  ascendancyName?: string;
  /** Base class index when this node is a class starting location. */
  classStartIndex?: number;
  /** `true` for PoE 2 selectable +5 Strength / Dexterity / Intelligence travel nodes. */
  isAttributeChoice?: boolean;
  /** Upstream icon sprite key (an `Art/2DArt/...png` path), resolved via {@link PobTreeArt.sheets}. */
  icon?: string;
  /** Icon draw size in tree units (upstream `targetSize`), when upstream specifies one. */
  iconSize?: PobTreeArtSize;
  /** Frame sprite keys for this node's three allocation states (upstream `overlay`). */
  frame?: PobTreeNodeFrame;
  /** Frame draw size in tree units (upstream `targetSize.overlay`); defaults to the sprite size. */
  frameSize?: PobTreeArtSize;
}

/** Width and height in passive tree world units. */
export interface PobTreeArtSize {
  /** Width in tree units. */
  w: number;
  /** Height in tree units. */
  h: number;
}

/** Frame sprite keys for a node's allocation states. */
export interface PobTreeNodeFrame {
  /** Allocated frame sprite key. */
  alloc: string;
  /** Frame sprite key for a node on the current allocation path (can allocate). */
  path: string;
  /** Unallocated frame sprite key. */
  unalloc: string;
}

/** Rectangle of one sprite inside a sheet image, in sheet pixels. */
export interface PobTreeSpriteRect {
  /** Left edge in pixels. */
  x: number;
  /** Top edge in pixels. */
  y: number;
  /** Width in pixels. */
  w: number;
  /** Height in pixels. */
  h: number;
}

/** Ascendancy portrait placement on the passive tree. */
export interface PobTreeAscendancyBackground {
  /** Ascendancy name (e.g. `Deadeye`). */
  name: string;
  /** Sprite key of the portrait (e.g. `classRanger:Class1`). */
  image: string;
  /** Center X in tree units. */
  x: number;
  /** Center Y in tree units. */
  y: number;
  /** Draw width in tree units. */
  width: number;
  /** Draw height in tree units. */
  height: number;
  /** Ascendancy this one replaces when chosen (e.g. `Abyssal Lich` replaces `Lich`). */
  replace?: string;
  /** Ascendancy that replaces this one when chosen. */
  replaceBy?: string;
}

/** Non-allocatable artwork placement (mastery effect art from upstream `isOnlyImage` nodes). */
export interface PobTreeDecoration {
  /** Upstream node ID of the placeholder. */
  id: number;
  /** Center X in tree units. */
  x: number;
  /** Center Y in tree units. */
  y: number;
  /** Effect image sprite key (`activeEffectImage`), when present. */
  image?: string;
  /** Icon sprite key, when present. */
  icon?: string;
  /** Draw size in tree units, when upstream specifies one. */
  size?: PobTreeArtSize;
}

/**
 * Artwork manifest exported with a {@link PobTreeGraph}: everything needed to draw upstream node
 * icons, frames, and ascendancy portraits from the sheet images shipped in the runtime's
 * `src/TreeData/<version>/` folder.
 */
export interface PobTreeArt {
  /**
   * Sheet file name (e.g. `skills.webp`) → sprite key → rectangle (upstream `spriteCoords`).
   * Absent when the tree version ships no browser-decodable sheets.
   */
  sheets?: Record<string, Record<string, PobTreeSpriteRect>>;
  /** Number of legacy DDS texture sheets (`ddsCoords`, used by trees before 1.0; not drawable). */
  legacyDdsSheets: number;
  /** Default frame sprite keys per upstream node type (`Normal`, `Notable`, `Keystone`, `Socket`). */
  nodeOverlays: Record<string, PobTreeNodeFrame>;
  /** Ascendancy portrait placements. */
  ascendancyBackgrounds: PobTreeAscendancyBackground[];
  /** Mastery artwork placements (never allocatable). */
  decorations: PobTreeDecoration[];
}

/** One visual connection between two passive tree nodes (straight line or concentric orbit arc). */
export interface PobTreeEdge {
  /** Source node ID. */
  from: number;
  /** Destination node ID. */
  to: number;
  /** `true` when both nodes share a group and orbit and should render as a curved arc. */
  isOrbitArc: boolean;
  /** Center X of the orbit arc when `isOrbitArc` is `true`. */
  cx?: number;
  /** Center Y of the orbit arc when `isOrbitArc` is `true`. */
  cy?: number;
  /** Radius of the orbit arc when `isOrbitArc` is `true`. */
  radius?: number;
  /** Start angle in radians (canvas space) when `isOrbitArc` is `true`. */
  startAngle?: number;
  /** End angle in radians (canvas space) when `isOrbitArc` is `true`. */
  endAngle?: number;
  /** `true` if the shortest arc sweeps counter-clockwise. */
  counterclockwise?: boolean;
}

/** Ascendancy metadata inside a base class definition. */
export interface PobTreeAscendancy {
  /** Numeric ascendancy ID. */
  id: number;
  /** Display name (e.g. `Deadeye`, `Stormweaver`, `Invoker`). */
  name: string;
  /** Upstream GGG internal ascendancy ID (e.g. `Warrior1`, `Witch1`, `Ranger1`). */
  internalId?: string;
  /** Optional starting passive node ID of this ascendancy cluster. */
  startNodeId?: number;
}

/** Base character class metadata from upstream `TreeData`. */
export interface PobTreeClassInfo {
  /** Numeric class ID. */
  id: number;
  /** Class display name (e.g. `Ranger`, `Sorceress`, `Monk`). */
  name: string;
  /** Starting passive node ID on the main tree. */
  startNodeId: number;
  /** Available ascendancy subclasses. */
  ascendancies: PobTreeAscendancy[];
}

/** Complete resolved PoE 2 passive skill tree graph ready for 60fps canvas rendering and pathing. */
export interface PobTreeGraph {
  /** Upstream `TreeData` version key (e.g. `0_1`, `0_4`). */
  version: string;
  /** Upstream `PathOfBuilding-PoE2` runtime version that generated this graph. */
  runtimeVersion: string;
  /** Bounding box enclosing every node in world coordinates. */
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  };
  /** All resolved passive nodes. */
  nodes: PobTreeNode[];
  /** Deduplicated undirected edges between nodes. */
  edges: PobTreeEdge[];
  /** Base classes and ascendancies. */
  classes: PobTreeClassInfo[];
  /** Artwork manifest (absent for graphs exported before artwork support). */
  art?: PobTreeArt;
  /** Export diagnostics used by the artwork drift report. */
  diagnostics?: {
    /** Count of nodes carrying each boolean upstream `is*` flag (e.g. `isNotable`). */
    nodeFlags: Record<string, number>;
  };
}

/** Lightweight build list entry persisted in `pob_builds`. */
export interface PobSavedBuildMeta {
  /** Stable build ID. */
  id: string;
  /** Display name. */
  name: string;
  /** Character class name. */
  className: string;
  /** Ascendancy name. */
  ascendancyName: string;
  /** Character level. */
  level: number;
  /** Passive tree version of the active spec. */
  treeVersion: string;
  /** Optional originating `pobb.in` URL. */
  sourceUrl?: string;
  /** `true` for the currently active build used for clipboard deltas and HUD guidance. */
  isActive: boolean;
  /** Most recently cached calculation summary, if available. */
  summary?: PobCalculationSummary | null;
  /** Epoch milliseconds created. */
  createdAtMs: number;
  /** Epoch milliseconds last updated. */
  updatedAtMs: number;
}

/** One frozen progression snapshot of a saved build (`pob_build_snapshots`). */
export interface PobBuildSnapshotRecord {
  /** Snapshot ID. */
  id: string;
  /** Parent build ID. */
  buildId: string;
  /** User-facing snapshot label (e.g. `Act 3 - Level 42`). */
  label: string;
  /** Character level at snapshot time. */
  level: number;
  /** Full `<PathOfBuilding2>` XML snapshot. */
  xmlText: string;
  /** Cached calculation summary at snapshot time. */
  summary?: PobCalculationSummary | null;
  /** Epoch milliseconds created. */
  createdAtMs: number;
}

/** Persisted metadata for an installed upstream `PathOfBuilding-PoE2` runtime version (`pob_runtime_versions`). */
export interface PobRuntimeVersionRecord {
  /** Clean semantic version (e.g. `0.26.0`). */
  version: string;
  /** GitHub release tag (e.g. `v0.26.0`). */
  tagName: string;
  /** SHA-256 hex digest of the downloaded release archive (or `bundled` for offline fallback). */
  archiveSha256: string;
  /** Combined SHA-256 hex digest over all extracted runtime files. */
  manifestSha256: string;
  /** Latest passive tree version bundled in this runtime (e.g. `0_4`). */
  treeVersion: string;
  /** Absolute directory path containing the extracted Lua runtime and `TreeData`. */
  installPath: string;
  /** Whether the isolated headless smoke calculation verified this version. */
  smokePassed: boolean;
  /** `true` for the currently active runtime version. */
  isActive: boolean;
  /** `true` for the read-only offline fallback snapshot shipped with PoEToolkit. */
  isBundled: boolean;
  /** Epoch milliseconds when this runtime was installed/registered. */
  installedAtMs: number;
  /** Short upstream commit SHA the release archive was built from, when known. */
  commitSha?: string;
  /** Number of extracted files verified against the upstream `manifest.xml` SHA-1s. */
  manifestVerifiedFiles?: number;
}

/** Compact summary of a passive tree artwork drift report (full report: `pob:getArtReport`). */
export interface PobTreeArtReportSummary {
  /** Runtime version the report is for. */
  runtimeVersion: string;
  /** Tree version the report is for. */
  treeVersion: string;
  /** `ok`, `degraded` (some nodes use plain shapes), or `unsupported` (no artwork). */
  status: 'ok' | 'degraded' | 'unsupported';
  /** Issue codes with severity and affected counts. */
  issues: Array<{ code: string; severity: 'error' | 'warn' | 'info'; count: number }>;
}

/** Lifecycle stage of the upstream `PathOfBuilding-PoE2` runtime auto-updater. */
export type PobRuntimeUpdateStatusKind =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'update-available'
  | 'downloading'
  | 'verifying-smoke'
  | 'ready'
  | 'error';

/** Runtime and auto-updater status broadcast on `event:pobRuntimeStatus`. */
export interface PobRuntimeStatus {
  /** `true` when a verified upstream Lua runtime is active and ready. */
  ready: boolean;
  /** Currently active upstream `PathOfBuilding-PoE2` version, or `null` before initialization. */
  activeVersion: string | null;
  /** Latest passive tree version in the active runtime. */
  activeTreeVersion: string | null;
  /** `true` when running on the bundled offline fallback snapshot. */
  activeIsBundled: boolean;
  /** Current state of the background Node `worker_threads` Lua worker. */
  workerState: 'stopped' | 'starting' | 'ready' | 'error';
  /** Current stage of the GitHub runtime auto-updater. */
  updateStatus: PobRuntimeUpdateStatusKind;
  /** Latest available upstream version discovered on GitHub. */
  latestVersion?: string;
  /** Latest GitHub release tag. */
  latestTag?: string;
  /** HTML URL of the latest GitHub release. */
  latestReleaseUrl?: string;
  /** Download progress percentage (0–100) while downloading. */
  downloadPercent?: number;
  /** All installed runtime versions (active, rollback candidates, and bundled fallback). */
  installedVersions: PobRuntimeVersionRecord[];
  /** Human-readable status summary. */
  detail?: string;
  /** Error details when `workerState === 'error'` or `updateStatus === 'error'`. */
  error?: string;
  /** Epoch milliseconds of the most recent GitHub update check. */
  checkedAtMs?: number;
  /** Bytes downloaded so far while `updateStatus === 'downloading'`. */
  downloadedBytes?: number;
  /** Summary of the latest passive tree artwork drift report for the active runtime. */
  artReport?: PobTreeArtReportSummary;
  /**
   * Release (or installed runtime) that failed verification or failed to start; automatic installs
   * skip it until it is installed manually.
   */
  rejectedRelease?: {
    /** Runtime version. */
    version: string;
    /** Why it was rejected. */
    reason: string;
    /** When it was rejected (epoch ms). */
    atMs: number;
  };
  /** Earliest epoch milliseconds the next automatic check may run (e.g. after a rate limit). */
  nextCheckAfterMs?: number;
}

/** Result of checking GitHub for a newer tagged `PathOfBuilding-PoE2` release. */
export interface PobRuntimeReleaseInfo {
  /** Clean version string (without leading `v`). */
  version: string;
  /** GitHub release tag name. */
  tagName: string;
  /** Downloadable HTTPS zipball URL from GitHub. */
  zipballUrl: string;
  /** HTML URL of the GitHub release page. */
  releaseUrl: string;
  /** Release notes excerpt. */
  releaseNotes?: string;
  /** ISO publish timestamp. */
  publishedAt?: string;
}

/** One entry in the compact "Next Passive Nodes" progression HUD queue. */
export interface PobNextPassiveNodeEntry {
  /** Passive node ID. */
  nodeId: number;
  /** Exact upstream node name (for copying into PoE 2's native `Ctrl+F` search bar). */
  name: string;
  /** Node category (`keystone`, `notable`, `attribute`, `normal`, etc.). */
  kind: PobTreeNodeKind;
  /** Short stat lines displayed in tooltip/subtext. */
  stats: string[];
  /** 1-based step index in the remaining progression queue. */
  stepIndex: number;
  /** `true` when this node is immediately adjacent to the currently allocated subgraph. */
  reachableNow: boolean;
  /** Optional ascendancy name if this node is in an ascendancy cluster. */
  ascendancyName?: string;
}

/** One skill or support gem entry exported from upstream `src/Data/Gems.lua`. */
export interface PobGemCatalogEntry {
  /** PoB XML `gemId` key in `data.gems` (e.g. `Metadata/Items/Gems/SkillGemCompressedDurationSupport`). */
  gemId: string;
  /** Official GGG `BaseItemTypes` ID used in `.build` JSON (e.g. `Metadata/Items/Gems/SupportGemFastForward`). */
  gameId: string;
  /** Display name (e.g. `Earthquake`, `Compressed Duration I`). */
  name: string;
  /** Optional upstream `variantId`. */
  variantId?: string;
  /** Optional upstream `grantedEffectId` (PoB XML `skillId`). */
  grantedEffectId?: string;
  /** Optional `baseTypeName` if distinct from `name`. */
  baseTypeName?: string;
  /** `true` for support gems. */
  isSupport: boolean;
  /** `true` for meta gems (not natively supported by PoE 2's in-game Build Planner). */
  isMeta: boolean;
}

/** One unique item template indexed from upstream `src/Data/Uniques/*.lua`. */
export interface PobUniqueCatalogEntry {
  /** Exact GGG Unique item name (`Words` table `UniqueName`, e.g. `Kalandra's Touch`). */
  name: string;
  /** Item base type (e.g. `Ring`, `Gold Ring`). */
  baseType: string;
  /** Clean PoB-compatible item text block for hydrating `.build` imports. */
  rawText: string;
}

/** Mapping from a PoB equipment slot name to a GGG `.build` `inventory_slots` coordinate. */
export interface PobInventorySlotMapping {
  /** GGG `Inventories` table ID (e.g. `Weapon1`, `Offhand1`, `Helm1`, `Flask1`). */
  inventoryId: string;
  /** Zero-based horizontal slot coordinate (e.g. `0` for Flask 1, `1` for Flask 2, `2..4` for Charms). */
  slotX: number;
  /** Zero-based vertical slot coordinate (defaults to `0`). */
  slotY?: number;
}

/** Upstream `PathOfBuilding-PoE2` lookup tables used for `.build` JSON export and import. */
export interface PobPlannerCatalog {
  /** Upstream `PathOfBuilding-PoE2` runtime version that generated this catalog. */
  runtimeVersion: string;
  /** All active, support, and meta gems from `src/Data/Gems.lua`. */
  gems: PobGemCatalogEntry[];
  /** Unique item templates indexed from `src/Data/Uniques/*.lua`. */
  uniques: PobUniqueCatalogEntry[];
  /** Optional slot mapping from `src/Data/InventorySlots.lua` (PoB slot name → GGG slot). */
  inventorySlots?: Record<string, PobInventorySlotMapping>;
}
