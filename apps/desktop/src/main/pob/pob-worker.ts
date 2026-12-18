/**
 * Isolated Node `worker_threads` runner executing unmodified upstream
 * `PathOfBuildingCommunity/PathOfBuilding-PoE2` Lua scripts and `TreeData` inside
 * a zero-native-build WebAssembly Lua 5.2.4 VM (`rainsi-lua`).
 *
 * All filesystem reads are jailed strictly inside `runtimeDir`; `os.execute`, network
 * sockets, and writes outside memory are disabled.
 *
 * @module
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parentPort } from 'node:worker_threads';
import zlib from 'node:zlib';
import { LuaEngine } from 'rainsi-lua';
import {
  computePobStatDelta,
  equipItemOnBuildDocument,
  parsePobXml,
  POB_SMOKE_TEST_BUILD_XML,
  POB_XML_MAX_BYTES,
  serializePobXml,
  validatePobSmokeResult,
  buildPobTreeArtReport,
  type PobCalculationSummary,
  type PobItemSlotComparison,
  type PobNodeDeltaResult,
  type PobPlannerCatalog,
  type PobTreeGraph,
} from '@poetoolkit/core';
import {
  POB_LUA_BRIDGE_SCRIPT,
  POB_LUA_COMPAT_PRELUDE,
  transpilePobLua,
} from './lua-transpiler.js';

/** RPC request sent from Main to the PoB Lua worker. */
export type PobWorkerRequest =
  | {
      id: number;
      type: 'init';
      runtimeDir: string;
      runtimeVersion: string;
      wasmPath: string;
      /** Expected SHA-256 of the WASM binary; the worker refuses to load any other binary. */
      wasmSha256?: string;
      debug?: boolean;
    }
  | { id: number; type: 'calculateBuild'; xml: string }
  | { id: number; type: 'getTreeGraph'; treeVersion?: string }
  | { id: number; type: 'getPlannerCatalog' }
  | {
      id: number;
      type: 'evaluateItemDelta';
      buildXml: string;
      pobItemText: string;
      candidateSlots: string[];
      itemName: string;
      itemBaseType: string;
      itemRarity: string;
      itemClass: string;
    }
  | {
      id: number;
      type: 'evaluateNodeDelta';
      buildXml: string;
      nodeId: number;
      nodeName: string;
      action: 'allocate' | 'refund';
      pathNodeIds: number[];
    }
  | { id: number; type: 'smokeCheck' };

/** RPC response sent from the PoB Lua worker back to Main. */
export type PobWorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

let engine: LuaEngine | null = null;
let activeRuntimeDir = '';
let activeRuntimeVersion = '';
let luaSourceCache = new Map<string, string>();
let lastCalcXml: string | null = null;
let lastCalcSummary: PobCalculationSummary | null = null;

function resolveSafeFile(runtimeRoot: string, relPath: string): string | null {
  const cleaned = String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
  if (!cleaned || cleaned.includes('..') || cleaned.startsWith('/') || /^[A-Za-z]:/.test(cleaned)) {
    return null;
  }

  const srcDir = path.join(runtimeRoot, 'src');
  const runtimeLuaDir = path.join(runtimeRoot, 'runtime', 'lua');
  const candidates = [
    path.resolve(srcDir, cleaned),
    path.resolve(runtimeRoot, cleaned),
    path.resolve(runtimeLuaDir, cleaned),
  ];

  for (const cand of candidates) {
    if (
      (cand === runtimeRoot || cand.startsWith(`${runtimeRoot}${path.sep}`)) &&
      fs.existsSync(cand) &&
      fs.statSync(cand).isFile()
    ) {
      return cand;
    }
  }
  return null;
}

function listSafeGlob(runtimeRoot: string, pattern: string): Array<{ name: string; isDir: boolean }> {
  const normalized = String(pattern || '').replace(/\\/g, '/');
  if (normalized.includes('..') || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    return [];
  }
  const dirPart = path.posix.dirname(normalized);
  const basePattern = path.posix.basename(normalized);
  const srcDir = path.join(runtimeRoot, 'src');
  const absDir = path.resolve(srcDir, dirPart === '.' ? '' : dirPart);
  if (
    !(absDir === runtimeRoot || absDir.startsWith(`${runtimeRoot}${path.sep}`)) ||
    !fs.existsSync(absDir) ||
    !fs.statSync(absDir).isDirectory()
  ) {
    return [];
  }
  const regexStr =
    '^' +
    basePattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.') +
    '$';
  const re = new RegExp(regexStr, 'i');
  const out: Array<{ name: string; isDir: boolean }> = [];
  for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (re.test(ent.name)) {
      out.push({ name: ent.name, isDir: ent.isDirectory() });
    }
  }
  return out;
}

async function initRuntime(
  runtimeDir: string,
  runtimeVersion: string,
  wasmPath: string,
  debug = false,
  wasmSha256?: string,
): Promise<{ version: string; treeVersion: string; bootMs: number }> {
  const t0 = Date.now();
  if (engine) {
    try {
      engine.close();
    } catch {
      // ignore close errors
    }
    engine = null;
  }

  activeRuntimeDir = path.resolve(runtimeDir);
  activeRuntimeVersion = runtimeVersion;
  luaSourceCache = new Map();
  lastCalcXml = null;
  lastCalcSummary = null;

  const wasmBytes = new Uint8Array(fs.readFileSync(wasmPath));
  if (wasmSha256) {
    const actual = crypto.createHash('sha256').update(wasmBytes).digest('hex');
    if (actual !== wasmSha256.toLowerCase()) {
      throw new Error(`Refusing to load Lua WASM binary with unexpected SHA-256 ${actual}.`);
    }
  }
  const vm = await LuaEngine.create({
    version: '5.2.4',
    wasmSource: wasmBytes,
  });

  try {
    vm.setGlobal('__host_debug', Boolean(debug));
    vm.registerFunction('__host_readFile', (relPath: string) => {
      const full = resolveSafeFile(activeRuntimeDir, relPath);
      if (!full) return null;
      return fs.readFileSync(full, 'utf8');
    });

    vm.registerFunction('__host_readLua', (relPath: string) => {
      const full = resolveSafeFile(activeRuntimeDir, relPath);
      if (!full) return null;
      const cached = luaSourceCache.get(full);
      if (cached !== undefined) return cached;
      const transpiled = transpilePobLua(fs.readFileSync(full, 'utf8'));
      luaSourceCache.set(full, transpiled);
      return transpiled;
    });

    vm.registerFunction('__host_listGlob', (pattern: string) => {
      return listSafeGlob(activeRuntimeDir, pattern);
    });

    vm.registerFunction('__host_deflateB64', (b64: string) => {
      return zlib.deflateSync(Buffer.from(String(b64 || ''), 'base64')).toString('base64');
    });

    vm.registerFunction('__host_inflateB64', (b64: string) => {
      // Cap output: Lua can be handed attacker-controlled share codes (decompression bombs).
      return zlib
        .inflateSync(Buffer.from(String(b64 || ''), 'base64'), { maxOutputLength: POB_XML_MAX_BYTES })
        .toString('base64');
    });

    vm.registerFunction('__host_log', (msg: string) => {
      if (debug) {
        // eslint-disable-next-line no-console
        console.log('[POB-LUA]', msg);
      }
    });

    vm.doString(POB_LUA_COMPAT_PRELUDE);
    vm.doString(POB_LUA_BRIDGE_SCRIPT);

    const bootJson = vm.call('__poetoolkit_boot') as string;
    const parsed = JSON.parse(bootJson) as { version: string; treeVersion: string };
    engine = vm;

    return {
      version: runtimeVersion || parsed.version,
      treeVersion: parsed.treeVersion,
      bootMs: Date.now() - t0,
    };
  } catch (err) {
    try {
      vm.close();
    } catch {
      // ignore close errors
    }
    throw err;
  }
}

/** Lists the WebP artwork sheets present in `<runtime>/src/TreeData/<treeVersion>/`. */
function listTreeSheets(runtimeRoot: string, treeVersion: string): string[] {
  if (!/^\d+_\d+$/.test(treeVersion)) return [];
  try {
    return fs
      .readdirSync(path.join(runtimeRoot, 'src', 'TreeData', treeVersion))
      .filter((name) => name.toLowerCase().endsWith('.webp'));
  } catch {
    return [];
  }
}

function requireEngine(): LuaEngine {
  if (!engine) {
    throw new Error('PoB Lua runtime is not initialized.');
  }
  return engine;
}

function calculateBuildXml(xml: string, updateCache = true): PobCalculationSummary {
  if (lastCalcXml === xml && lastCalcSummary) {
    return { ...lastCalcSummary, calculatedAtMs: Date.now() };
  }
  const vm = requireEngine();
  const jsonText = vm.call('__poetoolkit_calculate', xml, activeRuntimeVersion) as string;
  const summary = JSON.parse(jsonText) as PobCalculationSummary;
  summary.calculatedAtMs = Date.now();
  if (updateCache) {
    lastCalcXml = xml;
    lastCalcSummary = summary;
  }
  return summary;
}

function exportTreeGraph(treeVersion?: string): PobTreeGraph {
  const vm = requireEngine();
  const jsonText = vm.call('__poetoolkit_export_tree', treeVersion ?? '', activeRuntimeVersion) as string;
  return JSON.parse(jsonText) as PobTreeGraph;
}

function exportPlannerCatalog(): PobPlannerCatalog {
  const vm = requireEngine();
  const jsonText = vm.call('__poetoolkit_export_planner_catalog', activeRuntimeVersion) as string;
  return JSON.parse(jsonText) as PobPlannerCatalog;
}

function evaluateItemDelta(
  buildXml: string,
  pobItemText: string,
  candidateSlots: string[],
  meta: { itemName: string; itemBaseType: string; itemRarity: string; itemClass: string },
): { comparisons: PobItemSlotComparison[]; bestSlot: string } {
  const baseDoc = parsePobXml(buildXml, { id: 'delta-tmp' });
  const before = calculateBuildXml(buildXml);
  const activeSet =
    baseDoc.itemSets.find((s) => s.id === baseDoc.activeItemSetId) ?? baseDoc.itemSets[0];

  const slotsToTest = candidateSlots.length > 0 ? candidateSlots.slice(0, 3) : ['Weapon 1'];
  const comparisons: PobItemSlotComparison[] = [];

  for (const slot of slotsToTest) {
    const prevItemId = activeSet?.slots[slot];
    const prevItem = prevItemId ? baseDoc.items.find((it) => it.id === prevItemId) : undefined;
    const { doc: modified } = equipItemOnBuildDocument(baseDoc, {
      slot,
      pobItemText,
      name: meta.itemName,
      baseType: meta.itemBaseType,
      rarity: meta.itemRarity,
      itemClass: meta.itemClass,
    });
    const modifiedXml = serializePobXml(modified);
    // Keep the baseline build cached across slot/hover probes to avoid 2x recalcs.
    const after = calculateBuildXml(modifiedXml, false);
    comparisons.push({
      slot,
      replacedItemName: prevItem ? prevItem.name : null,
      before,
      after,
      delta: computePobStatDelta(before, after),
    });
  }

  let bestSlot = comparisons[0]?.slot ?? slotsToTest[0];
  let bestScore = -Infinity;
  for (const c of comparisons) {
    const score = c.delta.dpsDeltaPct * 2 + c.delta.ehpDeltaPct + c.delta.spiritDelta * 0.5;
    if (score > bestScore) {
      bestScore = score;
      bestSlot = c.slot;
    }
  }

  return { comparisons, bestSlot };
}

function evaluateNodeDelta(
  buildXml: string,
  nodeId: number,
  nodeName: string,
  action: 'allocate' | 'refund',
  pathNodeIds: number[],
): PobNodeDeltaResult {
  const baseDoc = parsePobXml(buildXml, { id: 'node-delta-tmp' });
  const before = calculateBuildXml(buildXml);
  const specIdx = Math.min(Math.max(0, baseDoc.activeSpecIndex), baseDoc.treeSpecs.length - 1);
  const spec = baseDoc.treeSpecs[specIdx];
  const nodeSet = new Set<number>(spec.nodes);

  if (action === 'allocate') {
    for (const id of pathNodeIds) nodeSet.add(id);
  } else {
    for (const id of pathNodeIds) nodeSet.delete(id);
  }

  const nextSpecs = baseDoc.treeSpecs.map((s, idx) =>
    idx === specIdx ? { ...s, nodes: [...nodeSet] } : s,
  );
  const modifiedXml = serializePobXml({ ...baseDoc, treeSpecs: nextSpecs });
  const after = calculateBuildXml(modifiedXml, false);

  return {
    nodeId,
    nodeName,
    action,
    pathNodeIds,
    pointsDelta: action === 'allocate' ? pathNodeIds.length : -pathNodeIds.length,
    delta: computePobStatDelta(before, after),
    computedAtMs: Date.now(),
  };
}

async function handleRequest(req: PobWorkerRequest): Promise<unknown> {
  switch (req.type) {
    case 'init':
      return initRuntime(req.runtimeDir, req.runtimeVersion, req.wasmPath, req.debug, req.wasmSha256);
    case 'calculateBuild':
      return calculateBuildXml(req.xml);
    case 'getTreeGraph':
      return exportTreeGraph(req.treeVersion);
    case 'getPlannerCatalog':
      return exportPlannerCatalog();
    case 'evaluateItemDelta':
      return evaluateItemDelta(req.buildXml, req.pobItemText, req.candidateSlots, {
        itemName: req.itemName,
        itemBaseType: req.itemBaseType,
        itemRarity: req.itemRarity,
        itemClass: req.itemClass,
      });
    case 'evaluateNodeDelta':
      return evaluateNodeDelta(
        req.buildXml,
        req.nodeId,
        req.nodeName,
        req.action,
        req.pathNodeIds,
      );
    case 'smokeCheck': {
      const tree = exportTreeGraph();
      const summary = calculateBuildXml(POB_SMOKE_TEST_BUILD_XML);
      const verdict = validatePobSmokeResult(summary, tree);
      // Artwork drift is reported, never fatal: art problems only degrade drawing.
      const artReport = buildPobTreeArtReport(tree, {
        presentSheets: listTreeSheets(activeRuntimeDir, tree.version),
      });
      return {
        ...verdict,
        treeVersion: tree.version,
        nodeCount: tree.nodes.length,
        summary,
        artReport,
      };
    }
  }
}

if (parentPort) {
  parentPort.on('message', (req: PobWorkerRequest) => {
    void handleRequest(req)
      .then((result) => {
        parentPort?.postMessage({ id: req.id, ok: true, result } satisfies PobWorkerResponse);
      })
      .catch((err: unknown) => {
        parentPort?.postMessage({
          id: req.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        } satisfies PobWorkerResponse);
      });
  });
}
