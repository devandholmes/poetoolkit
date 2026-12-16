/**
 * IPC: Path of Building (PoE 2) runtime management, build CRUD, snapshots, import/export,
 * passive tree graph export, and item/node upgrade delta calculations (`pob:*`).
 *
 * Every mutating and calculation channel verifies that the `pob` plugin is enabled and
 * validates incoming arguments before invoking {@link PobService}.
 *
 * @module
 */
import fs from 'node:fs';
import { clipboard, dialog } from 'electron';
import {
  POB_PLUGIN,
  POB_XML_MAX_BYTES,
  prepareClipboardItemForPob,
  type PobBuildDocument,
} from '@poetoolkit/core';
import type { MainContext } from '../context.js';
import type {
  PobCreateBuildRequest,
  PobEquipItemRequest,
  PobExportBuildRequest,
  PobImportBuildRequest,
  PobUpdatePassivesRequest,
} from '../ipc-contract.js';
import { createHandleIpc } from './handle-ipc.js';

function assertPobEnabled(ctx: MainContext): void {
  if (!ctx.registry.isEnabled(POB_PLUGIN.manifest.id)) {
    throw new Error('Path of Building plugin is disabled. Enable it in Settings → General.');
  }
}

/**
 * Registers all `pob:*` IPC handlers on `ipcMain`.
 *
 * @param ctx - Host context.
 */
export function registerPobHandlers(ctx: MainContext): void {
  const handleIpc = createHandleIpc(ctx);
  const { pob } = ctx.services;

  // ======================== RUNTIME & AUTO-UPDATER ========================

  handleIpc('pob:getRuntimeStatus', async () => pob.getRuntimeStatus());

  handleIpc('pob:checkRuntimeUpdate', async () => {
    assertPobEnabled(ctx);
    return pob.checkRuntimeUpdate();
  });

  handleIpc('pob:installRuntimeUpdate', async () => {
    assertPobEnabled(ctx);
    return pob.installRuntimeUpdate();
  });

  handleIpc(
    'pob:rollbackRuntime',
    async (_ev, version: string) => {
      assertPobEnabled(ctx);
      if (typeof version !== 'string' || !version.trim()) {
        throw new Error('Invalid runtime version.');
      }
      return pob.rollbackRuntime(version.trim());
    },
    (version) => ({ version }),
  );

  // ======================== BUILD CRUD & SNAPSHOTS ========================

  handleIpc('pob:listBuilds', async () => pob.listBuilds());

  handleIpc(
    'pob:getBuild',
    async (_ev, id: string) => {
      if (typeof id !== 'string' || !id.trim()) return null;
      return pob.getBuild(id.trim());
    },
    (id) => ({ id }),
  );

  handleIpc('pob:getActiveBuild', async () => pob.getActiveBuild());

  handleIpc(
    'pob:createBuild',
    async (_ev, params: PobCreateBuildRequest = {}) => {
      assertPobEnabled(ctx);
      if (!params || typeof params !== 'object') {
        throw new Error('Invalid build creation payload.');
      }
      return pob.createBuild(params);
    },
    (params) => ({ className: params?.className, level: params?.level }),
  );

  handleIpc(
    'pob:saveBuild',
    async (
      _ev,
      doc: PobBuildDocument,
      options?: { setActive?: boolean; recalculate?: boolean },
    ) => {
      assertPobEnabled(ctx);
      if (!doc || typeof doc !== 'object') {
        throw new Error('Invalid build document.');
      }
      return pob.saveBuild(doc, options);
    },
    (doc) => ({ id: doc?.id, level: doc?.level }),
  );

  handleIpc(
    'pob:cloneBuild',
    async (_ev, id: string, newName?: string) => {
      assertPobEnabled(ctx);
      if (typeof id !== 'string' || !id.trim()) {
        throw new Error('Invalid build ID.');
      }
      return pob.cloneBuild(id.trim(), typeof newName === 'string' ? newName : undefined);
    },
    (id) => ({ id }),
  );

  handleIpc(
    'pob:deleteBuild',
    async (_ev, id: string) => {
      assertPobEnabled(ctx);
      if (typeof id !== 'string' || !id.trim()) {
        throw new Error('Invalid build ID.');
      }
      return pob.deleteBuild(id.trim());
    },
    (id) => ({ id }),
  );

  handleIpc(
    'pob:setActiveBuild',
    async (_ev, id: string) => {
      assertPobEnabled(ctx);
      if (typeof id !== 'string' || !id.trim()) {
        throw new Error('Invalid build ID.');
      }
      return pob.setActiveBuild(id.trim());
    },
    (id) => ({ id }),
  );

  // ======================== IMPORT & EXPORT ========================

  handleIpc(
    'pob:importBuild',
    async (_ev, params: PobImportBuildRequest) => {
      assertPobEnabled(ctx);
      if (!params || typeof params !== 'object' || typeof params.input !== 'string') {
        throw new Error('Invalid import payload.');
      }
      const mode = params.mode === 'xml' || params.mode === 'pobbin' ? params.mode : 'code';
      return pob.importBuild({
        mode,
        input: params.input,
        name: typeof params.name === 'string' ? params.name : undefined,
        activate: params.activate,
      });
    },
    (params) => ({ mode: params?.mode, inputLen: params?.input?.length ?? 0 }),
  );

  handleIpc('pob:importBuildFile', async () => {
    assertPobEnabled(ctx);
    const win = ctx.getMainWindow();
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: 'Import Path of Building (PoE 2) XML File',
          properties: ['openFile'],
          filters: [
            { name: 'Path of Building XML', extensions: ['xml'] },
            { name: 'All Files', extensions: ['*'] },
          ],
        })
      : await dialog.showOpenDialog({
          title: 'Import Path of Building (PoE 2) XML File',
          properties: ['openFile'],
          filters: [
            { name: 'Path of Building XML', extensions: ['xml'] },
            { name: 'All Files', extensions: ['*'] },
          ],
        });

    if (result.canceled || result.filePaths.length === 0) return null;
    const filePath = result.filePaths[0];
    const { size } = await fs.promises.stat(filePath);
    if (size > POB_XML_MAX_BYTES) {
      throw new Error(`Build file is too large (limit ${Math.round(POB_XML_MAX_BYTES / 1048576)} MB).`);
    }
    const xmlText = await fs.promises.readFile(filePath, 'utf8');
    const baseName = filePath.split(/[\\/]/).pop()?.replace(/\.xml$/i, '') || undefined;
    return pob.importBuild({ mode: 'xml', input: xmlText, name: baseName, activate: true });
  });

  handleIpc(
    'pob:exportBuild',
    async (_ev, params: PobExportBuildRequest) => {
      assertPobEnabled(ctx);
      if (!params || typeof params !== 'object' || typeof params.buildId !== 'string') {
        throw new Error('Invalid export payload.');
      }
      const format =
        params.format === 'xml' || params.format === 'pobbin' ? params.format : 'code';
      return pob.exportBuild({ buildId: params.buildId.trim(), format });
    },
    (params) => ({ buildId: params?.buildId, format: params?.format }),
  );

  handleIpc(
    'pob:exportBuildFile',
    async (_ev, buildId: string) => {
      assertPobEnabled(ctx);
      if (typeof buildId !== 'string' || !buildId.trim()) {
        return { ok: false, error: 'Invalid build ID.' };
      }
      const rec = pob.getBuild(buildId.trim());
      if (!rec) {
        return { ok: false, error: 'Build not found.' };
      }
      const safeFileName = `${rec.doc.name.replace(/[^A-Za-z0-9._ -]/g, '_').trim() || 'pob-build'}.xml`;
      const win = ctx.getMainWindow();
      const saveRes = win
        ? await dialog.showSaveDialog(win, {
            title: 'Save Path of Building (PoE 2) XML',
            defaultPath: safeFileName,
            filters: [{ name: 'Path of Building XML', extensions: ['xml'] }],
          })
        : await dialog.showSaveDialog({
            title: 'Save Path of Building (PoE 2) XML',
            defaultPath: safeFileName,
            filters: [{ name: 'Path of Building XML', extensions: ['xml'] }],
          });
      if (saveRes.canceled || !saveRes.filePath) {
        return { ok: false, cancelled: true };
      }
      const exported = await pob.exportBuild({ buildId: rec.doc.id, format: 'xml' });
      await fs.promises.writeFile(saveRes.filePath, exported.payload, 'utf8');
      return { ok: true, filePath: saveRes.filePath };
    },
    (buildId) => ({ buildId }),
  );

  // ======================== SNAPSHOTS ========================

  handleIpc(
    'pob:saveSnapshot',
    async (_ev, buildId: string, label?: string) => {
      assertPobEnabled(ctx);
      if (typeof buildId !== 'string' || !buildId.trim()) {
        throw new Error('Invalid build ID.');
      }
      return pob.saveSnapshot(buildId.trim(), typeof label === 'string' ? label : undefined);
    },
    (buildId) => ({ buildId }),
  );

  handleIpc(
    'pob:listSnapshots',
    async (_ev, buildId: string) => {
      if (typeof buildId !== 'string' || !buildId.trim()) return [];
      return pob.listSnapshots(buildId.trim());
    },
    (buildId) => ({ buildId }),
  );

  handleIpc(
    'pob:restoreSnapshot',
    async (_ev, buildId: string, snapshotId: string) => {
      assertPobEnabled(ctx);
      if (typeof buildId !== 'string' || typeof snapshotId !== 'string') {
        throw new Error('Invalid snapshot restore payload.');
      }
      return pob.restoreSnapshot(buildId.trim(), snapshotId.trim());
    },
    (buildId, snapshotId) => ({ buildId, snapshotId }),
  );

  handleIpc(
    'pob:deleteSnapshot',
    async (_ev, snapshotId: string) => {
      assertPobEnabled(ctx);
      if (typeof snapshotId !== 'string' || !snapshotId.trim()) return;
      pob.deleteSnapshot(snapshotId.trim());
    },
    (snapshotId) => ({ snapshotId }),
  );

  // ======================== CALCULATIONS, GEAR & TREE ========================

  handleIpc(
    'pob:calculateBuild',
    async (_ev, buildId?: string) => {
      assertPobEnabled(ctx);
      return pob.calculateBuild(typeof buildId === 'string' && buildId.trim() ? buildId.trim() : undefined);
    },
    (buildId) => ({ buildId: buildId ?? 'active' }),
  );

  handleIpc(
    'pob:equipItem',
    async (_ev, params: PobEquipItemRequest) => {
      assertPobEnabled(ctx);
      if (
        !params ||
        typeof params !== 'object' ||
        typeof params.slot !== 'string' ||
        typeof params.rawOrPobItemText !== 'string'
      ) {
        throw new Error('Invalid equip item payload.');
      }
      return pob.equipItem(params);
    },
    (params) => ({ buildId: params?.buildId ?? 'active', slot: params?.slot }),
  );

  handleIpc(
    'pob:equipClipboardItem',
    async (_ev, params?: { buildId?: string; slot?: string }) => {
      assertPobEnabled(ctx);
      const rawText = clipboard.readText().trim();
      if (!rawText) {
        throw new Error('Clipboard is empty. Copy an item in Path of Exile 2 (Ctrl+C) first.');
      }
      const prepared = prepareClipboardItemForPob(rawText);
      if (!prepared) {
        throw new Error('Clipboard text is not a recognized equippable Path of Exile 2 item.');
      }
      const slot =
        params?.slot && typeof params.slot === 'string' && params.slot.trim()
          ? params.slot.trim()
          : prepared.candidateSlots[0];
      return pob.equipItem({
        buildId: params?.buildId,
        slot,
        rawOrPobItemText: prepared.pobItemText,
        name: prepared.parsed.name,
        baseType: prepared.parsed.baseType,
        rarity: prepared.parsed.rarity,
        itemClass: prepared.parsed.itemClass,
      });
    },
    (params) => ({ buildId: params?.buildId ?? 'active', slot: params?.slot ?? 'auto' }),
  );

  handleIpc(
    'pob:updatePassives',
    async (_ev, params: PobUpdatePassivesRequest) => {
      assertPobEnabled(ctx);
      if (!params || typeof params !== 'object') {
        throw new Error('Invalid passive tree update payload.');
      }
      const arrayFields = ['allocatedNodes', 'plannedNodes', 'weaponSet1Nodes', 'weaponSet2Nodes'] as const;
      for (const field of arrayFields) {
        if (params[field] !== undefined && !Array.isArray(params[field])) {
          throw new Error(`Invalid passive tree update payload: ${field} must be an array.`);
        }
      }
      if (params.edit !== undefined && (typeof params.edit !== 'object' || params.edit === null)) {
        throw new Error('Invalid passive tree update payload: edit must be an object.');
      }
      if (params.level !== undefined && (!Number.isInteger(params.level) || params.level < 1 || params.level > 100)) {
        throw new Error('Invalid passive tree update payload: level must be an integer from 1 to 100.');
      }
      return pob.updatePassives(params);
    },
    (params) => ({
      buildId: params?.buildId ?? 'active',
      allocatedCount: params?.allocatedNodes?.length,
      plannedCount: params?.plannedNodes?.length,
      edit: params?.edit
        ? {
            allocate: params.edit.allocate?.length ?? 0,
            refund: params.edit.refund?.length ?? 0,
            plan: params.edit.plan?.length ?? 0,
            unplan: params.edit.unplan?.length ?? 0,
          }
        : undefined,
    }),
  );

  handleIpc(
    'pob:evaluateItemDelta',
    async (_ev, params: { buildId?: string; rawItemText: string; slot?: string }) => {
      assertPobEnabled(ctx);
      if (!params || typeof params !== 'object' || typeof params.rawItemText !== 'string') {
        return null;
      }
      return pob.evaluateItemDelta({
        buildId: typeof params.buildId === 'string' ? params.buildId : undefined,
        rawItemText: params.rawItemText,
        slot: typeof params.slot === 'string' ? params.slot : undefined,
        // Renderer-initiated comparisons (e.g. the price-check strip) are latest-wins.
        supersedeKey: 'item-delta:ipc',
      });
    },
    (params) => ({ buildId: params?.buildId ?? 'active', slot: params?.slot ?? 'auto' }),
  );

  handleIpc(
    'pob:evaluateNodeDelta',
    async (
      _ev,
      params: {
        buildId?: string;
        nodeId: number;
        nodeName: string;
        action: 'allocate' | 'refund';
        pathNodeIds: number[];
      },
    ) => {
      assertPobEnabled(ctx);
      if (
        !params ||
        typeof params !== 'object' ||
        !Number.isInteger(params.nodeId) ||
        !Array.isArray(params.pathNodeIds) ||
        (params.action !== 'allocate' && params.action !== 'refund')
      ) {
        throw new Error('Invalid passive node delta request.');
      }
      return pob.evaluateNodeDelta({
        buildId: typeof params.buildId === 'string' ? params.buildId : undefined,
        nodeId: params.nodeId,
        nodeName: typeof params.nodeName === 'string' ? params.nodeName.slice(0, 200) : '',
        action: params.action,
        pathNodeIds: params.pathNodeIds,
      });
    },
    (params) => ({ nodeId: params?.nodeId, action: params?.action, count: params?.pathNodeIds?.length ?? 0 }),
  );

  handleIpc(
    'pob:getArtReport',
    async (_ev, treeVersion?: string) =>
      pob.getArtReport(typeof treeVersion === 'string' && /^\d+_\d+$/.test(treeVersion) ? treeVersion : undefined),
    (treeVersion) => ({ treeVersion: treeVersion ?? 'latest' }),
  );

  handleIpc(
    'pob:getTreeGraph',
    async (_ev, treeVersion?: string) => {
      assertPobEnabled(ctx);
      return pob.getTreeGraph(typeof treeVersion === 'string' && treeVersion.trim() ? treeVersion.trim() : undefined);
    },
    (treeVersion) => ({ treeVersion: treeVersion ?? 'latest' }),
  );
}
