/**
 * Pure TypeScript Path of Building (PoE 2) step-by-step Build Migration planner:
 *
 * Computes a safe, ordered transition plan from a character's current progress (another saved
 * build, an earlier stage/snapshot of the same build, or a live character level/progress baseline)
 * into a target PoB 2 build — covering level/ascendancy prerequisites, connectivity-safe passive
 * refund and allocation ordering, priority-ordered gear swaps (with parsed prefixes/suffixes and
 * level gates), and skill/support gem transitions.
 *
 * Zero `node:*` or `electron` imports.
 *
 * @module
 */
import {
  parsePobItemDetails,
  type PobParsedItemDetails,
} from './item-converter.js';
import {
  buildTreeGraphIndex,
  diffPassiveTreeSpecs,
} from './tree-graph.js';
import {
  POB_EQUIPMENT_SLOTS,
  type PobBuildDocument,
  type PobBuildItem,
  type PobCalculationSummary,
  type PobItemSet,
  type PobSkillGroup,
  type PobTreeGraph,
  type PobTreeNode,
  type PobTreeNodeKind,
  type PobTreeSpec,
} from './types.js';

/** Source comparison mode used to generate a {@link PobMigrationPlan}. */
export type PobMigrationMode = 'build-to-build' | 'stage-to-stage' | 'from-progress';

/** Priority bucket controlling safe equipment swap sequencing during build migration. */
export type PobMigrationGearTier = 'foundation' | 'build-enabling' | 'weapons' | 'utility';

/** High-level readiness and gap metrics between current progress and the target build. */
export interface PobMigrationReadiness {
  /** Current character level used as baseline. */
  currentLevel: number;
  /** Target build character level. */
  targetLevel: number;
  /** Positive levels still needed (`Math.max(0, targetLevel - currentLevel)`). */
  levelGap: number;
  /** `true` when source and target use different PoE 2 base classes (cannot respec class). */
  classMismatch: boolean;
  /** Current character class name. */
  sourceClassName: string;
  /** Target build class name. */
  targetClassName: string;
  /** `true` when switching or unlocking an ascendancy is required. */
  ascendancyChange: boolean;
  /** Current ascendancy name (`None` when unascended). */
  sourceAscendancyName: string;
  /** Target ascendancy name (`None` when unascended). */
  targetAscendancyName: string;
  /** Number of allocated passive nodes to refund. */
  passiveRefundCount: number;
  /** Number of new passive nodes to allocate. */
  passiveAllocateCount: number;
  /** Number of passive nodes kept unchanged. */
  passiveSharedCount: number;
  /** Net passive points needed (`passiveAllocateCount - passiveRefundCount`). */
  passiveNetDelta: number;
  /** Number of ascendancy passive nodes to allocate. */
  ascendancyNodesCount: number;
  /** Number of equipment slots that change between current and target. */
  gearSwapCount: number;
  /** Number of target items whose `LevelReq` exceeds `currentLevel`. */
  levelGatedGearCount: number;
  /** Number of new active/support gems to acquire. */
  gemAddCount: number;
  /** Number of existing gems that need higher level/quality. */
  gemUpgradeCount: number;
  /** Number of currently used gems that can be removed. */
  gemRemoveCount: number;
  /** Human-readable migration blockers and safety notices. */
  warnings: string[];
}

/** One passive node entry in the ordered refund or allocation sequence. */
export interface PobMigrationPassiveNode {
  /** Numeric PoE 2 passive skill ID. */
  nodeId: number;
  /** Exact upstream passive node name (for PoE 2 `Ctrl+F` search). */
  name: string;
  /** Visual/mechanical node kind. */
  kind: PobTreeNodeKind;
  /** Modifier lines granted by this node. */
  stats: string[];
  /** `true` when this node belongs to an ascendancy cluster. */
  isAscendancy: boolean;
  /** Optional ascendancy display name. */
  ascendancyName?: string;
}

/** One ordered equipment slot swap in the migration plan. */
export interface PobMigrationGearStep {
  /** Stable step identifier (`gear:<slot>`). */
  id: string;
  /** PoE 2 equipment slot name. */
  slot: string;
  /** Kind of slot change required. */
  action: 'equip' | 'replace' | 'unequip';
  /** Safety tier determining swap order. */
  priorityTier: PobMigrationGearTier;
  /** Short explanation of why this slot belongs in this tier. */
  reason: string;
  /** Currently equipped item details, if any. */
  currentItem?: PobParsedItemDetails;
  /** Target item details, if equipping or replacing. */
  targetItem?: PobParsedItemDetails;
  /** `true` when the target item's `LevelReq` exceeds the character's current level. */
  levelGated: boolean;
  /** Required level of the target item when known. */
  requiredLevel?: number;
}

/** One skill or support gem change required during migration. */
export interface PobMigrationGemStep {
  /** Stable step identifier. */
  id: string;
  /** Change type. */
  action: 'add-group' | 'add-gem' | 'level-gem' | 'remove-gem';
  /** Skill group label or primary active skill name. */
  groupLabel: string;
  /** `true` when this belongs to the target build's main DPS socket group. */
  isMainSkill: boolean;
  /** Gem display name. */
  gemName: string;
  /** Current gem level when upgrading an existing gem. */
  currentLevel?: number;
  /** Target gem level. */
  targetLevel: number;
  /** Target gem quality percentage. */
  targetQuality: number;
  /** Short actionable note. */
  note: string;
}

/** One checkable step inside a {@link PobMigrationPhase}. */
export interface PobMigrationStep {
  /** Stable deterministic step ID for persisted checklist tracking. */
  id: string;
  /** Concise imperative step headline. */
  title: string;
  /** Detailed guidance, stats, or prerequisite context. */
  detail: string;
  /** Short visual category badge (e.g. `Refund`, `Allocate`, `Foundation`, `Unique`, `Main Skill`). */
  badge: string;
  /** Severity/emphasis tone for styling. */
  tone: 'info' | 'amber' | 'emerald' | 'rose' | 'sky' | 'purple';
  /** Optional exact string to copy for PoE 2 `Ctrl+F` search or trade filtering. */
  copyText?: string;
  /** Optional passive node ID associated with this step. */
  nodeId?: number;
  /** Optional equipment slot associated with this step. */
  slot?: string;
  /** `true` when blocked until the character reaches a higher level. */
  blockedByLevel?: boolean;
}

/** One logical phase in the step-by-step migration guide. */
export interface PobMigrationPhase {
  /** Stable phase identifier. */
  id: string;
  /** 1-based phase sequence number. */
  order: number;
  /** Phase title. */
  title: string;
  /** Short summary explaining the purpose and safety rule of this phase. */
  summary: string;
  /** Ordered checkable steps inside this phase. */
  steps: PobMigrationStep[];
}

/** Complete deterministic step-by-step migration plan into a target PoB 2 build. */
export interface PobMigrationPlan {
  /** Deterministic persistence key for step completion checkboxes. */
  planKey: string;
  /** Source comparison mode. */
  mode: PobMigrationMode;
  /** Human-readable label of the starting character state. */
  sourceLabel: string;
  /** Human-readable label of the target build/stage. */
  targetLabel: string;
  /** Readiness summary, gap counts, and warnings. */
  readiness: PobMigrationReadiness;
  /** Safe leaves-first passive node refund order. */
  refundNodes: PobMigrationPassiveNode[];
  /** Safe frontier-outward passive node allocation order. */
  allocateNodes: PobMigrationPassiveNode[];
  /** Ordered passive node IDs ready to push into the Next Passive Nodes HUD (`plannedNodes`). */
  allocateOrderNodeIds: number[];
  /** Priority-ordered gear transitions. */
  gearSteps: PobMigrationGearStep[];
  /** Skill and support gem transitions. */
  gemSteps: PobMigrationGemStep[];
  /** Checkable step-by-step phases rendered in the Migrate tab. */
  phases: PobMigrationPhase[];
}

/** Input options for {@link buildPobMigrationPlan}. */
export interface PobMigrationPlanInput {
  /** Target PoB 2 build to migrate into. */
  targetBuild: PobBuildDocument;
  /** Optional 0-based tree spec index on `targetBuild` (defaults to `targetBuild.activeSpecIndex`). */
  targetSpecIndex?: number;
  /** Optional item-set ID on `targetBuild` (defaults to `targetBuild.activeItemSetId`). */
  targetItemSetId?: number;
  /** Optional source build representing current character progress (`null`/`undefined` = from-progress mode). */
  sourceBuild?: PobBuildDocument | null;
  /** Optional 0-based tree spec index on `sourceBuild` (defaults to `sourceBuild.activeSpecIndex`). */
  sourceSpecIndex?: number;
  /** Optional item-set ID on `sourceBuild` (defaults to `sourceBuild.activeItemSetId`). */
  sourceItemSetId?: number;
  /** Optional live character level override (for example from `Client.txt` or user input). */
  currentLevelOverride?: number;
  /** Optional current ascendancy override in from-progress mode. */
  currentAscendancyOverride?: string;
  /** Optional resolved passive tree graph for node names, stats, and BFS connectivity ordering. */
  treeGraph?: PobTreeGraph | null;
  /** Optional cached calculation summary for the source build. */
  sourceSummary?: PobCalculationSummary | null;
  /** Optional cached calculation summary for the target build. */
  targetSummary?: PobCalculationSummary | null;
}

const FOUNDATION_SLOTS = new Set([
  'Amulet',
  'Ring 1',
  'Ring 2',
  'Belt',
  'Body Armour',
  'Helmet',
  'Gloves',
  'Boots',
]);
const WEAPON_SLOTS = new Set(['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap']);
const UTILITY_SLOTS = new Set(['Flask 1', 'Flask 2', 'Charm 1', 'Charm 2', 'Charm 3']);

const TIER_ORDER: Record<PobMigrationGearTier, number> = {
  foundation: 1,
  'build-enabling': 2,
  weapons: 3,
  utility: 4,
};

function resolveSpec(doc: PobBuildDocument, index?: number): PobTreeSpec | undefined {
  const idx = index ?? doc.activeSpecIndex;
  return doc.treeSpecs[idx] ?? doc.treeSpecs[0];
}

function resolveItemSet(doc: PobBuildDocument, itemSetId?: number): PobItemSet | undefined {
  const id = itemSetId ?? doc.activeItemSetId;
  return doc.itemSets.find((s) => s.id === id) ?? doc.itemSets[0];
}

function indexItemsById(doc: PobBuildDocument): Map<number, PobBuildItem> {
  const m = new Map<number, PobBuildItem>();
  for (const item of doc.items) m.set(item.id, item);
  return m;
}

function resolveSkillGroups(doc: PobBuildDocument): PobSkillGroup[] {
  if (doc.skillSets && doc.skillSets.length > 0) {
    const active = doc.skillSets.find((s) => s.id === doc.activeSkillSetId) ?? doc.skillSets[0];
    if (active && active.skillGroups.length > 0) return active.skillGroups;
  }
  return doc.skillGroups;
}

function toMigrationNode(
  nodeId: number,
  nodeMap: Map<number, PobTreeNode> | null,
): PobMigrationPassiveNode {
  const n = nodeMap?.get(nodeId);
  if (!n) {
    return {
      nodeId,
      name: `Node #${nodeId}`,
      kind: 'normal',
      stats: [],
      isAscendancy: false,
    };
  }
  return {
    nodeId: n.id,
    name: n.name,
    kind: n.kind,
    stats: n.stats,
    isAscendancy: Boolean(n.ascendancyName),
    ascendancyName: n.ascendancyName,
  };
}

function computeBfsDistances(
  nodeMap: Map<number, PobTreeNode>,
  allowedNodes: ReadonlySet<number>,
  seeds: readonly number[],
): Map<number, number> {
  const dist = new Map<number, number>();
  const queue: number[] = [];
  for (const s of seeds) {
    if (!allowedNodes.has(s) || dist.has(s)) continue;
    dist.set(s, 0);
    queue.push(s);
  }
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const d = dist.get(cur) ?? 0;
    const node = nodeMap.get(cur);
    if (!node) continue;
    const pool = node.ascendancyName ?? null;
    for (const nb of node.neighbors) {
      if (!allowedNodes.has(nb) || dist.has(nb)) continue;
      const nbNode = nodeMap.get(nb);
      if (!nbNode || (nbNode.ascendancyName ?? null) !== pool) continue;
      dist.set(nb, d + 1);
      queue.push(nb);
    }
  }
  return dist;
}

function orderPassiveMigration(
  sourceNodes: readonly number[],
  targetNodes: readonly number[],
  treeGraph: PobTreeGraph | null | undefined,
  targetClassId: number,
  targetAscendClassId: number,
): {
  refundNodes: PobMigrationPassiveNode[];
  allocateNodes: PobMigrationPassiveNode[];
  sharedCount: number;
} {
  const diff = diffPassiveTreeSpecs(sourceNodes, targetNodes);
  const index = treeGraph ? buildTreeGraphIndex(treeGraph, 420) : null;
  const nodeMap = index?.byId ?? null;

  const cls = treeGraph?.classes.find((c) => c.id === targetClassId);
  const asc = cls?.ascendancies.find((a) => a.id === targetAscendClassId);
  const rootIds = new Set<number>();
  if (cls?.startNodeId !== undefined) rootIds.add(cls.startNodeId);
  if (asc?.startNodeId !== undefined) rootIds.add(asc.startNodeId);

  // Exclude root start nodes from refund/allocate lists
  const isStructuralStart = (id: number): boolean => {
    if (rootIds.has(id)) return true;
    const n = nodeMap?.get(id);
    return n?.kind === 'class-start' || n?.kind === 'ascendancy-start';
  };

  const rawRefundIds = diff.removed.filter((id) => !isStructuralStart(id));
  const rawAllocateIds = diff.added.filter((id) => !isStructuralStart(id));

  let orderedRefundIds = [...rawRefundIds];
  let orderedAllocateIds = [...rawAllocateIds];

  if (nodeMap && treeGraph) {
    // Refund order: leaves-first (farthest BFS distance from class/ascendancy roots first)
    const sourceSet = new Set<number>(sourceNodes);
    const refundSeeds = [...rootIds, ...diff.shared].filter((id) => sourceSet.has(id));
    const sourceDist = computeBfsDistances(nodeMap, sourceSet, refundSeeds);
    orderedRefundIds.sort((a, b) => {
      const da = sourceDist.get(a) ?? 9999;
      const db = sourceDist.get(b) ?? 9999;
      if (db !== da) return db - da;
      return a - b;
    });

    // Allocate order: connected BFS outward from shared/root nodes inside target subgraph
    const targetSet = new Set<number>([...targetNodes, ...rootIds]);
    const allocSeeds = [...rootIds, ...diff.shared].filter((id) => targetSet.has(id));
    const targetDist = computeBfsDistances(nodeMap, targetSet, allocSeeds);

    // Order main-tree nodes first (BFS distance ascending, attributes & notables prioritized at equal distance),
    // followed by ascendancy nodes ordered outward from ascendancy-start.
    const kindWeight = (kind: PobTreeNodeKind): number => {
      switch (kind) {
        case 'attribute':
          return 0;
        case 'keystone':
          return 1;
        case 'notable':
          return 2;
        case 'socket':
          return 3;
        default:
          return 4;
      }
    };

    orderedAllocateIds.sort((a, b) => {
      const na = nodeMap.get(a);
      const nb = nodeMap.get(b);
      const aAsc = Boolean(na?.ascendancyName);
      const bAsc = Boolean(nb?.ascendancyName);
      if (aAsc !== bAsc) return aAsc ? 1 : -1;
      const da = targetDist.get(a) ?? 9999;
      const db = targetDist.get(b) ?? 9999;
      if (da !== db) return da - db;
      const wa = na ? kindWeight(na.kind) : 5;
      const wb = nb ? kindWeight(nb.kind) : 5;
      if (wa !== wb) return wa - wb;
      return a - b;
    });
  }

  return {
    refundNodes: orderedRefundIds.map((id) => toMigrationNode(id, nodeMap)),
    allocateNodes: orderedAllocateIds.map((id) => toMigrationNode(id, nodeMap)),
    sharedCount: diff.shared.length,
  };
}

function classifyGearPriority(slot: string, targetDetails?: PobParsedItemDetails): {
  tier: PobMigrationGearTier;
  reason: string;
} {
  if (UTILITY_SLOTS.has(slot)) {
    return { tier: 'utility', reason: 'Utility flask/charm polish once core build is online' };
  }
  const isUnique = targetDetails?.rarity.toLowerCase() === 'unique';
  const allModText = targetDetails
    ? [
        ...targetDetails.implicits,
        ...targetDetails.runes,
        ...targetDetails.prefixes,
        ...targetDetails.suffixes,
        ...targetDetails.uniqueMods,
      ]
        .map((m) => m.text)
        .join(' ')
    : '';
  const hasFoundationStats = /\b(?:resistance|strength|dexterity|intelligence|all attributes|spirit|maximum life|energy shield)\b/i.test(
    allModText,
  );

  if (WEAPON_SLOTS.has(slot)) {
    if (isUnique && !hasFoundationStats) {
      return {
        tier: 'build-enabling',
        reason: 'Build-defining unique weapon/offhand — ensure attribute requirements are met first',
      };
    }
    return {
      tier: 'weapons',
      reason: 'Primary DPS weapon/offhand swap after attributes & resistances are stabilized',
    };
  }
  if (isUnique) {
    return {
      tier: 'build-enabling',
      reason: 'Build-enabling unique piece — equip once resistance & attribute floor is covered',
    };
  }
  if (FOUNDATION_SLOTS.has(slot) || hasFoundationStats) {
    return {
      tier: 'foundation',
      reason: 'Establishes Resistance, Attribute & Spirit floor before high-requirement swaps',
    };
  }
  return { tier: 'foundation', reason: 'Core defensive & stat foundation slot' };
}

function isSameItem(a?: PobBuildItem, b?: PobBuildItem): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.rawText.trim() === b.rawText.trim();
}

function summarizeItemKeyMods(details: PobParsedItemDetails): string {
  const highlights: string[] = [];
  if (details.prefixes.length > 0) {
    highlights.push(
      `Prefixes: ${details.prefixes
        .slice(0, 3)
        .map((m) => m.text)
        .join('; ')}`,
    );
  }
  if (details.suffixes.length > 0) {
    highlights.push(
      `Suffixes: ${details.suffixes
        .slice(0, 3)
        .map((m) => m.text)
        .join('; ')}`,
    );
  }
  if (details.uniqueMods.length > 0) {
    highlights.push(
      details.uniqueMods
        .slice(0, 3)
        .map((m) => m.text)
        .join('; '),
    );
  }
  if (highlights.length === 0 && details.implicits.length > 0) {
    highlights.push(details.implicits.map((m) => m.text).join('; '));
  }
  return highlights.join(' · ');
}

function buildGemTransitionSteps(
  sourceGroups: readonly PobSkillGroup[],
  targetGroups: readonly PobSkillGroup[],
  targetMainSocketGroup: number,
): {
  steps: PobMigrationGemStep[];
  addCount: number;
  upgradeCount: number;
  removeCount: number;
} {
  const sourceGems = new Map<string, { name: string; level: number; quality: number }>();
  for (const g of sourceGroups) {
    if (!g.enabled) continue;
    for (const gem of g.gems) {
      if (!gem.enabled) continue;
      const key = gem.nameSpec.trim().toLowerCase();
      const prev = sourceGems.get(key);
      if (!prev || gem.level > prev.level) {
        sourceGems.set(key, { name: gem.nameSpec.trim(), level: gem.level, quality: gem.quality });
      }
    }
  }

  const targetSeen = new Set<string>();
  const steps: PobMigrationGemStep[] = [];
  let addCount = 0;
  let upgradeCount = 0;
  let removeCount = 0;

  // Order target main DPS skill group first
  const indexedTargetGroups = targetGroups
    .map((group, idx) => ({ group, idx, isMain: idx + 1 === targetMainSocketGroup }))
    .filter((entry) => entry.group.enabled && entry.group.gems.some((g) => g.enabled))
    .sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.idx - b.idx);

  for (const { group, idx, isMain } of indexedTargetGroups) {
    const groupLabel =
      group.label.trim() || group.gems.find((g) => g.enabled)?.nameSpec || `Skill Group ${idx + 1}`;
    for (const gem of group.gems) {
      if (!gem.enabled) continue;
      const key = gem.nameSpec.trim().toLowerCase();
      targetSeen.add(key);
      const existing = sourceGems.get(key);

      if (!existing) {
        addCount++;
        steps.push({
          id: `gem:add:${idx}:${key}`,
          action: gem === group.gems[0] ? 'add-group' : 'add-gem',
          groupLabel,
          isMainSkill: isMain,
          gemName: gem.nameSpec.trim(),
          targetLevel: gem.level,
          targetQuality: gem.quality,
          note: isMain
            ? `Core main-skill link — acquire Lv ${gem.level}${gem.quality > 0 ? ` Q${gem.quality}%` : ''}`
            : `Socket in "${groupLabel}" (Lv ${gem.level}${gem.quality > 0 ? ` Q${gem.quality}%` : ''})`,
        });
      } else if (gem.level - existing.level >= 2 || gem.quality - existing.quality >= 10) {
        upgradeCount++;
        steps.push({
          id: `gem:upgrade:${idx}:${key}`,
          action: 'level-gem',
          groupLabel,
          isMainSkill: isMain,
          gemName: gem.nameSpec.trim(),
          currentLevel: existing.level,
          targetLevel: gem.level,
          targetQuality: gem.quality,
          note: `Upgrade from Lv ${existing.level} Q${existing.quality}% → Lv ${gem.level} Q${gem.quality}%`,
        });
      }
    }
  }

  for (const [key, src] of sourceGems.entries()) {
    if (!targetSeen.has(key)) {
      removeCount++;
      steps.push({
        id: `gem:remove:${key}`,
        action: 'remove-gem',
        groupLabel: 'Current Setup',
        isMainSkill: false,
        gemName: src.name,
        currentLevel: src.level,
        targetLevel: 0,
        targetQuality: 0,
        note: 'No longer used in target build — safe to swap out once target links are ready',
      });
    }
  }

  return { steps, addCount, upgradeCount, removeCount };
}

/**
 * Computes a complete, ordered, GGG-ToS-compliant step-by-step migration guide from a character's
 * current progress (another build, an earlier stage/snapshot, or a live character level baseline)
 * into `input.targetBuild`.
 *
 * @param input - Target build, optional source build/stage, level override, and passive tree graph.
 * @returns Structured {@link PobMigrationPlan} with readiness summary, ordered phases, and HUD queue.
 */
export function buildPobMigrationPlan(input: PobMigrationPlanInput): PobMigrationPlan {
  const { targetBuild, sourceBuild, treeGraph } = input;
  const targetSpecIdx = input.targetSpecIndex ?? targetBuild.activeSpecIndex;
  const targetSpec = resolveSpec(targetBuild, targetSpecIdx);
  const targetItemSet = resolveItemSet(targetBuild, input.targetItemSetId);
  const targetItemsById = indexItemsById(targetBuild);

  const isSameBuildStageCompare = Boolean(sourceBuild && sourceBuild.id === targetBuild.id);
  const mode: PobMigrationMode = !sourceBuild
    ? 'from-progress'
    : isSameBuildStageCompare
      ? 'stage-to-stage'
      : 'build-to-build';

  const sourceSpecIdx = sourceBuild ? (input.sourceSpecIndex ?? sourceBuild.activeSpecIndex) : -1;
  const sourceSpec = sourceBuild ? resolveSpec(sourceBuild, sourceSpecIdx) : undefined;
  const sourceItemSet = sourceBuild ? resolveItemSet(sourceBuild, input.sourceItemSetId) : undefined;
  const sourceItemsById = sourceBuild ? indexItemsById(sourceBuild) : new Map<number, PobBuildItem>();

  const currentLevel = Math.max(
    1,
    Math.min(100, input.currentLevelOverride ?? sourceBuild?.level ?? 1),
  );
  const targetLevel = Math.max(1, Math.min(100, targetBuild.level));
  const levelGap = Math.max(0, targetLevel - currentLevel);

  const sourceClassName = sourceBuild?.className ?? targetBuild.className;
  const targetClassName = targetBuild.className;
  const classMismatch =
    sourceClassName.trim().toLowerCase() !== targetClassName.trim().toLowerCase();

  const sourceAscendancyName =
    input.currentAscendancyOverride ?? sourceBuild?.ascendancyName ?? 'None';
  const targetAscendancyName = targetBuild.ascendancyName || 'None';
  const ascendancyChange =
    targetAscendancyName.toLowerCase() !== 'none' &&
    sourceAscendancyName.trim().toLowerCase() !== targetAscendancyName.trim().toLowerCase();

  const sourceLabel = !sourceBuild
    ? `Current Progress (Lv ${currentLevel} ${sourceAscendancyName !== 'None' ? sourceAscendancyName : sourceClassName})`
    : isSameBuildStageCompare
      ? `${sourceBuild.name} — ${sourceSpec?.title || `Stage ${sourceSpecIdx + 1}`}`
      : `${sourceBuild.name} (Lv ${currentLevel})`;

  const targetLabel =
    targetBuild.treeSpecs.length > 1 && targetSpec?.title
      ? `${targetBuild.name} — ${targetSpec.title}`
      : `${targetBuild.name} (Lv ${targetLevel})`;

  const planKey = [
    mode,
    sourceBuild?.id ?? `lvl${currentLevel}`,
    sourceSpecIdx,
    targetBuild.id,
    targetSpecIdx,
    targetItemSet?.id ?? 1,
  ].join(':');

  // 1. Passive Tree Respec & Allocation Order
  const { refundNodes, allocateNodes, sharedCount } = orderPassiveMigration(
    sourceSpec?.nodes ?? [],
    targetSpec?.nodes ?? [],
    treeGraph,
    targetSpec?.classId ?? 0,
    targetSpec?.ascendClassId ?? 0,
  );
  const ascendancyNodesCount = allocateNodes.filter((n) => n.isAscendancy).length;

  // 2. Ordered Gear Transition Steps
  const gearSteps: PobMigrationGearStep[] = [];
  let levelGatedGearCount = 0;

  for (const slot of POB_EQUIPMENT_SLOTS) {
    const srcId = sourceItemSet?.slots[slot];
    const tgtId = targetItemSet?.slots[slot];
    const srcItem = srcId ? sourceItemsById.get(srcId) : undefined;
    const tgtItem = tgtId ? targetItemsById.get(tgtId) : undefined;

    if (isSameItem(srcItem, tgtItem)) continue;

    const currentDetails = srcItem
      ? parsePobItemDetails(srcItem.rawText, { variant: srcItem.variant })
      : undefined;
    const targetDetails = tgtItem
      ? parsePobItemDetails(tgtItem.rawText, { variant: tgtItem.variant })
      : undefined;

    const requiredLevel = targetDetails?.levelReq;
    const levelGated = Boolean(requiredLevel && requiredLevel > currentLevel);
    if (levelGated) levelGatedGearCount++;

    const action: PobMigrationGearStep['action'] =
      !srcItem && tgtItem ? 'equip' : srcItem && !tgtItem ? 'unequip' : 'replace';
    const { tier, reason } = classifyGearPriority(slot, targetDetails);

    gearSteps.push({
      id: `gear:${slot}`,
      slot,
      action,
      priorityTier: tier,
      reason,
      currentItem: currentDetails,
      targetItem: targetDetails,
      levelGated,
      requiredLevel,
    });
  }

  gearSteps.sort((a, b) => {
    // Non-level-gated swaps come before level-gated swaps within each priority tier
    if (TIER_ORDER[a.priorityTier] !== TIER_ORDER[b.priorityTier]) {
      return TIER_ORDER[a.priorityTier] - TIER_ORDER[b.priorityTier];
    }
    if (a.levelGated !== b.levelGated) return a.levelGated ? 1 : -1;
    return POB_EQUIPMENT_SLOTS.indexOf(a.slot as (typeof POB_EQUIPMENT_SLOTS)[number]) -
      POB_EQUIPMENT_SLOTS.indexOf(b.slot as (typeof POB_EQUIPMENT_SLOTS)[number]);
  });

  // 3. Skill & Support Gem Transitions
  const sourceSkillGroups = sourceBuild ? resolveSkillGroups(sourceBuild) : [];
  const targetSkillGroups = resolveSkillGroups(targetBuild);
  const gemPlan = buildGemTransitionSteps(
    sourceSkillGroups,
    targetSkillGroups,
    targetBuild.mainSocketGroup,
  );

  // 4. Warnings & Readiness Summary
  const warnings: string[] = [];
  if (classMismatch) {
    warnings.push(
      `Class mismatch: current character is ${sourceClassName}, but target build requires ${targetClassName} (base class cannot be respecced in PoE 2).`,
    );
  }
  if (levelGap > 0) {
    warnings.push(
      `Character is ${levelGap} level${levelGap === 1 ? '' : 's'} below target (Lv ${currentLevel} → Lv ${targetLevel}).`,
    );
  }
  if (levelGatedGearCount > 0) {
    warnings.push(
      `${levelGatedGearCount} target item${levelGatedGearCount === 1 ? '' : 's'} require a higher character level than Lv ${currentLevel}.`,
    );
  }
  if (input.targetSummary && input.targetSummary.unmetRequirements.length > 0) {
    warnings.push(
      `Target build currently reports unmet requirements: ${input.targetSummary.unmetRequirements.join(', ')}.`,
    );
  }
  if (
    input.sourceSummary &&
    input.targetSummary &&
    input.targetSummary.spiritReserved > input.sourceSummary.spirit
  ) {
    warnings.push(
      `Target persistent buffs reserve ${input.targetSummary.spiritReserved} Spirit, exceeding your current ${input.sourceSummary.spirit} Spirit pool — secure Spirit gear/quest rewards before enabling all buffs.`,
    );
  }

  const readiness: PobMigrationReadiness = {
    currentLevel,
    targetLevel,
    levelGap,
    classMismatch,
    sourceClassName,
    targetClassName,
    ascendancyChange,
    sourceAscendancyName,
    targetAscendancyName,
    passiveRefundCount: refundNodes.length,
    passiveAllocateCount: allocateNodes.length,
    passiveSharedCount: sharedCount,
    passiveNetDelta: allocateNodes.length - refundNodes.length,
    ascendancyNodesCount,
    gearSwapCount: gearSteps.length,
    levelGatedGearCount,
    gemAddCount: gemPlan.addCount,
    gemUpgradeCount: gemPlan.upgradeCount,
    gemRemoveCount: gemPlan.removeCount,
    warnings,
  };

  // 5. Assemble Ordered Checkable Phases
  const phases: PobMigrationPhase[] = [];

  // Phase 1: Character Prerequisites
  const prereqSteps: PobMigrationStep[] = [];
  if (classMismatch) {
    prereqSteps.push({
      id: 'prereq:class',
      title: `Roll a ${targetClassName} character`,
      detail: `Base class cannot be changed from ${sourceClassName} to ${targetClassName} in PoE 2. Create a ${targetClassName} before following this guide.`,
      badge: 'Blocker',
      tone: 'rose',
    });
  }
  if (levelGap > 0) {
    const highestReq = gearSteps.reduce((max, g) => Math.max(max, g.requiredLevel ?? 0), 0);
    prereqSteps.push({
      id: 'prereq:level',
      title: `Reach Level ${highestReq > currentLevel ? Math.min(targetLevel, highestReq) : targetLevel} (currently Lv ${currentLevel})`,
      detail:
        levelGatedGearCount > 0
          ? `${levelGatedGearCount} target gear piece(s) are level-gated up to Lv ${highestReq}. Keep leveling with your current setup until requirements are met.`
          : `Target build is planned for Lv ${targetLevel} (${levelGap} more level${levelGap === 1 ? '' : 's'} for full passive points).`,
      badge: `+${levelGap} Lv`,
      tone: 'amber',
      blockedByLevel: true,
    });
  }
  if (ascendancyChange) {
    prereqSteps.push({
      id: 'prereq:ascendancy',
      title:
        sourceAscendancyName.toLowerCase() === 'none'
          ? `Unlock ${targetAscendancyName} Ascendancy`
          : `Respec Ascendancy: ${sourceAscendancyName} → ${targetAscendancyName}`,
      detail:
        ascendancyNodesCount > 0
          ? `Complete Trial of the Sekhemas / Trial of Chaos to allocate ${ascendancyNodesCount} ${targetAscendancyName} ascendancy passive(s).`
          : `Unlock ${targetAscendancyName} before switching to the full endgame setup.`,
      badge: 'Ascendancy',
      tone: 'purple',
    });
  }
  if (input.targetSummary && input.targetSummary.reqStr + input.targetSummary.reqDex + input.targetSummary.reqInt > 0) {
    prereqSteps.push({
      id: 'prereq:attributes',
      title: `Meet Target Stat Floor: ${input.targetSummary.reqStr} Str / ${input.targetSummary.reqDex} Dex / ${input.targetSummary.reqInt} Int`,
      detail:
        input.targetSummary.spiritReserved > 0
          ? `Also ensure at least ${input.targetSummary.spiritReserved} Spirit for persistent skills & auras.`
          : 'Secure these attributes on travel nodes, amulet, and rings before swapping weapons/gems.',
      badge: 'Stat Floor',
      tone: 'sky',
    });
  }
  if (prereqSteps.length === 0) {
    prereqSteps.push({
      id: 'prereq:ready',
      title: `Character meets Level ${targetLevel} & ${targetAscendancyName !== 'None' ? targetAscendancyName : targetClassName} baseline`,
      detail: 'No level or class blockers detected — proceed directly to passive respec and gear swaps.',
      badge: 'Ready',
      tone: 'emerald',
    });
  }

  phases.push({
    id: 'phase:prereqs',
    order: 1,
    title: 'Prerequisites & Stat Floor',
    summary: 'Verify level, ascendancy, and attribute/Spirit floors before breaking your current setup.',
    steps: prereqSteps,
  });

  // Phase 2: Passive Tree Respec & Progression
  const passiveSteps: PobMigrationStep[] = [];
  if (refundNodes.length > 0) {
    const notableRefunds = refundNodes.filter((n) => n.kind === 'keystone' || n.kind === 'notable');
    passiveSteps.push({
      id: 'passives:refund-summary',
      title: `Refund ${refundNodes.length} passive node${refundNodes.length === 1 ? '' : 's'} at the Hooded One (leaves-first order)`,
      detail:
        notableRefunds.length > 0
          ? `Refund outer branches first to preserve connectivity. Key notables to unspec: ${notableRefunds
              .slice(0, 5)
              .map((n) => n.name)
              .join(', ')}.`
          : 'Refund from the farthest branch tips inward so no kept nodes become orphaned.',
      badge: `-${refundNodes.length} pts`,
      tone: 'rose',
      copyText: refundNodes[0]?.name,
    });
  }
  for (const node of refundNodes.slice(0, 12)) {
    passiveSteps.push({
      id: `passives:refund:${node.nodeId}`,
      title: `Refund "${node.name}"`,
      detail: node.stats[0] || (node.isAscendancy ? `${node.ascendancyName} ascendancy node` : 'Travel / small passive'),
      badge: 'Refund',
      tone: 'rose',
      copyText: node.name,
      nodeId: node.nodeId,
    });
  }

  const mainAllocates = allocateNodes.filter((n) => !n.isAscendancy);
  const ascAllocates = allocateNodes.filter((n) => n.isAscendancy);
  if (mainAllocates.length > 0) {
    const keyMilestones = mainAllocates.filter(
      (n) => n.kind === 'keystone' || n.kind === 'notable',
    );
    passiveSteps.push({
      id: 'passives:allocate-summary',
      title: `Allocate ${mainAllocates.length} main-tree node${mainAllocates.length === 1 ? '' : 's'} outward from kept pathing`,
      detail:
        keyMilestones.length > 0
          ? `Use "Send to Next Passive HUD" to step through connected pathing. Priority targets: ${keyMilestones
              .slice(0, 6)
              .map((n) => n.name)
              .join(', ')}.`
          : 'Click "Send to Next Passive HUD" to track these nodes automatically as you level.',
      badge: `+${mainAllocates.length} pts`,
      tone: 'emerald',
    });
    for (const node of keyMilestones.slice(0, 10)) {
      passiveSteps.push({
        id: `passives:alloc:${node.nodeId}`,
        title: `Path & allocate "${node.name}"`,
        detail: node.stats.slice(0, 2).join(' · ') || 'Key passive milestone',
        badge: node.kind === 'keystone' ? 'Keystone' : 'Notable',
        tone: node.kind === 'keystone' ? 'purple' : 'amber',
        copyText: node.name,
        nodeId: node.nodeId,
      });
    }
  }
  if (ascAllocates.length > 0) {
    for (const node of ascAllocates) {
      passiveSteps.push({
        id: `passives:asc:${node.nodeId}`,
        title: `Allocate Ascendancy: "${node.name}"`,
        detail: node.stats.slice(0, 2).join(' · ') || `${node.ascendancyName ?? targetAscendancyName} node`,
        badge: node.ascendancyName ?? 'Ascendancy',
        tone: 'purple',
        copyText: node.name,
        nodeId: node.nodeId,
      });
    }
  }

  if (passiveSteps.length > 0) {
    phases.push({
      id: 'phase:passives',
      order: phases.length + 1,
      title: 'Passive Tree Respec & Pathing',
      summary:
        refundNodes.length > 0
          ? `Respec ${refundNodes.length} nodes leaves-first, then allocate ${allocateNodes.length} target nodes in connected order.`
          : `Allocate ${allocateNodes.length} target passives in connected BFS order.`,
      steps: passiveSteps,
    });
  }

  // Phase 3: Gear Swap Order
  if (gearSteps.length > 0) {
    const tierBadge: Record<PobMigrationGearTier, { label: string; tone: PobMigrationStep['tone'] }> = {
      foundation: { label: 'Foundation', tone: 'sky' },
      'build-enabling': { label: 'Key Unique', tone: 'amber' },
      weapons: { label: 'Weapon', tone: 'emerald' },
      utility: { label: 'Utility', tone: 'info' },
    };

    const steps: PobMigrationStep[] = gearSteps.map((gs) => {
      const tb = tierBadge[gs.priorityTier];
      const targetName = gs.targetItem
        ? gs.targetItem.name !== gs.targetItem.baseType && gs.targetItem.baseType
          ? `${gs.targetItem.name} (${gs.targetItem.baseType})`
          : gs.targetItem.name
        : 'Empty';
      const title =
        gs.action === 'unequip'
          ? `${gs.slot}: Unequip ${gs.currentItem?.name ?? 'current item'}`
          : gs.action === 'equip'
            ? `${gs.slot}: Acquire & equip ${targetName}`
            : `${gs.slot}: Swap ${gs.currentItem?.name ?? 'current'} → ${targetName}`;
      const modSummary = gs.targetItem ? summarizeItemKeyMods(gs.targetItem) : '';
      const lvlNote =
        gs.levelGated && gs.requiredLevel ? `Requires Lv ${gs.requiredLevel} · ` : '';
      return {
        id: gs.id,
        title,
        detail: `${lvlNote}${gs.reason}${modSummary ? ` — ${modSummary}` : ''}`,
        badge: gs.levelGated && gs.requiredLevel ? `Lv ${gs.requiredLevel}` : tb.label,
        tone: gs.levelGated ? 'rose' : tb.tone,
        copyText: gs.targetItem?.baseType || gs.targetItem?.name,
        slot: gs.slot,
        blockedByLevel: gs.levelGated,
      };
    });

    phases.push({
      id: 'phase:gear',
      order: phases.length + 1,
      title: 'Safe Gear Swap Order',
      summary:
        'Upgrade Resistance, Attribute & Spirit foundation slots first, then build-enabling Uniques, then Weapons.',
      steps,
    });
  }

  // Phase 4: Skills & Support Gems
  if (gemPlan.steps.length > 0) {
    const steps: PobMigrationStep[] = gemPlan.steps.map((gm) => ({
      id: gm.id,
      title:
        gm.action === 'remove-gem'
          ? `Drop "${gm.gemName}"`
          : gm.action === 'level-gem'
            ? `Level "${gm.gemName}" → Lv ${gm.targetLevel}`
            : `Acquire "${gm.gemName}" (${gm.groupLabel})`,
      detail: gm.note,
      badge:
        gm.action === 'remove-gem'
          ? 'Drop'
          : gm.isMainSkill
            ? 'Main Skill'
            : gm.action === 'level-gem'
              ? 'Upgrade'
              : 'Support/Skill',
      tone:
        gm.action === 'remove-gem'
          ? 'info'
          : gm.isMainSkill
            ? 'amber'
            : gm.action === 'level-gem'
              ? 'sky'
              : 'emerald',
      copyText: gm.gemName,
    }));

    phases.push({
      id: 'phase:gems',
      order: phases.length + 1,
      title: 'Skill & Support Gem Transition',
      summary: 'Acquire and level the main DPS links and persistent Spirit buffs before dropping your current skills.',
      steps,
    });
  }

  // Phase 5: Final Verification
  phases.push({
    id: 'phase:verify',
    order: phases.length + 1,
    title: 'Final Verification & Sync',
    summary: 'Confirm resistances, Spirit reservation, and save a checkpoint once the transition is complete.',
    steps: [
      {
        id: 'verify:res-spirit',
        title: 'Verify capped Elemental Resistances (75%+) & positive unreserved Spirit',
        detail: input.targetSummary
          ? `Target benchmark: Fire ${input.targetSummary.fireRes}% / Cold ${input.targetSummary.coldRes}% / Light ${input.targetSummary.lightningRes}% / Chaos ${input.targetSummary.chaosRes}% · Spirit ${input.targetSummary.spiritUnreserved}/${input.targetSummary.spirit}.`
          : 'Check your in-game Character sheet after all swaps to ensure resistances and Spirit are balanced.',
        badge: 'Verify',
        tone: 'emerald',
      },
      {
        id: 'verify:sync',
        title: 'Sync target stage to PoE 2 In-Game Build Planner (.build) & take a Snapshot',
        detail:
          'Save a post-migration snapshot and sync the updated build to PoE 2 so your in-game passive tree highlights match your live character.',
        badge: 'Finish',
        tone: 'sky',
      },
    ],
  });

  return {
    planKey,
    mode,
    sourceLabel,
    targetLabel,
    readiness,
    refundNodes,
    allocateNodes,
    allocateOrderNodeIds: allocateNodes.map((n) => n.nodeId),
    gearSteps,
    gemSteps: gemPlan.steps,
    phases,
  };
}
