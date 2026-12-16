/**
 * Incremental passive tree edits for Path of Building (PoE 2) builds.
 *
 * Callers describe *what changed* (nodes to allocate, refund, plan, or unplan) instead of sending
 * whole node arrays, so concurrent edits compose: the host applies each edit to the latest
 * persisted spec, and the renderer applies the same edit optimistically to its local copy.
 *
 * @module
 */
import type { PobTreeSpec } from './types.js';

/** Maximum node IDs accepted per edit list (a full PoE 2 tree has ~5k nodes). */
export const POB_TREE_EDIT_MAX_IDS = 1024;

/** One incremental passive tree edit, applied by {@link applyPobPassiveTreeEdit}. */
export interface PobPassiveTreeEdit {
  /** Node IDs to allocate (appended to `nodes`, removed from `plannedNodes`). */
  allocate?: number[];
  /** Node IDs to refund (removed from `nodes` and both weapon sets). */
  refund?: number[];
  /**
   * PoE 2 weapon set the `allocate` nodes belong to: they are added to that set and removed from
   * the other one. Omit for main-tree allocations.
   */
  weaponSet?: 'set1' | 'set2';
  /** Node IDs appended, in order, to the planned progression queue (skipping allocated ones). */
  plan?: number[];
  /** Node IDs removed from the planned progression queue. */
  unplan?: number[];
}

/** The passive tree spec fields an edit reads and writes. */
export type PobPassiveTreeEditableSpec = Pick<
  PobTreeSpec,
  'nodes' | 'plannedNodes' | 'weaponSet1Nodes' | 'weaponSet2Nodes'
>;

/**
 * Normalizes untrusted node ID input: keeps non-negative integers, drops duplicates, and caps the
 * list at {@link POB_TREE_EDIT_MAX_IDS} entries.
 *
 * @param ids - Raw node IDs (may be `undefined` or contain garbage from IPC).
 * @returns Clean, de-duplicated node IDs in their original order.
 */
export function sanitizePobNodeIds(ids: unknown): number[] {
  if (!Array.isArray(ids)) return [];
  const out: number[] = [];
  const seen = new Set<number>();
  for (const raw of ids) {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
    if (out.length >= POB_TREE_EDIT_MAX_IDS) break;
  }
  return out;
}

/**
 * Validates and normalizes an untrusted {@link PobPassiveTreeEdit} (e.g. received over IPC).
 *
 * @param raw - Candidate edit object.
 * @returns The sanitized edit, or `null` when `raw` is not an object or contains no changes.
 */
export function sanitizePobPassiveTreeEdit(raw: unknown): PobPassiveTreeEdit | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const edit: PobPassiveTreeEdit = {};
  const allocate = sanitizePobNodeIds(src.allocate);
  const refund = sanitizePobNodeIds(src.refund);
  const plan = sanitizePobNodeIds(src.plan);
  const unplan = sanitizePobNodeIds(src.unplan);
  if (allocate.length > 0) edit.allocate = allocate;
  if (refund.length > 0) edit.refund = refund;
  if (plan.length > 0) edit.plan = plan;
  if (unplan.length > 0) edit.unplan = unplan;
  if (src.weaponSet === 'set1' || src.weaponSet === 'set2') edit.weaponSet = src.weaponSet;
  return edit.allocate || edit.refund || edit.plan || edit.unplan ? edit : null;
}

/**
 * Applies an incremental edit to a passive tree spec without mutating the input.
 *
 * Order of operations: refund, allocate (with optional weapon set), unplan, plan. Allocated nodes
 * never remain in the planned queue.
 *
 * @param spec - Current spec (only node lists are read).
 * @param edit - Edit to apply (sanitize untrusted input with {@link sanitizePobPassiveTreeEdit}).
 * @returns A copy of `spec` with updated `nodes`, `plannedNodes`, and weapon set lists.
 * @example
 * ```ts
 * const next = applyPobPassiveTreeEdit(spec, { allocate: [101, 102], weaponSet: 'set1' });
 * ```
 */
export function applyPobPassiveTreeEdit<T extends PobPassiveTreeEditableSpec>(
  spec: T,
  edit: PobPassiveTreeEdit,
): T {
  const refund = new Set(sanitizePobNodeIds(edit.refund));
  const allocate = sanitizePobNodeIds(edit.allocate);
  const allocateSet = new Set(allocate);

  let nodes = spec.nodes.filter((id) => !refund.has(id));
  let set1 = spec.weaponSet1Nodes.filter((id) => !refund.has(id));
  let set2 = spec.weaponSet2Nodes.filter((id) => !refund.has(id));

  if (allocate.length > 0) {
    const present = new Set(nodes);
    nodes = [...nodes, ...allocate.filter((id) => !present.has(id))];
    if (edit.weaponSet === 'set1') {
      const inSet = new Set(set1);
      set1 = [...set1, ...allocate.filter((id) => !inSet.has(id))];
      set2 = set2.filter((id) => !allocateSet.has(id));
    } else if (edit.weaponSet === 'set2') {
      const inSet = new Set(set2);
      set2 = [...set2, ...allocate.filter((id) => !inSet.has(id))];
      set1 = set1.filter((id) => !allocateSet.has(id));
    }
  }

  const allocatedNow = new Set(nodes);
  const unplan = new Set(sanitizePobNodeIds(edit.unplan));
  const planned = spec.plannedNodes.filter((id) => !unplan.has(id) && !allocatedNow.has(id));
  const plannedSet = new Set(planned);
  for (const id of sanitizePobNodeIds(edit.plan)) {
    if (allocatedNow.has(id) || plannedSet.has(id)) continue;
    plannedSet.add(id);
    planned.push(id);
  }

  return {
    ...spec,
    nodes,
    plannedNodes: planned,
    weaponSet1Nodes: set1,
    weaponSet2Nodes: set2,
  };
}
