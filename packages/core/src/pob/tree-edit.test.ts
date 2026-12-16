import { describe, expect, it } from 'vitest';
import {
  applyPobPassiveTreeEdit,
  POB_TREE_EDIT_MAX_IDS,
  sanitizePobNodeIds,
  sanitizePobPassiveTreeEdit,
  type PobPassiveTreeEditableSpec,
} from './tree-edit.js';

const baseSpec = (): PobPassiveTreeEditableSpec => ({
  nodes: [1, 2, 3],
  plannedNodes: [10, 11, 12],
  weaponSet1Nodes: [3],
  weaponSet2Nodes: [],
});

describe('passive tree edits', () => {
  it('composes sequential allocations without losing earlier ones', () => {
    // Two rapid clicks: each edit applies to the latest spec, so neither is lost.
    const afterX = applyPobPassiveTreeEdit(baseSpec(), { allocate: [4, 10] });
    const afterY = applyPobPassiveTreeEdit(afterX, { allocate: [5] });
    expect(afterY.nodes).toEqual([1, 2, 3, 4, 10, 5]);
    expect(afterY.plannedNodes).toEqual([11, 12]);
  });

  it('refunds from the main tree and both weapon sets', () => {
    const next = applyPobPassiveTreeEdit(
      { ...baseSpec(), weaponSet2Nodes: [2] },
      { refund: [2, 3] },
    );
    expect(next.nodes).toEqual([1]);
    expect(next.weaponSet1Nodes).toEqual([]);
    expect(next.weaponSet2Nodes).toEqual([]);
  });

  it('moves weapon-set allocations between sets', () => {
    const toSet2 = applyPobPassiveTreeEdit(baseSpec(), { allocate: [3, 7], weaponSet: 'set2' });
    expect(toSet2.weaponSet2Nodes).toEqual([3, 7]);
    expect(toSet2.weaponSet1Nodes).toEqual([]);
    const toSet1 = applyPobPassiveTreeEdit(toSet2, { allocate: [7], weaponSet: 'set1' });
    expect(toSet1.weaponSet1Nodes).toEqual([7]);
    expect(toSet1.weaponSet2Nodes).toEqual([3]);
  });

  it('plans and unplans without duplicating or planning allocated nodes', () => {
    const next = applyPobPassiveTreeEdit(baseSpec(), { unplan: [11], plan: [12, 13, 1, 13] });
    expect(next.plannedNodes).toEqual([10, 12, 13]);
  });

  it('does not mutate the input spec', () => {
    const spec = baseSpec();
    applyPobPassiveTreeEdit(spec, { allocate: [9], refund: [1], plan: [20] });
    expect(spec).toEqual(baseSpec());
  });

  it('sanitizes untrusted IPC input', () => {
    expect(sanitizePobNodeIds([1, -1, 2.5, '3', 1, 4])).toEqual([1, 4]);
    expect(sanitizePobNodeIds('nope')).toEqual([]);
    expect(sanitizePobNodeIds(Array.from({ length: 5000 }, (_, i) => i))).toHaveLength(
      POB_TREE_EDIT_MAX_IDS,
    );
    expect(sanitizePobPassiveTreeEdit(null)).toBeNull();
    expect(sanitizePobPassiveTreeEdit({ allocate: ['x'] })).toBeNull();
    expect(sanitizePobPassiveTreeEdit({ allocate: [5], weaponSet: 'set9', plan: [6] })).toEqual({
      allocate: [5],
      plan: [6],
    });
    expect(sanitizePobPassiveTreeEdit({ refund: [1], unplan: [2], weaponSet: 'set1' })).toEqual({
      refund: [1],
      unplan: [2],
      weaponSet: 'set1',
    });
  });
});
