import { describe, expect, it } from 'vitest';
import {
  buildPobTreeArtReport,
  buildPobTreeSpriteIndex,
  formatPobTreeArtReportMarkdown,
  pobAssetUrl,
  pobFrameKeyForState,
  selectPobTreeArtSheets,
  summarizePobTreeArtReport,
} from './tree-art.js';
import type { PobTreeGraph, PobTreeNode } from './types.js';

const FRAME = { alloc: 'NotableFrameAllocated', path: 'NotableFrameCanAllocate', unalloc: 'NotableFrameUnallocated' };

function node(id: number, overrides: Partial<PobTreeNode> = {}): PobTreeNode {
  return {
    id,
    name: `Node ${id}`,
    kind: 'notable',
    x: id,
    y: 0,
    group: 1,
    orbit: 0,
    orbitIndex: 0,
    stats: [],
    neighbors: [],
    icon: 'Art/icon.png',
    frame: FRAME,
    ...overrides,
  };
}

function makeGraph(): PobTreeGraph {
  return {
    version: '1_0',
    runtimeVersion: '0.26.0',
    bounds: { minX: 0, maxX: 10, minY: 0, maxY: 10 },
    nodes: [
      node(1, { kind: 'class-start', icon: 'Art/start.png', frame: undefined }),
      node(2),
      node(3, { kind: 'socket', icon: undefined, frame: { alloc: 'JewelFrameAllocated', path: 'JewelFrameCanAllocate', unalloc: 'JewelFrameUnallocated' } }),
    ],
    edges: [],
    classes: [{ id: 2, name: 'Ranger', startNodeId: 1, ascendancies: [{ id: 1, name: 'Deadeye' }, { id: 2, name: 'Pathfinder' }] }],
    art: {
      sheets: {
        'skills.webp': { 'Art/icon.png': { x: 0, y: 0, w: 54, h: 54 }, 'Art/start.png': { x: 54, y: 0, w: 54, h: 54 } },
        'frame.webp': {
          NotableFrameAllocated: { x: 0, y: 0, w: 80, h: 80 },
          NotableFrameCanAllocate: { x: 80, y: 0, w: 80, h: 80 },
          NotableFrameUnallocated: { x: 160, y: 0, w: 80, h: 80 },
          JewelFrameAllocated: { x: 0, y: 80, w: 76, h: 78 },
          JewelFrameCanAllocate: { x: 76, y: 80, w: 76, h: 78 },
          JewelFrameUnallocated: { x: 152, y: 80, w: 76, h: 78 },
        },
        'background-ranger.webp': {
          'classRanger:Class1': { x: 1500, y: 0, w: 1500, h: 1500 },
          'classRanger:Class2': { x: 0, y: 1500, w: 1500, h: 1500 },
        },
      },
      legacyDdsSheets: 0,
      nodeOverlays: { Notable: FRAME },
      ascendancyBackgrounds: [
        { name: 'Deadeye', image: 'classRanger:Class1', x: 0, y: 0, width: 1500, height: 1500 },
        { name: 'Pathfinder', image: 'classRanger:Class2', x: 0, y: 0, width: 1500, height: 1500 },
      ],
      decorations: [],
    },
    diagnostics: { nodeFlags: { isNotable: 2, isJewelSocket: 1 } },
  };
}

describe('PoB passive tree artwork', () => {
  it('builds asset URLs, sprite lookups, frame keys, and the sheets a view needs', () => {
    expect(pobAssetUrl('0.26.0', '1_0', 'skills.webp')).toBe('pob-asset://runtime/0.26.0/1_0/skills.webp');
    const graph = makeGraph();
    const index = buildPobTreeSpriteIndex(graph.art);
    expect(index.get('Art/icon.png')).toEqual({ sheet: 'skills.webp', rect: { x: 0, y: 0, w: 54, h: 54 } });
    expect(buildPobTreeSpriteIndex(undefined).size).toBe(0);
    expect(pobFrameKeyForState(FRAME, 'alloc')).toBe('NotableFrameAllocated');
    expect(pobFrameKeyForState(FRAME, 'path')).toBe('NotableFrameCanAllocate');
    expect(pobFrameKeyForState(FRAME, 'unalloc')).toBe('NotableFrameUnallocated');

    expect(selectPobTreeArtSheets(graph)).toEqual(['skills.webp', 'frame.webp']);
    expect(selectPobTreeArtSheets(graph, 'None')).toEqual(['skills.webp', 'frame.webp']);
    expect(selectPobTreeArtSheets(graph, 'Deadeye')).toEqual(['skills.webp', 'frame.webp', 'background-ranger.webp']);
    expect(selectPobTreeArtSheets({ ...graph, art: undefined }, 'Deadeye')).toEqual([]);
  });

  it('reports a fully resolvable tree as ok', () => {
    const report = buildPobTreeArtReport(makeGraph(), { presentSheets: ['skills.webp', 'FRAME.webp', 'background-ranger.webp'] });
    expect(report.status).toBe('ok');
    expect(report.issues).toEqual([]);
    expect(report.counts).toEqual({ sheets: 3, icons: 2, frames: 2, ascendancyPortraits: 2 });
  });

  it('flags missing bridges, unsupported formats, and missing sheet files', () => {
    const noArt = buildPobTreeArtReport({ ...makeGraph(), art: undefined });
    expect(noArt.status).toBe('unsupported');
    expect(noArt.issues.map((i) => i.code)).toEqual(['BRIDGE_FIELD_MISSING']);

    const legacy = buildPobTreeArtReport({
      ...makeGraph(),
      art: { ...makeGraph().art!, sheets: undefined, legacyDdsSheets: 29 },
    });
    expect(legacy.issues[0]).toMatchObject({ code: 'UNSUPPORTED_ART_FORMAT', severity: 'info' });
    const unknown = buildPobTreeArtReport({ ...makeGraph(), art: { ...makeGraph().art!, sheets: {} } });
    expect(unknown.issues[0]).toMatchObject({ code: 'UNSUPPORTED_ART_FORMAT', severity: 'error' });

    const missing = buildPobTreeArtReport(makeGraph(), { presentSheets: ['skills.webp'] });
    expect(missing.status).toBe('degraded');
    expect(missing.issues[0]).toMatchObject({ code: 'MISSING_SHEET_FILE', count: 2 });
  });

  it('flags unresolved icons, frames, portraits, new ascendancies, and unknown node flags', () => {
    const graph = makeGraph();
    graph.nodes.push(
      node(4, { icon: 'Art/renamed.png' }),
      node(5, { frame: { ...FRAME, path: 'NewFrameCanAllocate' } }),
      node(6, { frame: undefined }),
    );
    graph.art!.nodeOverlays = {};
    graph.art!.ascendancyBackgrounds.push({ name: 'Warden', image: 'classRanger:Class9', x: 0, y: 0, width: 1, height: 1 });
    graph.classes[0].ascendancies.push({ id: 3, name: 'Ritualist' });
    graph.diagnostics = { nodeFlags: { isNotable: 4, isBloodline: 7 } };

    const report = buildPobTreeArtReport(graph);
    expect(report.status).toBe('degraded');
    expect(report.issues.map((i) => i.code).sort()).toEqual(
      [
        'BRIDGE_FIELD_MISSING',
        'MISSING_ASCENDANCY_ART',
        'UNKNOWN_NODE_FLAG',
        'UNRESOLVED_ASCENDANCY_ART',
        'UNRESOLVED_NODE_FRAME',
        'UNRESOLVED_NODE_ICON',
      ].sort(),
    );
    const byCode = Object.fromEntries(report.issues.map((i) => [i.code, i]));
    expect(byCode.UNRESOLVED_NODE_ICON.samples).toEqual(['4 Node 4: Art/renamed.png']);
    expect(byCode.UNRESOLVED_NODE_FRAME.count).toBe(2);
    expect(byCode.UNKNOWN_NODE_FLAG.samples).toEqual(['isBloodline x7']);
    expect(byCode.MISSING_ASCENDANCY_ART.samples).toEqual(['Ritualist']);

    const summary = summarizePobTreeArtReport(report);
    expect(summary).toMatchObject({ runtimeVersion: '0.26.0', treeVersion: '1_0', status: 'degraded' });
    expect(summary.issues).toContainEqual({ code: 'UNKNOWN_NODE_FLAG', severity: 'warn', count: 1 });

    const md = formatPobTreeArtReportMarkdown([report]);
    expect(md).toContain('| 1_0 | degraded |');
    expect(md).toContain('**1_0 · UNKNOWN_NODE_FLAG** (warn, 1)');
    expect(md).toContain('- `isBloodline x7`');
  });
});
