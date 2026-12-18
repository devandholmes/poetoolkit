/**
 * Pure TypeScript passive skill tree graph utilities: BFS shortest pathing from allocated nodes,
 * refund-subtree pruning, "Next Passive Nodes" leveling progression queue, node search,
 * multi-spec diffing, and O(1) spatial grid hit-testing for the 60fps HTML5 canvas renderer.
 *
 * @module
 */
import type {
  PobNextPassiveNodeEntry,
  PobTreeGraph,
  PobTreeNode,
} from './types.js';

/** Indexed adjacency and lookup tables derived from a {@link PobTreeGraph}. */
export interface PobTreeGraphIndex {
  /** Node lookup by numeric passive ID. */
  byId: Map<number, PobTreeNode>;
  /** Spatial grid buckets keyed by `"<cellX>:<cellY>"` for fast cursor hit-testing. */
  spatialGrid: Map<string, PobTreeNode[]>;
  /** World-unit cell size of `spatialGrid`. */
  cellSize: number;
}

/** Result of comparing two passive tree specs (e.g. Leveling vs. Endgame). */
export interface PobTreeSpecDiff {
  /** Node IDs allocated in `target` but not in `base`. */
  added: number[];
  /** Node IDs allocated in `base` but not in `target`. */
  removed: number[];
  /** Node IDs allocated in both specs. */
  shared: number[];
}

/**
 * Builds an indexed lookup and spatial grid over a {@link PobTreeGraph} for fast pathing
 * and O(1) hover hit-testing on the passive tree canvas.
 *
 * @param graph - Resolved passive tree graph.
 * @param cellSize - Spatial grid bucket width in world units (default `400`).
 * @returns Indexed lookup tables.
 */
export function buildTreeGraphIndex(graph: PobTreeGraph, cellSize = 400): PobTreeGraphIndex {
  const byId = new Map<number, PobTreeNode>();
  const spatialGrid = new Map<string, PobTreeNode[]>();

  for (const node of graph.nodes) {
    byId.set(node.id, node);
    const cx = Math.floor(node.x / cellSize);
    const cy = Math.floor(node.y / cellSize);
    const key = `${cx}:${cy}`;
    let bucket = spatialGrid.get(key);
    if (!bucket) {
      bucket = [];
      spatialGrid.set(key, bucket);
    }
    bucket.push(node);
  }

  return { byId, spatialGrid, cellSize };
}

/**
 * Finds the nearest passive node within `maxWorldRadius` of world coordinates `(worldX, worldY)`
 * using the spatial grid index.
 *
 * @param index - Prebuilt graph index.
 * @param worldX - World X coordinate.
 * @param worldY - World Y coordinate.
 * @param maxWorldRadius - Maximum hit radius in world units (default `90`).
 * @returns Closest matching node, or `null` when none is within range.
 */
export function findNearestTreeNode(
  index: PobTreeGraphIndex,
  worldX: number,
  worldY: number,
  maxWorldRadius = 90,
): PobTreeNode | null {
  const cx = Math.floor(worldX / index.cellSize);
  const cy = Math.floor(worldY / index.cellSize);
  const maxDistSq = maxWorldRadius * maxWorldRadius;
  let best: PobTreeNode | null = null;
  let bestDistSq = maxDistSq;

  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const bucket = index.spatialGrid.get(`${cx + dx}:${cy + dy}`);
      if (!bucket) continue;
      for (const node of bucket) {
        const ddx = node.x - worldX;
        const ddy = node.y - worldY;
        const distSq = ddx * ddx + ddy * ddy;
        if (distSq <= bestDistSq) {
          bestDistSq = distSq;
          best = node;
        }
      }
    }
  }

  return best;
}

/**
 * Computes the shortest unallocated passive path from the currently allocated subgraph
 * to `targetNodeId` using multi-source Breadth-First Search (BFS).
 *
 * The main tree and each ascendancy are separate point pools: a main-tree path never enters an
 * ascendancy, and an ascendancy path stays inside that ascendancy, starting from its allocated
 * nodes or, when none are allocated yet, from its start node (included in the result).
 *
 * Returns an empty array when `targetNodeId` is already allocated, unknown, or unreachable.
 *
 * @param index - Prebuilt graph index.
 * @param allocatedNodeIds - Currently allocated passive node IDs (must include class start).
 * @param targetNodeId - Unallocated target node ID to path toward.
 * @returns Ordered unallocated node IDs to allocate (from frontier outward, ending with `targetNodeId`).
 */
export function findShortestPathToNode(
  index: PobTreeGraphIndex,
  allocatedNodeIds: ReadonlySet<number> | readonly number[],
  targetNodeId: number,
): number[] {
  const allocated =
    allocatedNodeIds instanceof Set ? allocatedNodeIds : new Set<number>(allocatedNodeIds);

  if (allocated.has(targetNodeId)) return [];
  const target = index.byId.get(targetNodeId);
  if (!target) return [];
  const pool = target.ascendancyName ?? null;
  const inPool = (node: PobTreeNode) => (node.ascendancyName ?? null) === pool;

  // Multi-source BFS starting from every allocated node in the target's point pool
  const parent = new Map<number, number>();
  const visited = new Set<number>();
  const queue: number[] = [];

  for (const id of allocated) {
    const node = index.byId.get(id);
    if (!node || !inPool(node)) continue;
    visited.add(id);
    queue.push(id);
  }
  if (queue.length === 0 && pool !== null) {
    // Nothing allocated in this ascendancy yet: grow from its start node.
    const start = [...index.byId.values()].find((n) => n.kind === 'ascendancy-start' && n.ascendancyName === pool);
    if (!start) return [];
    if (start.id === targetNodeId) return [targetNodeId];
    visited.add(start.id);
    queue.push(start.id);
  }

  let head = 0;
  let found = false;
  while (head < queue.length) {
    const curId = queue[head++];
    const curNode = index.byId.get(curId);
    if (!curNode) continue;

    for (const neighborId of curNode.neighbors) {
      if (visited.has(neighborId)) continue;
      const neighbor = index.byId.get(neighborId);
      if (!neighbor) continue;
      // Stay inside the target's point pool (main tree vs. one ascendancy)
      if (!inPool(neighbor)) continue;
      // Do not path through another class's starting node or mastery centers
      if (neighbor.kind === 'mastery') continue;
      if (neighbor.kind === 'class-start' && !allocated.has(neighborId)) continue;

      visited.add(neighborId);
      parent.set(neighborId, curId);
      if (neighborId === targetNodeId) {
        found = true;
        break;
      }
      queue.push(neighborId);
    }
    if (found) break;
  }

  if (!found) return [];

  const path: number[] = [];
  let cursor: number | undefined = targetNodeId;
  while (cursor !== undefined && !allocated.has(cursor)) {
    path.push(cursor);
    cursor = parent.get(cursor);
  }
  path.reverse();
  return path;
}

/**
 * Computes which nodes would be refunded (including any newly orphaned branch nodes) if
 * `targetNodeId` is removed from `allocatedNodeIds`, anchored at `rootNodeIds` (class start).
 *
 * Returns an empty array if `targetNodeId` is not allocated or is a root node.
 *
 * @param index - Prebuilt graph index.
 * @param allocatedNodeIds - Currently allocated passive node IDs.
 * @param targetNodeId - Node ID the user wants to refund.
 * @param rootNodeIds - Root anchor node IDs that remain connected (for example class start node).
 * @returns Node IDs that would be removed (starting with `targetNodeId`).
 */
export function findRefundDependentNodes(
  index: PobTreeGraphIndex,
  allocatedNodeIds: ReadonlySet<number> | readonly number[],
  targetNodeId: number,
  rootNodeIds: readonly number[],
): number[] {
  const allocated =
    allocatedNodeIds instanceof Set ? allocatedNodeIds : new Set<number>(allocatedNodeIds);
  const roots = new Set(rootNodeIds);

  if (!allocated.has(targetNodeId) || roots.has(targetNodeId)) {
    return [];
  }

  const targetNode = index.byId.get(targetNodeId);
  if (!targetNode) return [targetNodeId];

  // Keep main tree and each ascendancy in separate point pools (matching findShortestPathToNode)
  const pool = targetNode.ascendancyName ?? null;
  const inPool = (node: PobTreeNode): boolean => (node.ascendancyName ?? null) === pool;

  const poolRoots = new Set<number>();
  for (const r of roots) {
    const node = index.byId.get(r);
    if (node && inPool(node) && allocated.has(r)) {
      poolRoots.add(r);
    }
  }
  if (pool !== null) {
    for (const id of allocated) {
      const node = index.byId.get(id);
      if (node && node.kind === 'ascendancy-start' && node.ascendancyName === pool) {
        poolRoots.add(id);
      }
    }
  }

  const computeReachable = (excludeId: number | null): Set<number> => {
    const reachable = new Set<number>();
    const queue: number[] = [];
    for (const r of poolRoots) {
      if (r === excludeId || !allocated.has(r)) continue;
      reachable.add(r);
      queue.push(r);
    }
    let head = 0;
    while (head < queue.length) {
      const curId = queue[head++];
      const node = index.byId.get(curId);
      if (!node) continue;
      for (const nb of node.neighbors) {
        if (nb === excludeId || !allocated.has(nb) || reachable.has(nb)) continue;
        const nbNode = index.byId.get(nb);
        if (!nbNode || !inPool(nbNode)) continue;
        reachable.add(nb);
        queue.push(nb);
      }
    }
    return reachable;
  };

  // Only refund nodes in the target's pool that were anchored before and become unanchored after
  // (protects other pools such as ascendancy clusters and disconnected anointed notables).
  const reachableBefore = computeReachable(null);
  const reachableAfter = computeReachable(targetNodeId);

  const removed: number[] = [targetNodeId];
  for (const id of allocated) {
    if (id === targetNodeId) continue;
    const node = index.byId.get(id);
    if (!node || !inPool(node)) continue;
    if (reachableBefore.has(id) && !reachableAfter.has(id)) {
      removed.push(id);
    }
  }
  return removed;
}

/**
 * Builds the ordered "Next Passive Nodes" queue for the compact corner HUD widget.
 *
 * Priority order:
 * 1. Explicit `plannedNodes` not yet in `allocatedNodes`, expanding any gap with BFS shortest path
 *    so the player never hits a disconnected jump.
 * 2. When `plannedNodes` is empty, optionally orders any `targetSpecNodes` not yet allocated by
 *    BFS distance from `allocatedNodes`.
 *
 * @param options - Graph index, allocated IDs, planned progression queue, optional target spec, and max count.
 * @returns Up to `limit` next passive nodes with exact names and reachability flags.
 */
export function computeNextPassiveNodes(options: {
  index: PobTreeGraphIndex;
  allocatedNodes: readonly number[];
  plannedNodes: readonly number[];
  targetSpecNodes?: readonly number[];
  limit?: number;
}): PobNextPassiveNodeEntry[] {
  const limit = Math.max(1, Math.min(20, options.limit ?? 4));
  const allocatedSet = new Set<number>(options.allocatedNodes);
  const orderedIds: number[] = [];
  const seen = new Set<number>(allocatedSet);

  // Simulates progressive allocation so multi-hop planned targets expand into reachable steps
  const simulatedAlloc = new Set<number>(allocatedSet);

  const enqueuePlannedTarget = (targetId: number) => {
    if (seen.has(targetId) || !options.index.byId.has(targetId)) return;
    if (simulatedAlloc.size > 0) {
      const path = findShortestPathToNode(options.index, simulatedAlloc, targetId);
      if (path.length > 0) {
        for (const stepId of path) {
          if (!seen.has(stepId)) {
            seen.add(stepId);
            orderedIds.push(stepId);
          }
          simulatedAlloc.add(stepId);
        }
        return;
      }
    }
    seen.add(targetId);
    simulatedAlloc.add(targetId);
    orderedIds.push(targetId);
  };

  if (options.plannedNodes.length > 0) {
    for (const id of options.plannedNodes) {
      enqueuePlannedTarget(id);
      if (orderedIds.length >= limit) break;
    }
  } else if (options.targetSpecNodes && options.targetSpecNodes.length > 0) {
    const targetSet = new Set(options.targetSpecNodes);
    const frontierQueue: number[] = [];
    const visited = new Set<number>();
    for (const id of allocatedSet) {
      visited.add(id);
      frontierQueue.push(id);
    }
    let head = 0;
    while (head < frontierQueue.length && orderedIds.length < limit) {
      const curId = frontierQueue[head++];
      const cur = options.index.byId.get(curId);
      if (!cur) continue;
      for (const nb of cur.neighbors) {
        if (visited.has(nb) || !targetSet.has(nb)) continue;
        visited.add(nb);
        if (!seen.has(nb)) {
          seen.add(nb);
          orderedIds.push(nb);
        }
        frontierQueue.push(nb);
      }
    }
    // Include any disconnected target nodes if allocatedSet was empty
    if (orderedIds.length < limit) {
      for (const id of options.targetSpecNodes) {
        if (!seen.has(id) && options.index.byId.has(id)) {
          seen.add(id);
          orderedIds.push(id);
          if (orderedIds.length >= limit) break;
        }
      }
    }
  }

  return orderedIds.slice(0, limit).flatMap((nodeId, idx): PobNextPassiveNodeEntry[] => {
    const node = options.index.byId.get(nodeId);
    if (!node) return [];
    const reachableNow =
      allocatedSet.size === 0 || node.neighbors.some((nb) => allocatedSet.has(nb));
    return [
      {
        nodeId: node.id,
        name: node.name,
        kind: node.kind,
        stats: node.stats,
        stepIndex: idx + 1,
        reachableNow,
        ascendancyName: node.ascendancyName,
      },
    ];
  });
}

/**
 * Searches passive tree nodes by case-insensitive substring match against node name,
 * modifier stats, or ascendancy name.
 *
 * @param graph - Passive tree graph.
 * @param query - User search text.
 * @returns Set of matching node IDs.
 */
export function searchTreeNodes(graph: PobTreeGraph, query: string): Set<number> {
  const needle = query.trim().toLowerCase();
  const matches = new Set<number>();
  if (!needle) return matches;

  const terms = needle.split(/\s+/).filter(Boolean);
  for (const node of graph.nodes) {
    const haystack = `${node.name} ${node.ascendancyName ?? ''} ${node.stats.join(' ')}`.toLowerCase();
    if (terms.every((t) => haystack.includes(t))) {
      matches.add(node.id);
    }
  }
  return matches;
}

/**
 * Returns `true` when a visual connector edge between `a` and `b` should be drawn on the passive
 * tree canvas.
 *
 * Mirrors upstream `PassiveTree.lua`: never draw cross-pool bridges between the main tree
 * (center class-start hub) and ascendancy clusters at the outer edge, or between two different
 * ascendancies.
 *
 * @param a - First endpoint node.
 * @param b - Second endpoint node.
 * @returns `true` when the connector belongs to the same passive pool and should be rendered.
 */
export function isVisibleTreeEdge(a: PobTreeNode, b: PobTreeNode): boolean {
  const ascA = a.ascendancyName ?? '';
  const ascB = b.ascendancyName ?? '';
  if (ascA !== ascB) return false;
  if (
    (a.kind === 'ascendancy-start' || a.kind === 'ascendancy') &&
    b.kind === 'class-start'
  ) {
    return false;
  }
  if (
    (b.kind === 'ascendancy-start' || b.kind === 'ascendancy') &&
    a.kind === 'class-start'
  ) {
    return false;
  }
  return true;
}

/**
 * Computes added, removed, and shared node IDs between two passive tree specs.
 *
 * @param baseNodes - Baseline spec node IDs.
 * @param targetNodes - Target spec node IDs.
 * @returns Added, removed, and shared node lists.
 */
export function diffPassiveTreeSpecs(
  baseNodes: readonly number[],
  targetNodes: readonly number[],
): PobTreeSpecDiff {
  const baseSet = new Set(baseNodes);
  const targetSet = new Set(targetNodes);
  const added: number[] = [];
  const removed: number[] = [];
  const shared: number[] = [];

  for (const id of targetSet) {
    if (baseSet.has(id)) shared.push(id);
    else added.push(id);
  }
  for (const id of baseSet) {
    if (!targetSet.has(id)) removed.push(id);
  }

  return { added, removed, shared };
}
