import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  POB_SMOKE_TEST_BUILD_XML,
  POE2_SAMPLE_ITEMS,
  type PobCalculationSummary,
  type PobItemDeltaResult,
  type PobTreeGraph,
} from '@poetoolkit/core';
import type { IPobLuaEngine } from '../pob/pob-engine.js';
import {
  PobService,
  type PobActiveBuildChangedPayload,
  type PobBuildMutationResult,
} from '../services/pob.js';
import { clipboard, invokeIpc, resetElectronMock } from '../testing/electron-mock.js';
import { createTestContext, type TestContext } from '../testing/fake-context.js';
import { registerPobHandlers } from './pob.js';

vi.mock('electron', () => import('../testing/electron-mock.js'));

const SAMPLE_SUMMARY: PobCalculationSummary = {
  totalDps: 12500,
  combinedDps: 14200,
  fullDps: 14200,
  hitDps: 12500,
  dotDps: 1700,
  averageHit: 3100,
  critChance: 28,
  critMultiplier: 260,
  speed: 4.03,
  hitChance: 100,
  activeSkillName: 'Lightning Arrow',
  skillBreakdown: [],
  ehp: 18500,
  life: 2400,
  lifeUnreserved: 2400,
  energyShield: 650,
  mana: 520,
  manaUnreserved: 420,
  armour: 1200,
  evasion: 9400,
  blockChance: 0,
  fireRes: 75,
  coldRes: 75,
  lightningRes: 75,
  chaosRes: 22,
  fireResOvercap: 15,
  coldResOvercap: 8,
  lightningResOvercap: 12,
  chaosResOvercap: 0,
  spirit: 130,
  spiritReserved: 60,
  spiritUnreserved: 70,
  str: 48,
  dex: 215,
  int: 72,
  reqStr: 40,
  reqDex: 180,
  reqInt: 60,
  unmetRequirements: [],
  runtimeVersion: '0.26.0',
  treeVersion: '1_0',
  calculatedAtMs: 1000,
  durationMs: 18,
  warnings: [],
};

const SAMPLE_GRAPH: PobTreeGraph = {
  version: '1_0',
  runtimeVersion: '0.26.0',
  bounds: { minX: -100, maxX: 100, minY: -100, maxY: 100 },
  nodes: [
    {
      id: 100,
      stringId: 'ranger_start',
      name: 'Ranger Start',
      kind: 'class-start',
      x: 0,
      y: 0,
      group: 1,
      orbit: 0,
      orbitIndex: 0,
      stats: [],
      neighbors: [101],
      classStartIndex: 2,
    },
    {
      id: 101,
      stringId: 'swiftness_notable',
      name: 'Swiftness',
      kind: 'notable',
      x: 50,
      y: 0,
      group: 1,
      orbit: 1,
      orbitIndex: 0,
      stats: ['+20 to Dexterity', '12% increased Attack Speed'],
      neighbors: [100],
    },
  ],
  edges: [{ from: 100, to: 101, isOrbitArc: false }],
  classes: [
    {
      id: 2,
      name: 'Ranger',
      startNodeId: 100,
      ascendancies: [{ id: 1, name: 'Deadeye', internalId: 'Ranger1' }],
    },
  ],
};

describe('pob:* IPC handlers + PobService', () => {
  let t: TestContext;
  let fakeEngine: IPobLuaEngine;
  let onActiveBuildChanged: ReturnType<typeof vi.fn<(payload: PobActiveBuildChangedPayload) => void>>;

  beforeEach(async () => {
    resetElectronMock();
    t = await createTestContext();

    // Seed a verified runtime row in SQLite pointing to tmpDir so ensureEngineReady succeeds
    const runtimeDir = `${t.tmpDir}/pob-runtime/0.26.0`;
    const fs = await import('node:fs');
    fs.mkdirSync(`${runtimeDir}/src`, { recursive: true });
    fs.writeFileSync(`${runtimeDir}/src/Launch.lua`, '-- test', 'utf8');
    t.ctx.localDb.upsertPobRuntimeVersion({
      version: '0.26.0',
      tagName: 'v0.26.0',
      archiveSha256: 'abc',
      manifestSha256: 'def',
      treeVersion: '1_0',
      installPath: runtimeDir,
      smokePassed: true,
      isActive: true,
      isBundled: true,
      installedAtMs: Date.now(),
    });

    let workerState: 'stopped' | 'ready' = 'stopped';
    fakeEngine = {
      getWorkerState: () => workerState,
      ensureStarted: vi.fn(async () => {
        workerState = 'ready';
        return { version: '0.26.0', treeVersion: '1_0' };
      }),
      calculateBuild: vi.fn(async () => SAMPLE_SUMMARY),
      getTreeGraph: vi.fn(async () => SAMPLE_GRAPH),
      getPlannerCatalog: vi.fn(async () => ({
        runtimeVersion: '0.26.0',
        gems: [
          {
            gemId: 'Metadata/Items/Gems/SkillGemLightningArrow',
            gameId: 'Metadata/Items/Gems/SkillGemLightningArrow',
            name: 'Lightning Arrow',
            isSupport: false,
            isMeta: false,
          },
          {
            gemId: 'Metadata/Items/Gems/SkillGemCompressedDurationSupport',
            gameId: 'Metadata/Items/Gems/SupportGemFastForward',
            name: 'Compressed Duration I',
            isSupport: true,
            isMeta: false,
          },
        ],
        uniques: [
          {
            name: "Kalandra's Touch",
            baseType: 'Gold Ring',
            rawText: "Rarity: Unique\nKalandra's Touch\nGold Ring\nReflects your other Ring",
          },
        ],
      })),
      evaluateItemDelta: vi.fn(async ({ candidateSlots }) => ({
        bestSlot: candidateSlots[0],
        comparisons: candidateSlots.map((slot: string) => ({
          slot,
          replacedItemName: null,
          before: SAMPLE_SUMMARY,
          after: { ...SAMPLE_SUMMARY, combinedDps: 16400, totalDps: 14700 },
          delta: {
            dpsDelta: 2200,
            dpsDeltaPct: 15.49,
            ehpDelta: 500,
            ehpDeltaPct: 2.7,
            lifeDelta: 40,
            energyShieldDelta: 0,
            spiritDelta: 0,
            spiritUnreservedDelta: 0,
            strDelta: 0,
            dexDelta: 12,
            intDelta: 0,
            fireResDelta: 0,
            coldResDelta: 0,
            lightningResDelta: 0,
            chaosResDelta: 0,
            unmetRequirements: [],
          },
        })),
      })),
      evaluateNodeDelta: vi.fn(async ({ nodeId, nodeName, action, pathNodeIds }) => ({
        nodeId,
        nodeName,
        action,
        pathNodeIds,
        pointsDelta: action === 'allocate' ? pathNodeIds.length : -pathNodeIds.length,
        delta: {
          dpsDelta: 450,
          dpsDeltaPct: 3.17,
          ehpDelta: 120,
          ehpDeltaPct: 0.65,
          lifeDelta: 0,
          energyShieldDelta: 0,
          spiritDelta: 0,
          spiritUnreservedDelta: 0,
          strDelta: 0,
          dexDelta: 20,
          intDelta: 0,
          fireResDelta: 0,
          coldResDelta: 0,
          lightningResDelta: 0,
          chaosResDelta: 0,
          unmetRequirements: [],
        },
        computedAtMs: Date.now(),
      })),
      runIsolatedSmokeProbe: vi.fn(async () => ({ ok: true, reasons: [], treeVersion: '1_0' })),
      dispose: vi.fn(() => {
        workerState = 'stopped';
      }),
    };

    onActiveBuildChanged = vi.fn<(payload: PobActiveBuildChangedPayload) => void>();
    const pobService = new PobService(
      t.tmpDir,
      t.ctx.localDb,
      vi.fn(),
      () => t.ctx.registry.getConfig('pob') as never,
      () => t.ctx.registry.isEnabled('pob'),
      {
        onRuntimeStatus: vi.fn(),
        onItemDelta: vi.fn(),
        onActiveBuildChanged,
        engine: fakeEngine,
        bundledFallbackOverride: null,
      },
    );
    t.ctx.services.pob = pobService;
    registerPobHandlers(t.ctx);
  });

  afterEach(() => {
    t.ctx.services.pob.dispose();
    t.cleanup();
  });

  it('creates, exports, re-imports, clones, snapshots, and deletes PoB builds end-to-end', async () => {
    const created = await invokeIpc<PobBuildMutationResult>('pob:createBuild', {
      name: 'Deadeye LA',
      className: 'Ranger',
      ascendancyName: 'Deadeye',
      level: 85,
    });
    expect(created.doc.name).toBe('Deadeye LA');
    expect(created.summary?.combinedDps).toBe(14200);
    expect(created.builds).toHaveLength(1);

    const exportedCode = await invokeIpc<{ format: string; payload: string }>('pob:exportBuild', {
      buildId: created.doc.id,
      format: 'code',
    });
    expect(exportedCode.format).toBe('code');
    expect(exportedCode.payload.length).toBeGreaterThan(20);

    const reimported = await invokeIpc<PobBuildMutationResult>('pob:importBuild', {
      mode: 'code',
      input: exportedCode.payload,
      name: 'Reimported LA',
    });
    expect(reimported.doc.name).toBe('Reimported LA');
    expect(reimported.doc.level).toBe(85);
    expect(reimported.builds).toHaveLength(2);

    const snap = await invokeIpc<{ id: string; label: string }>('pob:saveSnapshot', created.doc.id, 'Before Endgame');
    expect(snap.label).toBe('Before Endgame');
    const snaps = await invokeIpc<Array<{ id: string }>>('pob:listSnapshots', created.doc.id);
    expect(snaps).toHaveLength(1);

    const updated = await invokeIpc<PobBuildMutationResult>('pob:updatePassives', {
      buildId: created.doc.id,
      allocatedNodes: [100, 101],
      plannedNodes: [102, 103],
    });
    expect(updated.doc.treeSpecs[0].nodes).toEqual([100, 101]);
    expect(updated.doc.treeSpecs[0].plannedNodes).toEqual([102, 103]);

    const restored = await invokeIpc<PobBuildMutationResult>(
      'pob:restoreSnapshot',
      created.doc.id,
      snap.id,
    );
    expect(restored.doc.treeSpecs[0].nodes).toEqual([]);
  });

  it('imports raw XML, equips clipboard items, evaluates deltas, and caches the passive tree graph', async () => {
    await invokeIpc('pob:importBuild', {
      mode: 'xml',
      input: POB_SMOKE_TEST_BUILD_XML,
      name: 'Smoke Ranger',
    });

    const bowText = POE2_SAMPLE_ITEMS[0].clipboardText;
    const delta = await invokeIpc<PobItemDeltaResult | null>('pob:evaluateItemDelta', {
      rawItemText: bowText,
    });
    expect(delta).not.toBeNull();
    expect(delta!.bestSlot).toBe('Weapon 1');
    expect(delta!.comparisons[0].delta.dpsDelta).toBe(2200);

    clipboard.readText.mockResolvedValueOnce(bowText);
    const equipped = await invokeIpc<PobBuildMutationResult>('pob:equipClipboardItem', {});
    expect(equipped.doc.items.length).toBeGreaterThanOrEqual(1);
    expect(equipped.doc.itemSets[0].slots['Weapon 1']).toBeDefined();

    const g1 = await invokeIpc<PobTreeGraph>('pob:getTreeGraph');
    const g2 = await invokeIpc<PobTreeGraph>('pob:getTreeGraph');
    expect(g1.nodes).toHaveLength(2);
    expect(g2.nodes).toHaveLength(2);
    // Second call served from SQLite api_cache!
    expect(fakeEngine.getTreeGraph).toHaveBeenCalledTimes(1);
  });

  it('composes rapid incremental tree edits and recalculates in the background', async () => {
    const created = await invokeIpc<PobBuildMutationResult>('pob:createBuild', { name: 'Edits' });
    const buildId = created.doc.id;

    // Hold the background calculation so both edits land while it is "running".
    let releaseFirst!: (s: PobCalculationSummary) => void;
    vi.mocked(fakeEngine.calculateBuild)
      .mockImplementationOnce(() => new Promise((resolve) => (releaseFirst = resolve)))
      .mockImplementationOnce(async () => ({ ...SAMPLE_SUMMARY, combinedDps: 99_999 }));

    const [first, second] = await Promise.all([
      invokeIpc<PobBuildMutationResult>('pob:updatePassives', { buildId, edit: { allocate: [100, 101] } }),
      invokeIpc<PobBuildMutationResult>('pob:updatePassives', { buildId, edit: { allocate: [102], plan: [103] } }),
    ]);
    // Neither click is lost, and each call returned without waiting for the calculation.
    expect(first.summaryPending).toBe(true);
    expect(second.summaryPending).toBe(true);
    expect(second.doc.treeSpecs[0].nodes).toEqual([100, 101, 102]);
    expect(second.doc.treeSpecs[0].plannedNodes).toEqual([103]);
    expect(t.ctx.services.pob.getBuild(buildId)?.doc.treeSpecs[0].nodes).toEqual([100, 101, 102]);

    // The first (now stale) result must not be stored; a second calculation runs on the latest XML.
    releaseFirst({ ...SAMPLE_SUMMARY, combinedDps: 1 });
    await vi.waitFor(() => {
      expect(t.ctx.services.pob.getBuild(buildId)?.summary?.combinedDps).toBe(99_999);
    });
    expect(fakeEngine.calculateBuild).toHaveBeenCalledTimes(3); // create + 2 background runs
    expect(onActiveBuildChanged).toHaveBeenLastCalledWith(
      expect.objectContaining({ summary: expect.objectContaining({ combinedDps: 99_999 }) }),
    );

    const refunded = await invokeIpc<PobBuildMutationResult>('pob:updatePassives', {
      buildId,
      edit: { refund: [101] },
    });
    expect(refunded.doc.treeSpecs[0].nodes).toEqual([100, 102]);
  });

  it('validates tree and delta payloads and coalesces hover node deltas', async () => {
    const created = await invokeIpc<PobBuildMutationResult>('pob:createBuild', { name: 'Validate' });
    await expect(
      invokeIpc('pob:updatePassives', { buildId: created.doc.id, allocatedNodes: 'nope' }),
    ).rejects.toThrow(/must be an array/);
    await expect(
      invokeIpc('pob:updatePassives', { buildId: created.doc.id, level: 500 }),
    ).rejects.toThrow(/level/);
    await expect(
      invokeIpc('pob:evaluateNodeDelta', { nodeId: 101, nodeName: 'x', action: 'explode', pathNodeIds: [101] }),
    ).rejects.toThrow(/Invalid passive node delta/);

    await invokeIpc('pob:evaluateNodeDelta', {
      nodeId: 101,
      nodeName: 'Swiftness',
      action: 'allocate',
      pathNodeIds: [101, -5, 'x', 101],
    });
    expect(fakeEngine.evaluateNodeDelta).toHaveBeenLastCalledWith(
      expect.objectContaining({ pathNodeIds: [101] }),
      { supersedeKey: 'node-delta' },
    );
  });

  it('rejects oversized imports and decompression bombs', async () => {
    const zlib = await import('node:zlib');
    const { encodeBase64Url, POB_XML_MAX_BYTES } = await import('@poetoolkit/core');
    const bomb = encodeBase64Url(new Uint8Array(zlib.deflateSync(Buffer.alloc(POB_XML_MAX_BYTES + 4096))));
    await expect(invokeIpc('pob:importBuild', { mode: 'code', input: bomb })).rejects.toThrow(
      /could not decompress within/,
    );
    await expect(
      invokeIpc('pob:importBuild', { mode: 'xml', input: `<PathOfBuilding2>${'x'.repeat(POB_XML_MAX_BYTES)}` }),
    ).rejects.toThrow(/too large/);
  });

  it('falls back to the last verified runtime when the active one fails to boot', async () => {
    const fs = await import('node:fs');
    const olderDir = `${t.tmpDir}/pob-runtime/0.25.0`;
    fs.mkdirSync(`${olderDir}/src`, { recursive: true });
    fs.writeFileSync(`${olderDir}/src/Launch.lua`, '-- test', 'utf8');
    t.ctx.localDb.upsertPobRuntimeVersion({
      version: '0.25.0',
      tagName: 'v0.25.0',
      archiveSha256: 'a',
      manifestSha256: 'b',
      treeVersion: '1_0',
      installPath: olderDir,
      smokePassed: true,
      isActive: false,
      isBundled: false,
      installedAtMs: 1,
    });
    vi.mocked(fakeEngine.ensureStarted).mockRejectedValueOnce(new Error('Launch.lua:12: unexpected symbol'));

    const runtime = await t.ctx.services.pob.ensureEngineReady();
    expect(runtime.version).toBe('0.25.0');
    expect(fakeEngine.ensureStarted).toHaveBeenLastCalledWith(olderDir, '0.25.0');
    expect(t.ctx.localDb.getActivePobRuntimeVersion()?.version).toBe('0.25.0');
    expect(t.ctx.services.pob.getRuntimeStatus().rejectedRelease?.version).toBe('0.26.0');

    // Shutting down (or a broken WASM binary) never triggers a fallback.
    const { PobEngineError } = await import('../pob/pob-engine.js');
    vi.mocked(fakeEngine.ensureStarted).mockRejectedValueOnce(new PobEngineError('DISPOSED', 'disposed'));
    fakeEngine.dispose();
    await expect(t.ctx.services.pob.ensureEngineReady()).rejects.toThrow('disposed');
    vi.mocked(fakeEngine.ensureStarted).mockRejectedValueOnce(new Error('Refusing to load Lua WASM binary'));
    await expect(t.ctx.services.pob.ensureEngineReady()).rejects.toThrow(/Lua WASM/);
    expect(t.ctx.localDb.getActivePobRuntimeVersion()?.version).toBe('0.25.0');
  });

  it('runs scheduled update checks hourly and never auto-installs over a pin', async () => {
    vi.useFakeTimers();
    // Worst-case jitter (just under 10 minutes per tick), so the timeline below is deterministic.
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.999);
    try {
      const pob = t.ctx.services.pob;
      const available = { ...pob.getRuntimeStatus(), updateStatus: 'update-available' as const };
      const check = vi.spyOn(pob, 'checkRuntimeUpdate').mockResolvedValue(available);
      const install = vi.spyOn(pob, 'installRuntimeUpdate').mockResolvedValue(available);
      await t.ctx.registry.updatePluginConfig('pob', { autoInstallRuntimeUpdates: true, pinnedRuntimeVersion: '0.26.0' });

      await pob.runStartupMaintenance();
      expect(check).toHaveBeenCalledTimes(1);
      expect(install).not.toHaveBeenCalled();

      await t.ctx.registry.updatePluginConfig('pob', { pinnedRuntimeVersion: '' });
      await vi.advanceTimersByTimeAsync(71 * 60 * 1000);
      expect(check).toHaveBeenCalledTimes(2);
      expect(install).toHaveBeenCalledWith({ automatic: true });

      // A fresh "last checked" marker skips the network until it expires. It must outlive the
      // next tick (at most 70 minutes away), as the real 6-hour marker does.
      t.ctx.localDb.setCachedApi('pob:runtime:lastCheck', 'pob', {}, 3 * 60 * 60 * 1000);
      await vi.advanceTimersByTimeAsync(71 * 60 * 1000);
      expect(check).toHaveBeenCalledTimes(2);

      pob.dispose();
      t.ctx.localDb.clearApiCache('pob');
      await vi.advanceTimersByTimeAsync(3 * 71 * 60 * 1000);
      expect(check).toHaveBeenCalledTimes(2);
    } finally {
      random.mockRestore();
      vi.useRealTimers();
    }
  });

  it("counts only the player's own level-ups", async () => {
    const pob = t.ctx.services.pob;
    // No build yet: accepted, nothing learned.
    expect(pob.handleLevelUp({ characterName: 'Anyone', className: 'Titan', level: 2 })).toBe(true);
    expect(pob.getTrackedCharacterName()).toBeNull();

    await invokeIpc('pob:createBuild', { name: 'LA', className: 'Ranger', ascendancyName: 'Deadeye' });
    // A party member with another class is ignored and not learned.
    expect(pob.handleLevelUp({ characterName: 'PartyFriend', className: 'Titan', level: 40 })).toBe(false);
    // The first level-up matching the build's ascendancy is learned as the player.
    expect(pob.handleLevelUp({ characterName: 'ArrowQueen', className: 'Deadeye', level: 41 })).toBe(true);
    expect(pob.getTrackedCharacterName()).toBe('ArrowQueen');
    // From then on, only that name counts, even with a matching class.
    expect(pob.handleLevelUp({ characterName: 'OtherDeadeye', className: 'Deadeye', level: 50 })).toBe(false);
    expect(pob.handleLevelUp({ characterName: 'arrowqueen', className: 'Deadeye', level: 42 })).toBe(true);

    // A configured name overrides the learned one.
    await t.ctx.registry.updatePluginConfig('pob', { trackedCharacterName: 'PartyFriend' });
    expect(pob.handleLevelUp({ characterName: 'PartyFriend', className: 'Titan', level: 41 })).toBe(true);
    expect(pob.handleLevelUp({ characterName: 'ArrowQueen', className: 'Deadeye', level: 43 })).toBe(false);
  });

  it('refuses to start the worker after the service is disposed', async () => {
    t.ctx.services.pob.dispose();
    await expect(t.ctx.services.pob.ensureEngineReady()).rejects.toThrow(/shut down/);
    expect(fakeEngine.ensureStarted).not.toHaveBeenCalled();
  });

  it('refuses calculations and disposes worker when the pob plugin is disabled', async () => {
    await t.ctx.registry.setEnabled('pob', false);
    t.ctx.services.pob.syncRuntimeWithPluginState();
    expect(fakeEngine.dispose).toHaveBeenCalled();

    // Level-ups while disabled must return undefined and never mutate kv_state
    expect(
      t.ctx.services.pob.handleLevelUp({ characterName: 'DisabledChar', className: 'Ranger', level: 10 }),
    ).toBeUndefined();

    await expect(invokeIpc('pob:createBuild', { name: 'Blocked' })).rejects.toThrow(
      /disabled/i,
    );
  });

  it('imports .build JSON, exports stages atomically to BuildPlanner, and supports snapshot & custom folder sync', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const customPlannerDir = path.join(t.tmpDir, 'MyGames', 'BuildPlanner');
    await t.ctx.registry.updatePluginConfig('pob', { buildPlannerDirOverride: customPlannerDir });

    const dirInfo = await invokeIpc<{ resolvedDir: string; isCustom: boolean }>('pob:getBuildPlannerDir');
    expect(dirInfo.isCustom).toBe(true);
    expect(dirInfo.resolvedDir).toBe(path.resolve(customPlannerDir));

    // Import an in-game .build JSON payload directly through pob:importBuild
    const inGameJson = JSON.stringify({
      name: 'Deadeye Starter',
      ascendancy: 'Ranger1',
      passives: ['ranger_start', { id: 'swiftness_notable', weapon_set: 1 }],
      skills: [
        {
          id: 'Metadata/Items/Gems/SkillGemLightningArrow',
          additional_text: 'Level 20, 20% Quality',
          support_skills: ['Metadata/Items/Gems/SupportGemFastForward'],
        },
      ],
      inventory_slots: [{ inventory_id: 'Ring1', unique_name: "Kalandra's Touch" }],
    });
    const imported = await invokeIpc<{ doc: { id: string; name: string; ascendancyName: string; treeSpecs: Array<{ nodes: number[]; weaponSet1Nodes: number[] }> } }>(
      'pob:importBuild',
      { mode: 'ingame-json', input: inGameJson },
    );
    expect(imported.doc.name).toBe('Deadeye Starter');
    expect(imported.doc.ascendancyName).toBe('Deadeye');
    expect(imported.doc.treeSpecs[0].nodes).toEqual(expect.arrayContaining([100, 101]));
    expect(imported.doc.treeSpecs[0].weaponSet1Nodes).toEqual([101]);

    // Add a second progression stage (spec) and sync ALL stages directly to BuildPlanner
    const fullRec = t.ctx.services.pob.getBuild(imported.doc.id)!;
    const twoStageDoc = {
      ...fullRec.doc,
      treeSpecs: [
        { ...fullRec.doc.treeSpecs[0], title: 'Act 1', nodes: [100] },
        { ...fullRec.doc.treeSpecs[0], title: 'Endgame', nodes: [100, 101] },
      ],
      activeSpecIndex: 1,
    };
    await invokeIpc('pob:saveBuild', twoStageDoc, { setActive: true, recalculate: false });

    const syncRes = await invokeIpc<{
      ok: boolean;
      files: Array<{ filename: string; filePath: string; stageTitle: string }>;
    }>('pob:syncToBuildPlanner', { buildId: imported.doc.id, allSpecs: true });

    expect(syncRes.ok).toBe(true);
    expect(syncRes.files.map((f) => f.filename)).toEqual([
      'Deadeye Starter - Act 1.build',
      'Deadeye Starter - Endgame.build',
    ]);
    for (const f of syncRes.files) {
      expect(fs.existsSync(f.filePath)).toBe(true);
      const parsed = JSON.parse(fs.readFileSync(f.filePath, 'utf8')) as { name: string; ascendancy?: string };
      expect(parsed.ascendancy).toBe('Ranger1');
    }

    // Export a frozen progression snapshot directly to BuildPlanner as well
    const snap = await invokeIpc<{ id: string }>('pob:saveSnapshot', imported.doc.id, 'Act 2 Boss');
    const snapSync = await invokeIpc<{ ok: boolean; files: Array<{ filename: string; filePath: string }> }>(
      'pob:syncToBuildPlanner',
      { buildId: imported.doc.id, snapshotId: snap.id },
    );
    expect(snapSync.files[0].filename).toBe('Deadeye Starter - Act 2 Boss.build');
    expect(fs.existsSync(snapSync.files[0].filePath)).toBe(true);

    // Export .build JSON via pob:exportBuild
    const exportedJson = await invokeIpc<{ format: string; payload: string }>('pob:exportBuild', {
      buildId: imported.doc.id,
      format: 'ingame-json',
      specIndex: 0,
    });
    expect(exportedJson.format).toBe('ingame-json');
    expect(JSON.parse(exportedJson.payload)).toMatchObject({ name: 'Deadeye Starter', ascendancy: 'Ranger1' });

    // Deleting the build removes BOTH its SQLite record AND all of its synced .build files (stages + snapshots)
    const deleted = await invokeIpc<{
      builds: unknown[];
      deletedPlannerFiles?: string[];
    }>('pob:deleteBuild', imported.doc.id);
    expect(deleted.builds).toHaveLength(0);
    expect(deleted.deletedPlannerFiles?.slice().sort()).toEqual([
      'Deadeye Starter - Act 1.build',
      'Deadeye Starter - Act 2 Boss.build',
      'Deadeye Starter - Endgame.build',
    ]);
    for (const f of syncRes.files) {
      expect(fs.existsSync(f.filePath)).toBe(false);
    }
    expect(fs.existsSync(snapSync.files[0].filePath)).toBe(false);
  });

  it('preserves shared .build files when a surviving duplicate-named build exists and cancels pending auto-sync on delete', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const customPlannerDir = path.join(t.tmpDir, 'SharedPlanner');
    await t.ctx.registry.updatePluginConfig('pob', {
      buildPlannerDirOverride: customPlannerDir,
      autoSyncBuildPlanner: true,
    });

    const first = await invokeIpc<PobBuildMutationResult>('pob:createBuild', { name: 'Twin Build' });
    const second = await invokeIpc<PobBuildMutationResult>('pob:createBuild', { name: 'Twin Build' });
    const synced = await invokeIpc<{ files: Array<{ filePath: string }> }>('pob:syncToBuildPlanner', {
      buildId: first.doc.id,
      allSpecs: true,
    });
    expect(fs.existsSync(synced.files[0].filePath)).toBe(true);

    // Deleting the first build must NOT remove Twin Build.build because `second` still uses it
    const delFirst = await invokeIpc<{ deletedPlannerFiles?: string[] }>('pob:deleteBuild', first.doc.id);
    expect(delFirst.deletedPlannerFiles).toEqual([]);
    expect(fs.existsSync(synced.files[0].filePath)).toBe(true);

    // Deleting the last build owning that filename removes the .build file
    const delSecond = await invokeIpc<{ deletedPlannerFiles?: string[] }>('pob:deleteBuild', second.doc.id);
    expect(delSecond.deletedPlannerFiles).toEqual(['Twin Build.build']);
    expect(fs.existsSync(synced.files[0].filePath)).toBe(false);

    // Creating a build with autoSync enabled and deleting immediately must not recreate the file after debounce
    const ephemeral = await invokeIpc<PobBuildMutationResult>('pob:createBuild', { name: 'Ephemeral Build' });
    await invokeIpc('pob:deleteBuild', ephemeral.doc.id);
    await new Promise((resolve) => setTimeout(resolve, 950));
    expect(fs.existsSync(path.join(customPlannerDir, 'Ephemeral Build.build'))).toBe(false);
  });

  it('persists and clears build migration checklist progress in SQLite', async () => {
    const key = 'from-progress:pob_target:0';
    expect(await invokeIpc<string[]>('pob:getMigrationProgress', key)).toEqual([]);

    const saved = await invokeIpc<string[]>('pob:saveMigrationProgress', key, [
      'prep:level',
      'gear:Weapon 1',
      'prep:level',
    ]);
    expect(saved).toEqual(['prep:level', 'gear:Weapon 1']);
    expect(await invokeIpc<string[]>('pob:getMigrationProgress', key)).toEqual([
      'prep:level',
      'gear:Weapon 1',
    ]);

    expect(await invokeIpc<string[]>('pob:saveMigrationProgress', key, [])).toEqual([]);
    expect(await invokeIpc<string[]>('pob:getMigrationProgress', key)).toEqual([]);
  });
});
