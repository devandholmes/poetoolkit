import { describe, expect, it } from 'vitest';
import {
  buildTreeGraphIndex,
  computeNextPassiveNodes,
  diffPassiveTreeSpecs,
  findNearestTreeNode,
  findRefundDependentNodes,
  findShortestPathToNode,
  isVisibleTreeEdge,
  searchTreeNodes,
} from './tree-graph.js';
import type { PobTreeGraph } from './types.js';

function makeSampleGraph(): PobTreeGraph {
  // Linear + branching small graph:
  //   1 (class-start) -- 2 (normal) -- 3 (notable) -- 4 (keystone)
  //         |              \-- 5 (attribute) -- 6 (notable)
  //         +-- 50 (Deadeye start) -- 51 (Deadeye) -- 52 (Deadeye notable)
  //         +-- 60 (Pathfinder start) -- 61 (Pathfinder)
  //   99 (other class-start) -- 100 (disconnected)
  return {
    version: '1_0',
    runtimeVersion: '0.26.0',
    bounds: { minX: 0, maxX: 1000, minY: 0, maxY: 1000 },
    nodes: [
      { id: 1, name: 'Ranger Start', kind: 'class-start', x: 0, y: 0, group: 1, orbit: 0, orbitIndex: 0, stats: [], neighbors: [2, 50, 60] },
      { id: 2, name: 'Projectile Damage', kind: 'normal', x: 100, y: 0, group: 1, orbit: 1, orbitIndex: 0, stats: ['10% increased Projectile Damage'], neighbors: [1, 3, 5] },
      { id: 3, name: 'Honed Instincts', kind: 'notable', x: 200, y: 0, group: 2, orbit: 1, orbitIndex: 1, stats: ['20% increased Attack Speed'], neighbors: [2, 4] },
      { id: 4, name: 'Acrobatics', kind: 'keystone', x: 300, y: 0, group: 2, orbit: 2, orbitIndex: 2, stats: ['Can Evade All Hits'], neighbors: [3] },
      { id: 5, name: 'Attribute Travel', kind: 'attribute', x: 100, y: 120, group: 3, orbit: 1, orbitIndex: 0, stats: ['+5 to any Attribute'], neighbors: [2, 6], isAttributeChoice: true },
      { id: 6, name: 'Swift Step', kind: 'notable', x: 200, y: 120, group: 3, orbit: 2, orbitIndex: 1, stats: ['10% increased Movement Speed'], neighbors: [5] },
      { id: 50, name: 'Deadeye', kind: 'ascendancy-start', x: -500, y: -500, group: 5, orbit: 0, orbitIndex: 0, stats: [], neighbors: [1, 51], ascendancyName: 'Deadeye' },
      { id: 51, name: 'Far Shot', kind: 'ascendancy', x: -550, y: -500, group: 5, orbit: 1, orbitIndex: 0, stats: [], neighbors: [50, 52], ascendancyName: 'Deadeye' },
      { id: 52, name: 'Wind Ward', kind: 'notable', x: -600, y: -500, group: 5, orbit: 1, orbitIndex: 1, stats: ['+30 to Spirit'], neighbors: [51], ascendancyName: 'Deadeye' },
      { id: 60, name: 'Pathfinder', kind: 'ascendancy-start', x: 500, y: -500, group: 6, orbit: 0, orbitIndex: 0, stats: [], neighbors: [1, 61], ascendancyName: 'Pathfinder' },
      { id: 61, name: 'Brew Concoction', kind: 'ascendancy', x: 550, y: -500, group: 6, orbit: 1, orbitIndex: 0, stats: [], neighbors: [60], ascendancyName: 'Pathfinder' },
      { id: 99, name: 'Witch Start', kind: 'class-start', x: 800, y: 800, group: 9, orbit: 0, orbitIndex: 0, stats: [], neighbors: [100] },
      { id: 100, name: 'Spell Power', kind: 'normal', x: 900, y: 800, group: 9, orbit: 1, orbitIndex: 0, stats: ['12% increased Spell Damage'], neighbors: [99] },
    ],
    edges: [],
    classes: [],
  };
}

describe('PoB passive tree graph utilities', () => {
  it('indexes nodes in a spatial grid and finds nearest hit within radius', () => {
    const graph = makeSampleGraph();
    const index = buildTreeGraphIndex(graph, 200);
    expect(findNearestTreeNode(index, 195, 5, 50)?.id).toBe(3);
    expect(findNearestTreeNode(index, 500, 500, 40)).toBeNull();
  });

  it('computes shortest BFS path from allocated subgraph without crossing other class starts', () => {
    const index = buildTreeGraphIndex(makeSampleGraph());
    expect(findShortestPathToNode(index, [1], 4)).toEqual([2, 3, 4]);
    expect(findShortestPathToNode(index, [1, 2], 4)).toEqual([3, 4]);
    expect(findShortestPathToNode(index, [1, 2], 2)).toEqual([]);
    expect(findShortestPathToNode(index, [1], 100)).toEqual([]);
    expect(findShortestPathToNode(index, [1], 9999)).toEqual([]);
  });

  it('keeps the main tree and each ascendancy in separate point pools', () => {
    const index = buildTreeGraphIndex(makeSampleGraph());
    // Main-tree targets never route through an ascendancy.
    expect(findShortestPathToNode(index, [1], 6)).toEqual([2, 5, 6]);
    // Ascendancy targets grow from the ascendancy start (included when not yet allocated)...
    expect(findShortestPathToNode(index, [1], 52)).toEqual([50, 51, 52]);
    expect(findShortestPathToNode(index, [1], 50)).toEqual([50]);
    // ...or from that ascendancy's allocated nodes.
    expect(findShortestPathToNode(index, [1, 50], 52)).toEqual([51, 52]);
    // Another ascendancy never routes through the allocated one or the main tree.
    expect(findShortestPathToNode(index, [1, 2, 50, 51], 61)).toEqual([60, 61]);
    // An ascendancy without a start node in the graph is unreachable.
    const graph = makeSampleGraph();
    graph.nodes = graph.nodes.filter((n) => n.id !== 60);
    expect(findShortestPathToNode(buildTreeGraphIndex(graph), [1], 61)).toEqual([]);
  });

  it('computes refund-dependent orphaned nodes while protecting root anchors', () => {
    const index = buildTreeGraphIndex(makeSampleGraph());
    // Refunding 2 orphans 3, 4, 5, 6
    expect(findRefundDependentNodes(index, [1, 2, 3, 4, 5, 6], 2, [1]).sort((a, b) => a - b)).toEqual([
      2, 3, 4, 5, 6,
    ]);
    // Refunding 3 only orphans 3 and 4
    expect(findRefundDependentNodes(index, [1, 2, 3, 4, 5], 3, [1]).sort((a, b) => a - b)).toEqual([
      3, 4,
    ]);
    // Root node cannot be refunded; unallocated node returns empty
    expect(findRefundDependentNodes(index, [1, 2], 1, [1])).toEqual([]);
    expect(findRefundDependentNodes(index, [1, 2], 4, [1])).toEqual([]);
    // Refunding a main-tree leaf must NOT wipe allocated ascendancy nodes or disconnected anointed nodes
    expect(findRefundDependentNodes(index, [1, 2, 3, 50, 51, 52, 6], 3, [1])).toEqual([3]);
    // Refunding an ascendancy node orphans only nodes inside that ascendancy pool
    expect(
      findRefundDependentNodes(index, [1, 2, 50, 51, 52], 51, [1]).sort((a, b) => a - b),
    ).toEqual([51, 52]);
  });

  it('builds the ordered Next Passive Nodes queue expanding multi-hop planned targets', () => {
    const index = buildTreeGraphIndex(makeSampleGraph());
    // Planning keystone 4 while only 1 is allocated expands 2 -> 3 -> 4 in reachable order
    const next = computeNextPassiveNodes({
      index,
      allocatedNodes: [1],
      plannedNodes: [4, 6],
      limit: 4,
    });
    expect(next.map((n) => n.nodeId)).toEqual([2, 3, 4, 5]);
    expect(next[0].reachableNow).toBe(true);
    expect(next[1].reachableNow).toBe(false);
    expect(next[2].name).toBe('Acrobatics');

    // Fallback to targetSpecNodes when plannedNodes is empty
    const fromTarget = computeNextPassiveNodes({
      index,
      allocatedNodes: [1],
      plannedNodes: [],
      targetSpecNodes: [1, 2, 5, 6],
      limit: 3,
    });
    expect(fromTarget.map((n) => n.nodeId)).toEqual([2, 5, 6]);
  });

  it('searches nodes by name, stats, and ascendancy, and diffs two specs', () => {
    const graph = makeSampleGraph();
    expect([...searchTreeNodes(graph, 'spirit')]).toEqual([52]);
    expect([...searchTreeNodes(graph, 'deadeye wind')]).toEqual([52]);
    expect([...searchTreeNodes(graph, '   ')]).toEqual([]);

    const diff = diffPassiveTreeSpecs([1, 2, 3], [1, 2, 5, 6]);
    expect(diff.shared.sort((a, b) => a - b)).toEqual([1, 2]);
    expect(diff.added.sort((a, b) => a - b)).toEqual([5, 6]);
    expect(diff.removed).toEqual([3]);
  });

  it('hides cross-ascendancy and class-start-to-ascendancy edges while keeping intra-pool edges visible', () => {
    const graph = makeSampleGraph();
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    const classStart = byId.get(1)!;
    const mainNormal = byId.get(2)!;
    const deadeyeStart = byId.get(50)!;
    const deadeyeNode = byId.get(51)!;
    const pathfinderStart = byId.get(60)!;

    // Main-tree edge (including class-start -> main ring) stays visible
    expect(isVisibleTreeEdge(classStart, mainNormal)).toBe(true);
    // Intra-ascendancy edge stays visible
    expect(isVisibleTreeEdge(deadeyeStart, deadeyeNode)).toBe(true);
    // Center class-start <-> outer ascendancy start MUST NOT draw a connector
    expect(isVisibleTreeEdge(classStart, deadeyeStart)).toBe(false);
    expect(isVisibleTreeEdge(deadeyeStart, classStart)).toBe(false);
    // Main tree <-> ascendancy node or ascendancy A <-> ascendancy B MUST NOT draw a connector
    expect(isVisibleTreeEdge(mainNormal, deadeyeNode)).toBe(false);
    expect(isVisibleTreeEdge(deadeyeStart, pathfinderStart)).toBe(false);
    // Explicit ascendancy-start <-> class-start guard even if ascendancyName is missing on a legacy node
    expect(
      isVisibleTreeEdge(classStart, { ...deadeyeStart, ascendancyName: undefined }),
    ).toBe(false);
  });
});
