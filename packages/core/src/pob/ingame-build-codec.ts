/**
 * Bidirectional codec for Path of Exile 2's native in-game Build Planner (`.build` JSON v1,
 * Experimental): converts between PoEToolkit's {@link PobBuildDocument} (including every build
 * stage / passive tree spec, skill set, and item set) and official GGG `.build` JSON files.
 *
 * Pure TypeScript (zero `node:*` or `electron` imports). Resolves numeric PoB passive IDs ↔
 * `PassiveSkills` string IDs, ascendancy names ↔ internal ascendancy IDs, and PoB gems ↔
 * `BaseItemTypes` `Metadata/Items/Gems/...` IDs from the loaded upstream `PathOfBuilding-PoE2`
 * tree graph and planner catalog, emitting clear non-fatal warnings for any unmapped entries.
 *
 * @module
 */
import { z } from 'zod';
import {
  PobBuildDocumentSchema,
  type PobBuildDocument,
  type PobBuildItem,
  type PobGem,
  type PobGemCatalogEntry,
  type PobInventorySlotMapping,
  type PobItemSet,
  type PobPlannerCatalog,
  type PobSkillGroup,
  type PobSkillSet,
  type PobTreeAscendancy,
  type PobTreeClassInfo,
  type PobTreeGraph,
  type PobTreeNode,
  type PobTreeSpec,
  type PobUniqueCatalogEntry,
} from './types.js';

/** Maximum accepted `.build` JSON file/text size in bytes (2 MiB). */
export const POB_INGAME_BUILD_MAX_BYTES = 2 * 1024 * 1024;

/** Default PoB slot → GGG `Inventories` mapping matching upstream `src/Data/InventorySlots.lua`. */
export const POB_DEFAULT_INVENTORY_SLOT_MAP: Readonly<Record<string, PobInventorySlotMapping>> = {
  'Weapon 1': { inventoryId: 'Weapon1', slotX: 0, slotY: 0 },
  'Weapon 2': { inventoryId: 'Offhand1', slotX: 0, slotY: 0 },
  'Weapon 1 Swap': { inventoryId: 'Weapon2', slotX: 0, slotY: 0 },
  'Weapon 2 Swap': { inventoryId: 'Offhand2', slotX: 0, slotY: 0 },
  'Weapon 1 Set 3': { inventoryId: 'Weapon3', slotX: 0, slotY: 0 },
  'Weapon 2 Set 3': { inventoryId: 'Offhand3', slotX: 0, slotY: 0 },
  Helmet: { inventoryId: 'Helm1', slotX: 0, slotY: 0 },
  'Body Armour': { inventoryId: 'BodyArmour1', slotX: 0, slotY: 0 },
  Gloves: { inventoryId: 'Gloves1', slotX: 0, slotY: 0 },
  Boots: { inventoryId: 'Boots1', slotX: 0, slotY: 0 },
  Amulet: { inventoryId: 'Amulet1', slotX: 0, slotY: 0 },
  'Ring 1': { inventoryId: 'Ring1', slotX: 0, slotY: 0 },
  'Ring 2': { inventoryId: 'Ring2', slotX: 0, slotY: 0 },
  'Ring 3': { inventoryId: 'Ring3', slotX: 0, slotY: 0 },
  Belt: { inventoryId: 'Belt1', slotX: 0, slotY: 0 },
  Trinket: { inventoryId: 'Trinket1', slotX: 0, slotY: 0 },
  'Flask 1': { inventoryId: 'Flask1', slotX: 0, slotY: 0 },
  'Flask 2': { inventoryId: 'Flask1', slotX: 1, slotY: 0 },
  'Charm 1': { inventoryId: 'Flask1', slotX: 2, slotY: 0 },
  'Charm 2': { inventoryId: 'Flask1', slotX: 3, slotY: 0 },
  'Charm 3': { inventoryId: 'Flask1', slotX: 4, slotY: 0 },
};

const utf8Encoder = new TextEncoder();

/** Schema for GGG `.build` `level_interval`: either a single level `uint` or `[minLevel, maxLevel]`. */
export const InGameBuildLevelIntervalSchema = z.union([
  z.number().int().min(0).max(100),
  z.array(z.number().int().min(0).max(100)).min(1).max(2),
]);

/** Validated level interval (`uint` or `[min, max]`) on a `.build` entry. */
export type InGameBuildLevelInterval = z.infer<typeof InGameBuildLevelIntervalSchema>;

/** Schema for one passive node entry (`BuildPassive`) inside a `.build` JSON file. */
export const InGameBuildPassiveObjectSchema = z.object({
  /** `PassiveSkills` table string ID (e.g. `strength89`, `AscendancyWarrior1Notable4`). */
  id: z.string().min(1).max(200),
  /** Optional level range where this passive is active (e.g. `[0, 100]` or `45`). */
  level_interval: InGameBuildLevelIntervalSchema.optional(),
  /** Optional PoE 2 weapon set index (`0` = shared, `1` = Weapon Set I, `2` = Weapon Set II). */
  weapon_set: z.number().int().min(0).max(3).optional(),
  /** Optional hover tooltip text displayed in-game (supports PoE 2 inline markup). */
  additional_text: z.string().max(4000).optional(),
});

/** Schema for a `.build` `passives[]` element (shorthand string ID or {@link InGameBuildPassiveObjectSchema}). */
export const InGameBuildPassiveSchema = z.union([
  z.string().min(1).max(200),
  InGameBuildPassiveObjectSchema,
]);

/** One passive node entry in a `.build` file. */
export type InGameBuildPassive = z.infer<typeof InGameBuildPassiveSchema>;

/** Schema for one support gem object (`BuildSupport`) inside a `.build` skill entry. */
export const InGameBuildSupportObjectSchema = z.object({
  /** `BaseItemTypes` gem ID (e.g. `Metadata/Items/Gems/SupportGemFastForward`). */
  id: z.string().min(1).max(260),
  /** Optional level range where this support gem is used. */
  level_interval: InGameBuildLevelIntervalSchema.optional(),
  /** Optional hover text shown in the gem crafting window. */
  additional_text: z.string().max(4000).optional(),
});

/** Schema for a `.build` `support_skills[]` element (shorthand string ID or {@link InGameBuildSupportObjectSchema}). */
export const InGameBuildSupportSchema = z.union([
  z.string().min(1).max(260),
  InGameBuildSupportObjectSchema,
]);

/** One support gem entry inside a `.build` skill. */
export type InGameBuildSupport = z.infer<typeof InGameBuildSupportSchema>;

/** Schema for one active skill object (`BuildSkill`) inside a `.build` JSON file. */
export const InGameBuildSkillObjectSchema = z.object({
  /** `BaseItemTypes` skill gem ID (e.g. `Metadata/Items/Gems/SkillGemEarthquake`). */
  id: z.string().min(1).max(260),
  /** Optional level range where this skill is active. */
  level_interval: InGameBuildLevelIntervalSchema.optional(),
  /** Optional hover text shown in the gem crafting window. */
  additional_text: z.string().max(4000).optional(),
  /** Optional linked support gems. */
  support_skills: z.array(InGameBuildSupportSchema).max(32).optional(),
});

/** Schema for a `.build` `skills[]` element (shorthand string ID or {@link InGameBuildSkillObjectSchema}). */
export const InGameBuildSkillSchema = z.union([
  z.string().min(1).max(260),
  InGameBuildSkillObjectSchema,
]);

/** One active skill entry in a `.build` file. */
export type InGameBuildSkill = z.infer<typeof InGameBuildSkillSchema>;

/** Schema for one equipped item hint (`BuildInventorySlot`) inside a `.build` JSON file. */
export const InGameBuildInventorySlotSchema = z.object({
  /** `Inventories` table ID (e.g. `Weapon1`, `Offhand1`, `Helm1`, `BodyArmour1`, `Ring1`, `Flask1`, `Flask2`). */
  inventory_id: z.string().min(1).max(64),
  /** Optional horizontal slot coordinate (defaults to `0`). */
  slot_x: z.number().int().min(0).max(32).optional(),
  /** Optional vertical slot coordinate (defaults to `0`). */
  slot_y: z.number().int().min(0).max(32).optional(),
  /** Optional level range where this item recommendation applies. */
  level_interval: InGameBuildLevelIntervalSchema.optional(),
  /** Exact Unique item name from GGG's `Words` table (e.g. `Kalandra's Touch`). */
  unique_name: z.string().min(1).max(160).optional(),
  /** Optional hover popup text (ideal for rare/magic base type + key mods using PoE 2 markup). */
  additional_text: z.string().max(8000).optional(),
});

/** One equipment slot entry in a `.build` file. */
export type InGameBuildInventorySlot = z.infer<typeof InGameBuildInventorySlotSchema>;

/** Schema of a root Path of Exile 2 `.build` JSON document (Version 1, Experimental). */
export const InGameBuildDocumentSchema = z.object({
  /** Required display name shown in PoE 2's in-game Build Planner list. */
  name: z.string().trim().min(1).max(160),
  /** Optional build author attribution. */
  author: z.string().max(120).optional(),
  /** Optional guide URL (e.g. `pobb.in` or Maxroll link). */
  link: z.string().max(512).optional(),
  /** Optional build summary/description shown in-game. */
  description: z.string().max(32_000).optional(),
  /** Optional internal ascendancy class ID (e.g. `Warrior1`, `Witch1`, `Ranger1`). */
  ascendancy: z.string().max(64).optional(),
  /** Optional passive skill allocations (`PassiveSkills` string IDs or objects). */
  passives: z.array(InGameBuildPassiveSchema).max(2000).optional(),
  /** Optional active skill & support gem setups (`BaseItemTypes` IDs or objects). */
  skills: z.array(InGameBuildSkillSchema).max(100).optional(),
  /** Optional equipment slot recommendations. */
  inventory_slots: z.array(InGameBuildInventorySlotSchema).max(64).optional(),
});

/** Validated root Path of Exile 2 `.build` JSON document. */
export type InGameBuildDocument = z.infer<typeof InGameBuildDocumentSchema>;

/** Upstream lookup data passed to the `.build` exporter and importer. */
export interface InGameBuildCodecContext {
  /** Resolved passive tree graph (provides `node.stringId` and `ascendancy.internalId`). */
  treeGraph?: PobTreeGraph | null;
  /** Upstream gem, unique, and inventory-slot catalog from `PathOfBuilding-PoE2`. */
  catalog?: PobPlannerCatalog | null;
}

/** One resolved progression stage (spec + paired skill set + paired item set) of a PoB build. */
export interface PobBuildStageSelection {
  /** Zero-based index into `doc.treeSpecs`. */
  specIndex: number;
  /** Human-readable stage title (e.g. `Act 1`, `Early Maps`, `Endgame`). */
  stageTitle: string;
  /** Passive tree spec for this stage. */
  spec: PobTreeSpec;
  /** Matched skill setups for this stage. */
  skillGroups: PobSkillGroup[];
  /** Matched equipment loadout for this stage (when present). */
  itemSet: PobItemSet | null;
}

/** Options controlling {@link exportPobBuildToInGameJson} and {@link exportPobBuildStagesToInGameJson}. */
export interface InGameBuildExportOptions {
  /** Zero-based spec/stage index to export (defaults to `doc.activeSpecIndex`). */
  specIndex?: number;
  /** When `true`, include the stage title in `build.name` and `suggestedFilename` (e.g. `<Build> - <Stage>.build`). */
  includeStageInName?: boolean;
  /** Optional author string to stamp into the exported `.build` file. */
  author?: string;
  /** Optional override for the exported build name. */
  nameOverride?: string;
  /** Optional override for the exported `link` field (defaults to `doc.sourceUrl`). */
  linkOverride?: string;
  /** Optional `level_interval` to attach to exported entries. */
  levelInterval?: InGameBuildLevelInterval;
  /** Include generated `additional_text` even when `unique_name` is set (default `false`). */
  includeUniqueAdditionalText?: boolean;
}

/** Result of exporting one PoB build stage to a native PoE 2 `.build` JSON file. */
export interface InGameBuildExportResult {
  /** Zero-based stage/spec index that was exported. */
  specIndex: number;
  /** Stage title (`spec.title`). */
  stageTitle: string;
  /** Structured `.build` JSON object matching GGG's Version 1 schema. */
  build: InGameBuildDocument;
  /** Pretty-printed UTF-8 JSON string ready to write as `<name>.build`. */
  json: string;
  /** Sanitized `.build` filename (without directory, e.g. `Deadeye LA - Act 1.build`). */
  suggestedFilename: string;
  /** Non-fatal warnings (e.g. unmapped passive/gem IDs, skipped meta gems, legacy tree version). */
  warnings: string[];
  /** Summary counts of mapped items for user-facing feedback. */
  counts: {
    /** Exported passive nodes. */
    passives: number;
    /** Exported active skills. */
    skills: number;
    /** Exported inventory slots. */
    inventorySlots: number;
  };
}

/** Options for {@link importInGameBuildJsonToPob}. */
export interface InGameBuildImportOptions {
  /** Local build ID to assign (defaults to `pob_<nowMs>`). */
  id?: string;
  /** Optional display name override (defaults to `build.name`). */
  name?: string;
  /** Fallback tree version when `treeGraph` is absent (default `'1_0'`). */
  defaultTreeVersion?: string;
  /** Injectable clock timestamp (epoch ms). */
  nowMs?: number;
}

/** Result of importing a native PoE 2 `.build` JSON file into a {@link PobBuildDocument}. */
export interface InGameBuildImportResult {
  /** Canonical PoEToolkit build document ready to persist and calculate in Lua. */
  doc: PobBuildDocument;
  /** Parsed raw `.build` JSON document. */
  sourceBuild: InGameBuildDocument;
  /** Non-fatal warnings for any unmapped passives, gems, slots, or unknown unique templates. */
  warnings: string[];
}

const WINDOWS_RESERVED_BASENAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

/**
 * Strips braces (`{` and `}`) and control characters from plain text before embedding it inside
 * PoE 2 `.build` `additional_text` markup tags (`<tag>{...}`), preventing broken markup parsing.
 *
 * @param text - Raw user or item modifier text.
 * @returns Markup-safe text fragment.
 */
export function sanitizeInGameMarkupText(text: string): string {
  return text
    .replace(/[{}]/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .trim();
}

/**
 * Strips PoE 2 inline `.build` markup tags (e.g. `<yellow>{<b>{Item Name}}`, `<rgb(255,0,0)>{+10 Life}`)
 * back into plain text for display or PoB item parsing.
 *
 * @param markup - Raw `additional_text` string from a `.build` file.
 * @returns Plain text with markup wrappers removed.
 */
export function stripInGameMarkupTags(markup: string): string {
  let prev = markup.replace(/\r\n/g, '\n');
  const tagRe = /<(?:[a-z]+|rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\))>\{([^{}]*)\}/gi;
  for (let i = 0; i < 8; i++) {
    const next = prev.replace(tagRe, '$1');
    if (next === prev) break;
    prev = next;
  }
  return prev.replace(/<\/?(?:r|b|i|u|s|m|l|red|orange|yellow|green|blue|indigo|violet|black|white|grey|bronze|silver|gold|unique)>/gi, '').trim();
}

/**
 * Sanitizes a build or stage display name into a safe cross-platform `.build` filename (basename
 * only, never containing path separators, traversal sequences, or Windows reserved device names).
 *
 * @param rawName - Build or stage display name.
 * @returns Safe filename ending in `.build`.
 */
export function sanitizeInGameBuildFilename(rawName: string): string {
  const withoutExt = rawName.trim().replace(/\.build$/i, '');
  let cleaned = withoutExt
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 120)
    .replace(/[.\s-]+$/g, '');

  if (!cleaned) cleaned = 'PoE2 Build';
  if (WINDOWS_RESERVED_BASENAMES.has(cleaned.toLowerCase())) {
    cleaned = `${cleaned}-build`;
  }
  return `${cleaned}.build`;
}

/**
 * Formats a non-unique PoB item's base type and key implicit/explicit modifiers using official
 * PoE 2 `.build` inline markup tags (`<yellow>`, `<blue>`, `<white>`, `<b>`, `<i>`, `<silver>`).
 *
 * @param item - PoB item pool entry.
 * @returns Markup string suitable for `BuildInventorySlot.additional_text`.
 */
export function formatItemAdditionalTextMarkup(item: PobBuildItem): string {
  const rarityLower = (item.rarity || 'Rare').trim().toLowerCase();
  const headerTag =
    rarityLower === 'unique'
      ? 'unique'
      : rarityLower === 'rare'
        ? 'yellow'
        : rarityLower === 'magic'
          ? 'blue'
          : 'white';

  const safeName = sanitizeInGameMarkupText(item.name || item.baseType || 'Item');
  const safeBase = sanitizeInGameMarkupText(item.baseType || '');
  const headerText =
    safeBase && safeBase.toLowerCase() !== safeName.toLowerCase()
      ? `${safeName}\n${safeBase}`
      : safeName;

  const lines: string[] = [`<${headerTag}>{<b>{${headerText}}}`];
  const { implicits, explicits } = extractItemModLines(item.rawText, item.name, item.baseType);

  for (const mod of implicits.slice(0, 4)) {
    const safe = sanitizeInGameMarkupText(mod);
    if (safe) lines.push(`<silver>{<i>{${safe}}}`);
  }
  for (const mod of explicits.slice(0, 10)) {
    const safe = sanitizeInGameMarkupText(mod);
    if (safe) lines.push(`<blue>{${safe}}`);
  }

  return lines.join('\n');
}

const ITEM_METADATA_PREFIXES = [
  'rarity:',
  'item class:',
  'unique id:',
  'item level:',
  'quality:',
  'sockets:',
  'levelreq:',
  'implicits:',
  'variant:',
  'selected variant:',
  'crafted:',
  'prefix:',
  'suffix:',
  'radius:',
  'limited to:',
  'armour:',
  'evasion:',
  'energy shield:',
  'block:',
  'physical damage:',
  'elemental damage:',
  'chaos damage:',
  'critical hit chance:',
  'attacks per second:',
  'weapon range:',
  'spirit:',
  'charm slots:',
  'requires:',
  'requirements:',
  'str:',
  'dex:',
  'int:',
  'corrupted',
  'mirrored',
  'unidentified',
  'fractured item',
  'foil unique',
];

function cleanPobModLine(line: string): { text: string; isImplicitOrEnchant: boolean } | null {
  let trimmed = line.trim();
  if (!trimmed || trimmed === '--------') return null;

  let isImplicitOrEnchant = false;
  if (/^\{(?:enchant|rune|implicit)\}/i.test(trimmed) || /\((?:implicit|enchant|rune)\)$/i.test(trimmed)) {
    isImplicitOrEnchant = true;
  }

  // Strip PoB inline mod tags such as `{range:0.5}`, `{crafted}`, `{variant:1}`, `{tags:...}`, `{fractured}`
  trimmed = trimmed
    .replace(/\{[^}]*\}/g, '')
    .replace(/\s*\((?:implicit|enchant|rune|crafted|fractured|desecrated|augmented)\)\s*$/i, '')
    .trim();

  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (ITEM_METADATA_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(prefix))) {
    return null;
  }
  return { text: trimmed, isImplicitOrEnchant };
}

function extractItemModLines(
  rawText: string,
  itemName: string,
  baseType: string,
): { implicits: string[]; explicits: string[] } {
  const rawLines = rawText.replace(/\r\n/g, '\n').split('\n');
  const implicits: string[] = [];
  const explicits: string[] = [];
  const nameLower = itemName.trim().toLowerCase();
  const baseLower = baseType.trim().toLowerCase();

  let expectedImplicits = 0;
  let seenImplicitsHeader = false;
  let implicitsRemaining = 0;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed === '--------') continue;
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('implicits:')) {
      const count = Number(trimmed.slice('implicits:'.length).trim());
      if (Number.isInteger(count) && count >= 0) {
        expectedImplicits = count;
        implicitsRemaining = count;
        seenImplicitsHeader = true;
      }
      continue;
    }
    if (lower === nameLower || lower === baseLower) continue;

    const cleaned = cleanPobModLine(trimmed);
    if (!cleaned) continue;

    if (cleaned.isImplicitOrEnchant || (seenImplicitsHeader && implicitsRemaining > 0)) {
      implicits.push(cleaned.text);
      if (seenImplicitsHeader && implicitsRemaining > 0) implicitsRemaining--;
    } else if (seenImplicitsHeader || expectedImplicits === 0) {
      explicits.push(cleaned.text);
    }
  }

  return { implicits, explicits };
}

function normalizeStageKey(title: string): string {
  return title
    .replace(/\s*\{[^}]*\}\s*$/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Resolves every progression stage of a {@link PobBuildDocument}, pairing each passive tree spec
 * (`doc.treeSpecs[i]`) with its matching `<SkillSet>` and `<ItemSet>` (by normalized title, else
 * by matching 1-to-1 index, else falling back to the active skill/item set).
 *
 * @param doc - Canonical PoB 2 build document.
 * @returns Ordered list of stages (at least one entry even for minimal builds).
 */
export function resolvePobBuildStages(doc: PobBuildDocument): PobBuildStageSelection[] {
  const specs: PobTreeSpec[] =
    doc.treeSpecs.length > 0
      ? doc.treeSpecs
      : [
          {
            title: 'Default',
            treeVersion: '1_0',
            classId: 0,
            ascendClassId: 0,
            nodes: [],
            plannedNodes: [],
            weaponSet1Nodes: [],
            weaponSet2Nodes: [],
            sockets: {},
            attributeChoices: {},
          },
        ];

  const activeSkillSetId = doc.activeSkillSetId ?? doc.skillSets?.[0]?.id ?? 1;
  const skillSets: PobSkillSet[] =
    doc.skillSets && doc.skillSets.length > 0
      ? doc.skillSets.map((s) =>
          s.id === activeSkillSetId ? { ...s, skillGroups: doc.skillGroups } : s,
        )
      : [{ id: 1, title: 'Default', skillGroups: doc.skillGroups }];

  const activeItemSet =
    doc.itemSets.find((s) => s.id === doc.activeItemSetId) ?? doc.itemSets[0] ?? null;

  return specs.map((spec, specIndex) => {
    const stageTitle = (spec.title || `Stage ${specIndex + 1}`).trim() || `Stage ${specIndex + 1}`;
    const normTitle = normalizeStageKey(stageTitle);

    const matchedSkillSet =
      skillSets.find((s) => normalizeStageKey(s.title) === normTitle && normTitle !== 'default') ??
      (skillSets.length === specs.length ? skillSets[specIndex] : undefined) ??
      skillSets.find((s) => s.id === activeSkillSetId) ??
      skillSets[0];

    const matchedItemSet =
      doc.itemSets.find((s) => normalizeStageKey(s.title) === normTitle && normTitle !== 'default') ??
      (doc.itemSets.length === specs.length ? doc.itemSets[specIndex] : undefined) ??
      activeItemSet;

    return {
      specIndex,
      stageTitle,
      spec,
      skillGroups: matchedSkillSet?.skillGroups ?? doc.skillGroups,
      itemSet: matchedItemSet,
    };
  });
}

function resolveAscendancyInternalId(
  doc: PobBuildDocument,
  spec: PobTreeSpec,
  treeGraph: PobTreeGraph | null | undefined,
  warnings: string[],
): string | undefined {
  if (!treeGraph) {
    if (doc.ascendancyName && doc.ascendancyName !== 'None') {
      warnings.push(
        `Passive tree data was not loaded; could not resolve GGG ascendancy ID for "${doc.ascendancyName}".`,
      );
    }
    return undefined;
  }

  // Primary: spec's exact classId + ascendClassId
  const cls = treeGraph.classes.find((c) => c.id === spec.classId);
  if (cls && spec.ascendClassId > 0) {
    const asc = cls.ascendancies.find((a) => a.id === spec.ascendClassId);
    if (asc?.internalId) return asc.internalId;
  }

  // Fallback: match doc.ascendancyName across classes (covers newly created builds before spec.ascendClassId syncs)
  const targetAsc = doc.ascendancyName?.trim();
  if (targetAsc && targetAsc.toLowerCase() !== 'none') {
    const targetLower = targetAsc.toLowerCase();
    for (const c of treeGraph.classes) {
      const asc = c.ascendancies.find(
        (a) =>
          a.name.toLowerCase() === targetLower ||
          (a.internalId && a.internalId.toLowerCase() === targetLower),
      );
      if (asc?.internalId) return asc.internalId;
    }
    warnings.push(`Could not map ascendancy "${targetAsc}" to an upstream PoE 2 internal ascendancy ID.`);
  }

  return undefined;
}

interface GemLookupIndexes {
  byGemId: Map<string, PobGemCatalogEntry>;
  byGameId: Map<string, PobGemCatalogEntry>;
  byVariantId: Map<string, PobGemCatalogEntry>;
  byGrantedEffectId: Map<string, PobGemCatalogEntry>;
  byName: Map<string, PobGemCatalogEntry[]>;
}

function buildGemLookup(catalog: PobPlannerCatalog | null | undefined): GemLookupIndexes {
  const byGemId = new Map<string, PobGemCatalogEntry>();
  const byGameId = new Map<string, PobGemCatalogEntry>();
  const byVariantId = new Map<string, PobGemCatalogEntry>();
  const byGrantedEffectId = new Map<string, PobGemCatalogEntry>();
  const byName = new Map<string, PobGemCatalogEntry[]>();

  for (const entry of catalog?.gems ?? []) {
    if (entry.gemId) byGemId.set(entry.gemId.toLowerCase(), entry);
    if (entry.gameId) byGameId.set(entry.gameId.toLowerCase(), entry);
    if (entry.variantId) byVariantId.set(entry.variantId.toLowerCase(), entry);
    if (entry.grantedEffectId) {
      const key = entry.grantedEffectId.toLowerCase();
      if (!byGrantedEffectId.has(key)) byGrantedEffectId.set(key, entry);
    }
    for (const rawName of [entry.name, entry.baseTypeName]) {
      if (!rawName) continue;
      const key = rawName.toLowerCase();
      const list = byName.get(key) ?? [];
      if (!list.includes(entry)) list.push(entry);
      byName.set(key, list);
    }
  }

  return { byGemId, byGameId, byVariantId, byGrantedEffectId, byName };
}

function resolveGemEntry(
  gem: PobGem,
  idx: GemLookupIndexes,
  preferSupport?: boolean,
): PobGemCatalogEntry | null {
  if (gem.gemId) {
    const key = gem.gemId.toLowerCase();
    const hit = idx.byGemId.get(key) ?? idx.byGameId.get(key);
    if (hit) return hit;
  }
  if (gem.variantId) {
    const hit = idx.byVariantId.get(gem.variantId.toLowerCase());
    if (hit) return hit;
  }
  if (gem.skillId) {
    const hit = idx.byGrantedEffectId.get(gem.skillId.toLowerCase());
    if (hit) return hit;
  }
  const nameKey = gem.nameSpec.trim().toLowerCase();
  const candidates = idx.byName.get(nameKey);
  if (candidates && candidates.length > 0) {
    if (preferSupport !== undefined) {
      const exactKind = candidates.find((c) => c.isSupport === preferSupport);
      if (exactKind) return exactKind;
    }
    return candidates[0];
  }
  return null;
}

function formatGemAdditionalText(gem: PobGem, isSupport: boolean): string | undefined {
  if (!Number.isFinite(gem.level) || gem.level <= 0) return undefined;
  const quality = Number.isFinite(gem.quality) && gem.quality > 0 ? gem.quality : 0;
  // Suppress trivial "Level 1" default hint on uncustomized support gems (matching upstream BuildExportPoE2.lua)
  if (isSupport && gem.level === 1 && quality === 0) return undefined;
  return quality > 0 ? `Level ${gem.level}, ${quality}% Quality` : `Level ${gem.level}`;
}

function parseGemLevelAndQuality(
  additionalText: string | undefined,
  isSupport: boolean,
): { level: number; quality: number } {
  const defaultLevel = isSupport ? 1 : 20;
  if (!additionalText) return { level: defaultLevel, quality: 0 };
  const plain = stripInGameMarkupTags(additionalText);
  const lvlMatch = plain.match(/\blevel\s+(\d{1,2})\b/i);
  const qualMatch = plain.match(/\b(\d{1,2})%\s*quality\b/i);
  const level = lvlMatch ? Math.min(40, Math.max(1, Number(lvlMatch[1]))) : defaultLevel;
  const quality = qualMatch ? Math.min(30, Math.max(0, Number(qualMatch[1]))) : 0;
  return { level, quality };
}

/**
 * Exports a single stage (spec, paired skill set, and paired item set) of a {@link PobBuildDocument}
 * into PoE 2's official native `.build` JSON format.
 *
 * @param doc - Source Path of Building build document.
 * @param context - Loaded upstream passive tree graph and planner catalog.
 * @param options - Optional stage index, naming overrides, and level interval.
 * @returns Exported `.build` document, pretty JSON string, sanitized filename, and any non-fatal warnings.
 */
export function exportPobBuildToInGameJson(
  doc: PobBuildDocument,
  context: InGameBuildCodecContext = {},
  options: InGameBuildExportOptions = {},
): InGameBuildExportResult {
  const warnings: string[] = [];
  const stages = resolvePobBuildStages(doc);
  const requestedIdx = options.specIndex ?? doc.activeSpecIndex;
  const clampedIdx = Math.max(0, Math.min(Number.isInteger(requestedIdx) ? requestedIdx : 0, stages.length - 1));
  const stage = stages[clampedIdx];
  const { spec, skillGroups, itemSet, stageTitle } = stage;

  const baseName = (options.nameOverride?.trim() || doc.name.trim() || 'PoE 2 Build').slice(0, 120);
  const includeStage = options.includeStageInName ?? false;
  const displayName =
    includeStage && stageTitle && normalizeStageKey(stageTitle) !== normalizeStageKey(baseName)
      ? `${baseName} - ${stageTitle}`.slice(0, 160)
      : baseName;

  const ascendancy = resolveAscendancyInternalId(doc, spec, context.treeGraph, warnings);

  // ---- Passives: numeric PoB node ID -> PassiveSkills stringId ----
  const nodeById = new Map<number, PobTreeNode>();
  let graphHasStringIds = false;
  for (const node of context.treeGraph?.nodes ?? []) {
    nodeById.set(node.id, node);
    if (node.stringId) graphHasStringIds = true;
  }

  const ws1Set = new Set<number>(spec.weaponSet1Nodes);
  const ws2Set = new Set<number>(spec.weaponSet2Nodes);
  const allNodeIds: number[] = [];
  const seenNodes = new Set<number>();
  for (const id of [...spec.nodes, ...spec.weaponSet1Nodes, ...spec.weaponSet2Nodes]) {
    if (seenNodes.has(id)) continue;
    seenNodes.add(id);
    allNodeIds.push(id);
  }

  const passives: InGameBuildPassive[] = [];
  let unmappedPassives = 0;
  if (allNodeIds.length > 0 && !context.treeGraph) {
    warnings.push(
      `Passive tree data was not loaded; skipped ${allNodeIds.length} passive node(s) on export.`,
    );
  } else if (allNodeIds.length > 0 && !graphHasStringIds) {
    warnings.push(
      `Tree version "${spec.treeVersion}" does not provide GGG PassiveSkills string IDs; update to tree 0_4+ / 1_0 for in-game passive tree export.`,
    );
  } else {
    for (const nodeId of allNodeIds) {
      // Skip synthetic cluster-jewel subgraph IDs (>= 65536), matching upstream BuildExportPoE2.lua
      if (nodeId >= 65536) continue;
      const node = nodeById.get(nodeId);
      if (!node?.stringId) {
        unmappedPassives++;
        continue;
      }
      const weaponSet = ws1Set.has(nodeId) ? 1 : ws2Set.has(nodeId) ? 2 : 0;
      const entry: z.infer<typeof InGameBuildPassiveObjectSchema> = {
        id: node.stringId,
        weapon_set: weaponSet,
      };
      if (options.levelInterval !== undefined) {
        entry.level_interval = options.levelInterval;
      }
      const attrChoice = spec.attributeChoices[String(nodeId)];
      if (attrChoice) {
        const label = attrChoice === 'str' ? '+5 Strength' : attrChoice === 'dex' ? '+5 Dexterity' : '+5 Intelligence';
        entry.additional_text = label;
      }
      passives.push(entry);
    }
    if (unmappedPassives > 0) {
      warnings.push(
        `Skipped ${unmappedPassives} passive node(s) with no matching GGG PassiveSkills string ID in tree ${context.treeGraph?.version ?? spec.treeVersion}.`,
      );
    }
  }

  // ---- Skills & Supports: PoB gem -> BaseItemTypes gameId ----
  const gemIndex = buildGemLookup(context.catalog);
  const skills: InGameBuildSkill[] = [];
  const unmappedGems: string[] = [];
  const skippedMetaGems: string[] = [];

  for (const group of skillGroups) {
    if (!group.enabled || group.gems.length === 0) continue;

    const enabledGems = group.gems.filter((g) => g.enabled);
    if (enabledGems.length === 0) continue;

    // Partition gems into active vs support using the upstream catalog (falling back to slot order)
    const classified = enabledGems.map((gem, i) => {
      const entry = resolveGemEntry(gem, gemIndex);
      const isSupport =
        entry !== null
          ? entry.isSupport
          : i > 0 && /support/i.test(`${gem.nameSpec} ${gem.gemId ?? ''} ${gem.skillId ?? ''}`);
      return { gem, entry, isSupport };
    });

    const activeCandidates = classified.filter((c) => !c.isSupport);
    const activePickIdx = Math.max(0, Math.min(group.mainActiveSkill - 1, activeCandidates.length - 1));
    const activeItem = activeCandidates[activePickIdx] ?? classified[0];
    if (!activeItem) continue;

    const resolvedActive =
      activeItem.entry ?? resolveGemEntry(activeItem.gem, gemIndex, false);
    if (resolvedActive?.isMeta) {
      skippedMetaGems.push(activeItem.gem.nameSpec);
      continue;
    }

    const activeGameId =
      resolvedActive?.gameId ??
      (activeItem.gem.gemId?.startsWith('Metadata/Items/Gems/') ? activeItem.gem.gemId : null);
    if (!activeGameId) {
      unmappedGems.push(activeItem.gem.nameSpec);
      continue;
    }

    const supportEntries: InGameBuildSupport[] = [];
    for (const cand of classified) {
      if (cand.gem === activeItem.gem) continue;
      if (!cand.isSupport) continue;
      const resolvedSup = cand.entry ?? resolveGemEntry(cand.gem, gemIndex, true);
      if (resolvedSup?.isMeta) {
        skippedMetaGems.push(cand.gem.nameSpec);
        continue;
      }
      const supGameId =
        resolvedSup?.gameId ??
        (cand.gem.gemId?.startsWith('Metadata/Items/Gems/') ? cand.gem.gemId : null);
      if (!supGameId) {
        unmappedGems.push(cand.gem.nameSpec);
        continue;
      }
      const supText = formatGemAdditionalText(cand.gem, true);
      if (supText || options.levelInterval !== undefined) {
        const supObj: z.infer<typeof InGameBuildSupportObjectSchema> = { id: supGameId };
        if (options.levelInterval !== undefined) supObj.level_interval = options.levelInterval;
        if (supText) supObj.additional_text = supText;
        supportEntries.push(supObj);
      } else {
        supportEntries.push(supGameId);
      }
    }

    const skillObj: z.infer<typeof InGameBuildSkillObjectSchema> = { id: activeGameId };
    if (options.levelInterval !== undefined) {
      skillObj.level_interval = options.levelInterval;
    }
    const activeText = formatGemAdditionalText(activeItem.gem, false);
    if (activeText) {
      skillObj.additional_text = activeText;
    }
    if (supportEntries.length > 0) {
      skillObj.support_skills = supportEntries;
    }
    skills.push(skillObj);
  }

  if (skippedMetaGems.length > 0) {
    warnings.push(
      `Skipped ${skippedMetaGems.length} meta gem(s) not supported by PoE 2's in-game Build Planner: ${skippedMetaGems.slice(0, 5).join(', ')}.`,
    );
  }
  if (unmappedGems.length > 0) {
    warnings.push(
      `Could not map ${unmappedGems.length} gem(s) to GGG BaseItemTypes IDs: ${unmappedGems.slice(0, 5).join(', ')}.`,
    );
  }

  // ---- Inventory Slots: equipped items in this stage's ItemSet ----
  const slotMap: Record<string, PobInventorySlotMapping> = {
    ...POB_DEFAULT_INVENTORY_SLOT_MAP,
    ...(context.catalog?.inventorySlots ?? {}),
  };
  const itemsById = new Map<number, PobBuildItem>(doc.items.map((it) => [it.id, it]));
  const inventorySlots: InGameBuildInventorySlot[] = [];

  if (itemSet) {
    for (const [pobSlot, itemId] of Object.entries(itemSet.slots)) {
      const mapping = slotMap[pobSlot];
      if (!mapping) continue;
      const item = itemsById.get(itemId);
      if (!item) continue;

      const slotEntry: InGameBuildInventorySlot = {
        inventory_id: mapping.inventoryId,
        slot_x: mapping.slotX,
        slot_y: mapping.slotY ?? 0,
      };
      if (options.levelInterval !== undefined) {
        slotEntry.level_interval = options.levelInterval;
      }
      const isUnique = item.rarity.trim().toLowerCase() === 'unique';
      if (isUnique && item.name.trim()) {
        slotEntry.unique_name = item.name.trim();
        if (options.includeUniqueAdditionalText) {
          slotEntry.additional_text = formatItemAdditionalTextMarkup(item);
        }
      } else {
        slotEntry.additional_text = formatItemAdditionalTextMarkup(item);
      }
      inventorySlots.push(slotEntry);
    }
  }

  const description = doc.notes.trim() ? doc.notes.trim().slice(0, 32_000) : undefined;
  const link = (options.linkOverride ?? doc.sourceUrl)?.trim() || undefined;
  const author = options.author?.trim() || undefined;

  const build: InGameBuildDocument = InGameBuildDocumentSchema.parse({
    name: displayName,
    ...(author ? { author } : {}),
    ...(link ? { link } : {}),
    ...(description ? { description } : {}),
    ...(ascendancy ? { ascendancy } : {}),
    passives,
    skills,
    inventory_slots: inventorySlots,
  });

  const json = `${JSON.stringify(build, null, 2)}\n`;
  const suggestedFilename = sanitizeInGameBuildFilename(displayName);

  return {
    specIndex: clampedIdx,
    stageTitle,
    build,
    json,
    suggestedFilename,
    warnings,
    counts: {
      passives: passives.length,
      skills: skills.length,
      inventorySlots: inventorySlots.length,
    },
  };
}

/**
 * Exports **every** stage (passive tree spec + paired skill/item set) of a {@link PobBuildDocument}
 * as individual `.build` files (`<BuildName> - <StageTitle>.build`, or `<BuildName>.build` when
 * the build has only a single stage), deduplicating any colliding sanitized filenames so no two
 * stages overwrite each other in PoE 2's `BuildPlanner` folder.
 *
 * @param doc - Source Path of Building build document.
 * @param context - Loaded upstream passive tree graph and planner catalog.
 * @param options - Shared export options (author, link, etc.).
 * @returns One {@link InGameBuildExportResult} per stage in spec order.
 */
export function exportPobBuildStagesToInGameJson(
  doc: PobBuildDocument,
  context: InGameBuildCodecContext = {},
  options: Omit<InGameBuildExportOptions, 'specIndex'> = {},
): InGameBuildExportResult[] {
  const stages = resolvePobBuildStages(doc);
  const multiStage = stages.length > 1;
  const usedFilenames = new Set<string>();
  const results: InGameBuildExportResult[] = [];

  for (const stage of stages) {
    const exported = exportPobBuildToInGameJson(doc, context, {
      ...options,
      specIndex: stage.specIndex,
      includeStageInName: options.includeStageInName ?? multiStage,
    });

    // Guarantee unique sanitized filenames across stages even if two specs share a title
    let filename = exported.suggestedFilename;
    if (usedFilenames.has(filename.toLowerCase())) {
      const stem = filename.replace(/\.build$/i, '');
      let suffix = 2;
      while (usedFilenames.has(`${stem} (${suffix}).build`.toLowerCase())) {
        suffix++;
      }
      filename = `${stem} (${suffix}).build`;
    }
    usedFilenames.add(filename.toLowerCase());
    results.push({ ...exported, suggestedFilename: filename });
  }

  return results;
}

function buildReverseSlotLookup(
  catalog: PobPlannerCatalog | null | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  const merged: Record<string, PobInventorySlotMapping> = {
    ...POB_DEFAULT_INVENTORY_SLOT_MAP,
    ...(catalog?.inventorySlots ?? {}),
  };
  for (const [pobSlot, coord] of Object.entries(merged)) {
    const key = `${coord.inventoryId.toLowerCase()}:${coord.slotX}`;
    if (!map.has(key)) map.set(key, pobSlot);
  }
  // Compatibility alias from official GGG spec docs & community exporters (e.g. Maxroll):
  // `Flask2` (slot_x 0) maps to PoB's `Flask 2` alongside upstream's `Flask1` (slot_x 1).
  map.set('flask2:0', 'Flask 2');
  return map;
}

function resolveAscendancyFromInGameId(
  ascendancyId: string | undefined,
  treeGraph: PobTreeGraph | null | undefined,
  warnings: string[],
): { cls?: PobTreeClassInfo; asc?: PobTreeAscendancy } {
  const trimmed = ascendancyId?.trim();
  if (!trimmed || !treeGraph) return {};
  const needle = trimmed.toLowerCase();

  for (const cls of treeGraph.classes) {
    for (const asc of cls.ascendancies) {
      if (
        (asc.internalId && asc.internalId.toLowerCase() === needle) ||
        asc.name.toLowerCase() === needle
      ) {
        return { cls, asc };
      }
    }
    // Some community `.build` files put a base class name in `ascendancy`
    if (cls.name.toLowerCase() === needle) {
      return { cls };
    }
  }
  warnings.push(`Unknown ascendancy ID "${trimmed}" in .build file.`);
  return {};
}

function extractMaxLevel(interval: InGameBuildLevelInterval | undefined): number | null {
  if (interval === undefined) return null;
  if (typeof interval === 'number') return interval;
  return interval.length > 0 ? Math.max(...interval) : null;
}

function extractIntervalBounds(
  interval: InGameBuildLevelInterval | undefined,
): [number, number] | null {
  if (interval === undefined) return null;
  if (typeof interval === 'number') return [interval, interval];
  if (interval.length === 1) return [interval[0], 100];
  return [Math.min(interval[0], interval[1]), Math.max(interval[0], interval[1])];
}

function fallbackGemNameFromId(gameId: string): string {
  const leaf = gameId.split('/').pop() ?? gameId;
  const stripped = leaf.replace(/^(?:SkillGem|SupportGem|MetaGem)/i, '');
  const spaced = stripped.replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim();
  return spaced || leaf || 'Unknown Gem';
}

function synthesizeItemFromInGameSlot(
  slot: InGameBuildInventorySlot,
  pobSlot: string,
  uniqueByName: Map<string, PobUniqueCatalogEntry>,
  warnings: string[],
): Omit<PobBuildItem, 'id'> | null {
  if (slot.unique_name) {
    const template = uniqueByName.get(slot.unique_name.trim().toLowerCase());
    if (template) {
      return {
        rawText: template.rawText,
        name: template.name,
        baseType: template.baseType,
        rarity: 'Unique',
      };
    }
    warnings.push(`Unique item "${slot.unique_name}" (${pobSlot}) was not found in upstream Uniques data; created a placeholder item.`);
    const extraPlain = slot.additional_text ? stripInGameMarkupTags(slot.additional_text) : '';
    const extraLines = extraPlain
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && l.toLowerCase() !== slot.unique_name!.trim().toLowerCase());
    const rawLines = ['Rarity: Unique', slot.unique_name.trim(), ...extraLines];
    return {
      rawText: rawLines.join('\n'),
      name: slot.unique_name.trim(),
      baseType: extraLines[0] ?? '',
      rarity: 'Unique',
    };
  }

  if (!slot.additional_text) return null;

  const plainLines = stripInGameMarkupTags(slot.additional_text)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (plainLines.length === 0) return null;

  // Infer rarity from opening color tag if present, defaulting to Rare
  const rarity = /<unique>/i.test(slot.additional_text)
    ? 'Unique'
    : /<blue>\{<b>/i.test(slot.additional_text)
      ? 'Magic'
      : /<white>\{<b>/i.test(slot.additional_text)
        ? 'Normal'
        : 'Rare';

  const name = plainLines[0].slice(0, 120);
  const baseType = (plainLines[1] && !/[+\d%]/.test(plainLines[1]) ? plainLines[1] : plainLines[0]).slice(0, 120);
  const modStartIdx = baseType === plainLines[1] ? 2 : 1;
  const modLines = plainLines.slice(modStartIdx);
  const rawLines = [
    `Rarity: ${rarity}`,
    name,
    ...(baseType && baseType !== name ? [baseType] : []),
    ...(modLines.length > 0 ? ['Implicits: 0', ...modLines] : []),
  ];

  return {
    rawText: rawLines.join('\n'),
    name,
    baseType,
    rarity,
  };
}

/**
 * Imports a Path of Exile 2 native `.build` JSON string into a validated {@link PobBuildDocument},
 * enforcing strict byte size and Zod schema limits and emitting non-fatal warnings for any
 * unmapped passive, gem, or inventory slot IDs.
 *
 * @param jsonText - Raw UTF-8 `.build` JSON file text.
 * @param context - Loaded upstream passive tree graph and planner catalog.
 * @param options - Optional local build ID, name override, tree version fallback, and clock.
 * @returns Imported {@link PobBuildDocument}, parsed source JSON, and any non-fatal warnings.
 * @throws `Error` when `jsonText` exceeds {@link POB_INGAME_BUILD_MAX_BYTES}, is invalid JSON, or fails schema validation.
 */
export function importInGameBuildJsonToPob(
  jsonText: string,
  context: InGameBuildCodecContext = {},
  options: InGameBuildImportOptions = {},
): InGameBuildImportResult {
  const byteLength = utf8Encoder.encode(jsonText).byteLength;
  if (byteLength > POB_INGAME_BUILD_MAX_BYTES) {
    throw new Error(
      `In-game .build file is too large (${byteLength} bytes; limit ${POB_INGAME_BUILD_MAX_BYTES} bytes).`,
    );
  }

  const trimmed = jsonText.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new Error('In-game .build file is empty.');
  }

  let rawParsed: unknown;
  try {
    rawParsed = JSON.parse(trimmed);
  } catch (err) {
    throw new Error(
      `Invalid .build JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const validated = InGameBuildDocumentSchema.safeParse(rawParsed);
  if (!validated.success) {
    const firstIssue = validated.error.issues[0];
    const loc = firstIssue?.path?.join('.') || 'root';
    throw new Error(`Invalid .build file schema at "${loc}": ${firstIssue?.message ?? 'validation failed'}.`);
  }

  const source = validated.data;
  const warnings: string[] = [];
  const nowMs = options.nowMs ?? Date.now();
  const treeGraph = context.treeGraph ?? null;
  const treeVersion = treeGraph?.version ?? options.defaultTreeVersion ?? '1_0';

  // ---- Class & Ascendancy ----
  const ascMatch = resolveAscendancyFromInGameId(source.ascendancy, treeGraph, warnings);
  let resolvedClass: PobTreeClassInfo | undefined = ascMatch.cls;
  const resolvedAsc: PobTreeAscendancy | undefined = ascMatch.asc;

  // ---- Passives: PassiveSkills stringId -> numeric PoB node ID ----
  const nodeByStringId = new Map<string, PobTreeNode>();
  for (const node of treeGraph?.nodes ?? []) {
    if (node.stringId) {
      nodeByStringId.set(node.stringId.toLowerCase(), node);
    }
  }

  interface ResolvedPassiveEntry {
    nodeId: number;
    weaponSet: number;
    interval: [number, number] | null;
  }

  const resolvedPassives: ResolvedPassiveEntry[] = [];
  let unmappedPassives = 0;
  let maxDetectedLevel = 0;

  for (const rawPassive of source.passives ?? []) {
    const passiveId = typeof rawPassive === 'string' ? rawPassive : rawPassive.id;
    const weaponSet = typeof rawPassive === 'string' ? 0 : (rawPassive.weapon_set ?? 0);
    const interval = typeof rawPassive === 'string' ? null : extractIntervalBounds(rawPassive.level_interval);
    const lvlMax = typeof rawPassive === 'string' ? null : extractMaxLevel(rawPassive.level_interval);
    if (lvlMax !== null && lvlMax > maxDetectedLevel) maxDetectedLevel = lvlMax;

    const node = nodeByStringId.get(passiveId.trim().toLowerCase());
    if (!node) {
      unmappedPassives++;
      continue;
    }
    resolvedPassives.push({ nodeId: node.id, weaponSet, interval });
  }

  if (unmappedPassives > 0) {
    warnings.push(
      `Skipped ${unmappedPassives} passive node(s) whose PassiveSkills string ID was not found in tree ${treeVersion}.`,
    );
  }

  // If ascendancy was omitted, infer base class from any allocated class-start or ascendancy node
  if (!resolvedClass && treeGraph && resolvedPassives.length > 0) {
    const allocatedIds = new Set(resolvedPassives.map((p) => p.nodeId));
    resolvedClass = treeGraph.classes.find((c) => allocatedIds.has(c.startNodeId));
  }

  const className = resolvedClass?.name ?? 'Ranger';
  const ascendancyName = resolvedAsc?.name ?? 'None';
  const classId = resolvedClass?.id ?? 0;
  const ascendClassId = resolvedAsc?.id ?? 0;

  const buildSpecFromEntries = (title: string, entries: ResolvedPassiveEntry[]): PobTreeSpec => {
    const nodeSet = new Set<number>();
    const ws1: number[] = [];
    const ws2: number[] = [];
    if (resolvedClass?.startNodeId && entries.length > 0) {
      nodeSet.add(resolvedClass.startNodeId);
    }
    for (const entry of entries) {
      nodeSet.add(entry.nodeId);
      if (entry.weaponSet === 1 && !ws1.includes(entry.nodeId)) ws1.push(entry.nodeId);
      if (entry.weaponSet === 2 && !ws2.includes(entry.nodeId)) ws2.push(entry.nodeId);
    }
    return {
      title,
      treeVersion,
      classId,
      ascendClassId,
      nodes: [...nodeSet],
      plannedNodes: [],
      weaponSet1Nodes: ws1,
      weaponSet2Nodes: ws2,
      sockets: {},
      attributeChoices: {},
    };
  };

  // Detect progressive leveling stages if passives specify multiple distinct upper-level bounds
  const upperBounds = new Set<number>();
  for (const p of resolvedPassives) {
    if (p.interval && p.interval[1] > 0 && p.interval[1] <= 100) {
      upperBounds.add(p.interval[1]);
    }
  }
  const treeSpecs: PobTreeSpec[] = [];
  if (upperBounds.size >= 2 && upperBounds.size <= 12) {
    const sortedBounds = [...upperBounds].sort((a, b) => a - b);
    for (const bound of sortedBounds) {
      const stageEntries = resolvedPassives.filter(
        (p) => !p.interval || (p.interval[0] <= bound && p.interval[1] >= bound),
      );
      treeSpecs.push(buildSpecFromEntries(`Level ${bound}`, stageEntries));
    }
  } else {
    treeSpecs.push(buildSpecFromEntries('Default', resolvedPassives));
  }

  // ---- Skills & Supports: BaseItemTypes gameId -> PoB gem ----
  const gemIndex = buildGemLookup(context.catalog);
  const skillGroups: PobSkillGroup[] = [];
  const unmappedGems: string[] = [];

  for (const rawSkill of source.skills ?? []) {
    const skillId = typeof rawSkill === 'string' ? rawSkill : rawSkill.id;
    const skillText = typeof rawSkill === 'string' ? undefined : rawSkill.additional_text;
    const rawSupports = typeof rawSkill === 'string' ? [] : (rawSkill.support_skills ?? []);
    const lvlMax = typeof rawSkill === 'string' ? null : extractMaxLevel(rawSkill.level_interval);
    if (lvlMax !== null && lvlMax > maxDetectedLevel) maxDetectedLevel = lvlMax;

    const activeEntry = gemIndex.byGameId.get(skillId.toLowerCase()) ?? gemIndex.byGemId.get(skillId.toLowerCase());
    if (!activeEntry) unmappedGems.push(skillId);
    const activeLq = parseGemLevelAndQuality(skillText, false);

    const gems: PobGem[] = [
      {
        nameSpec: activeEntry?.name ?? fallbackGemNameFromId(skillId),
        gemId: activeEntry?.gemId ?? skillId,
        variantId: activeEntry?.variantId,
        skillId: activeEntry?.grantedEffectId,
        level: activeLq.level,
        quality: activeLq.quality,
        enabled: true,
        count: 1,
      },
    ];

    for (const rawSup of rawSupports) {
      const supId = typeof rawSup === 'string' ? rawSup : rawSup.id;
      const supText = typeof rawSup === 'string' ? undefined : rawSup.additional_text;
      const supEntry = gemIndex.byGameId.get(supId.toLowerCase()) ?? gemIndex.byGemId.get(supId.toLowerCase());
      if (!supEntry) unmappedGems.push(supId);
      const supLq = parseGemLevelAndQuality(supText, true);

      gems.push({
        nameSpec: supEntry?.name ?? fallbackGemNameFromId(supId),
        gemId: supEntry?.gemId ?? supId,
        variantId: supEntry?.variantId,
        skillId: supEntry?.grantedEffectId,
        level: supLq.level,
        quality: supLq.quality,
        enabled: true,
        count: 1,
      });
    }

    skillGroups.push({
      label: '',
      slot: '',
      enabled: true,
      includeInFullDps: true,
      mainActiveSkill: 1,
      gems,
    });
  }

  if (unmappedGems.length > 0) {
    warnings.push(
      `Imported ${unmappedGems.length} gem(s) using fallback names (not found in upstream Gems catalog): ${unmappedGems.slice(0, 5).join(', ')}.`,
    );
  }

  // ---- Inventory Slots ----
  const reverseSlots = buildReverseSlotLookup(context.catalog);
  const uniqueByName = new Map<string, PobUniqueCatalogEntry>();
  for (const uniq of context.catalog?.uniques ?? []) {
    uniqueByName.set(uniq.name.trim().toLowerCase(), uniq);
  }

  const items: PobBuildItem[] = [];
  const slotsMap: Record<string, number> = {};
  const unknownSlots: string[] = [];

  for (const invSlot of source.inventory_slots ?? []) {
    const lvlMax = extractMaxLevel(invSlot.level_interval);
    if (lvlMax !== null && lvlMax > maxDetectedLevel) maxDetectedLevel = lvlMax;

    const coordKey = `${invSlot.inventory_id.trim().toLowerCase()}:${invSlot.slot_x ?? 0}`;
    const pobSlot = reverseSlots.get(coordKey);
    if (!pobSlot) {
      unknownSlots.push(`${invSlot.inventory_id}[${invSlot.slot_x ?? 0}]`);
      continue;
    }

    const builtItem = synthesizeItemFromInGameSlot(invSlot, pobSlot, uniqueByName, warnings);
    if (!builtItem) continue;

    const itemId = items.length + 1;
    items.push({ id: itemId, ...builtItem });
    slotsMap[pobSlot] = itemId;
  }

  if (unknownSlots.length > 0) {
    warnings.push(`Skipped ${unknownSlots.length} unrecognized inventory slot(s): ${unknownSlots.slice(0, 5).join(', ')}.`);
  }

  // Infer character level from highest level_interval, else passive count heuristic, else 1
  const inferredLevel =
    maxDetectedLevel >= 1 && maxDetectedLevel <= 100
      ? maxDetectedLevel
      : resolvedPassives.length > 0
        ? Math.min(100, Math.max(1, resolvedPassives.length))
        : 1;

  const noteParts: string[] = [];
  if (source.author?.trim()) noteParts.push(`Author: ${source.author.trim()}`);
  if (source.description?.trim()) noteParts.push(source.description.trim());

  const activeSpecIndex = Math.max(0, treeSpecs.length - 1);
  const doc = PobBuildDocumentSchema.parse({
    id: options.id ?? `pob_${nowMs}`,
    name: (options.name?.trim() || source.name).slice(0, 120),
    className,
    ascendancyName,
    level: inferredLevel,
    notes: noteParts.join('\n\n'),
    sourceUrl: source.link?.trim() || undefined,
    mainSocketGroup: 1,
    activeSpecIndex,
    activeItemSetId: 1,
    activeSkillSetId: 1,
    treeSpecs,
    items,
    itemSets: [{ id: 1, title: 'Default', slots: slotsMap }],
    skillGroups,
    skillSets: [{ id: 1, title: 'Default', skillGroups }],
    config: { enemyIsBoss: 'None', entries: {} },
    passthroughXml: [],
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  });

  return {
    doc,
    sourceBuild: source,
    warnings,
  };
}
