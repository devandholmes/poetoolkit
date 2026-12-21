import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AddonView } from '@poetoolkit/core';
import route from '../../../../../examples/routes/essentials.json';
import { createTestContext, type TestContext } from '../testing/fake-context.js';
import { ipcHandlers, dialog, resetElectronMock } from '../testing/electron-mock.js';
import { registerAddonHandlers } from './addons.js';

vi.mock('electron', () => import('../testing/electron-mock.js'));
let t: TestContext;
let file: string;
const id = route.id;
const key = 'plugin:community-addons:inventory:v1';
const request = (command: unknown, sender = t.window.webContents) =>
  ipcHandlers.get('addons:request')!({ sender, senderFrame: Reflect.get(sender, 'mainFrame') }, command) as Promise<AddonView>;
const list = () => request({ action: 'list' });
const stage = async (data: unknown = route) => {
  writeFileSync(file, JSON.stringify(data));
  dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] });
  const view = await request({ action: 'preview' });
  return { action: 'commit', revision: view.revision, token: view.preview!.token };
};
const change = async (action: string, fields = {}) =>
  request({ action, revision: (await list()).revision, id, ...fields });

beforeEach(async () => {
  resetElectronMock();
  t = await createTestContext();
  file = join(t.tmpDir, 'route.json');
  Object.assign(t.window.webContents, { mainFrame: {
    url: process.env.ELECTRON_RENDERER_URL || pathToFileURL(join(__dirname, '../renderer/index.html')).href,
  } });
  registerAddonHandlers(t.ctx);
  await t.ctx.registry.setEnabled('community-addons', true);
});
afterEach(() => { vi.restoreAllMocks(); t.cleanup(); });

it('accepts only manual controls and clears the session on disable', async () => {
  const { subscribeBridgeEvents } = await import('../bridge-events.js');
  subscribeBridgeEvents(t.ctx);
  const sender = t.window.webContents;
  const session = (action: unknown) => ipcHandlers.get('addons:session')!({
    sender, senderFrame: Reflect.get(sender, 'mainFrame'),
  }, action);
  await expect(session('zone.entered')).rejects.toThrow('INVALID_COMMAND');
  await session('session.started');
  t.emitGameLog({ type: 'zone-entered', zoneName: 'Clearfell', timestamp: 't' });
  await session('player.died');
  expect(await session('read')).toMatchObject({ deaths: 1, history: [{ zone: 'Clearfell' }] });
  await t.ctx.registry.setEnabled('community-addons', false);
  await expect(session('read')).rejects.toThrow('ACCESS_DENIED');
  await t.ctx.registry.setEnabled('community-addons', true);
  expect(await session('read')).toBeNull();
});

it('limits bundled choices and requires the same preview and consent as local files', async () => {
  await expect(request({ action: 'sample', sample: '../unknown' })).rejects.toThrow('INVALID_COMMAND');
  for (const sample of ['navigator', 'essentials', 'fast']) {
    const { preview, revision } = await request({ action: 'sample', sample });
    expect(preview?.bundled).toBe(true);
    const result = await request({ action: 'commit', token: preview!.token, revision });
    expect(result.entries.find(row => row.route.id === preview!.route.id)).toMatchObject({ enabled: false, grant: null });
    await expect(request({ action: 'sample', sample })).rejects.toThrow('ALREADY_INSTALLED');
  }
  expect(dialog.showOpenDialog).not.toHaveBeenCalled();
});

it('binds the preview to the window, revision and original contents', async () => {
  await expect(request({ action: 'list' }, { ...t.window.webContents })).rejects.toThrow('ACCESS_DENIED');
  await expect(request({ action: 'preview', path: 'unexpected' })).rejects.toThrow('INVALID_COMMAND');
  await expect(stage({ ...route, script: 'bad' })).rejects.toThrow('INVALID_PACKAGE');
  const commit = await stage();
  writeFileSync(file, '{}');
  const view = await request(commit);
  expect(view.entries[0]).toMatchObject({ enabled: false, grant: null, route });
  await expect(request(commit)).rejects.toThrow('STALE_REVISION');
  await expect(stage()).rejects.toThrow('ALREADY_INSTALLED');
  await expect(stage({ ...route, name: 'replacement' })).rejects.toThrow('VERSION_CONFLICT');
});

it('restores an attached overlay and resumes the same pending file after settings remounts', async () => {
  Object.assign(t.overlayStatus, { gameAttached: true, mode: 'interactive' });
  writeFileSync(file, JSON.stringify(route));
  dialog.showOpenDialog.mockImplementationOnce(async () => {
    t.overlayStatus.mode = 'hidden';
    return { canceled: false, filePaths: [file] };
  });
  const original = await request({ action: 'preview' });
  const reopened = await list();
  expect(reopened.preview).toEqual(original.preview);
  expect(t.overlayStatus.mode).toBe('interactive');
  expect(reopened.entries).toHaveLength(0);
  await request({ action: 'commit', token: reopened.preview!.token, revision: reopened.revision });
  expect((await list()).preview).toBeUndefined();
  expect((await list()).entries[0].enabled).toBe(false);
});

it('does not revive expired or cancelled previews on remount', async () => {
  await stage();
  await request({ action: 'cancel' });
  expect((await list()).preview).toBeUndefined();
  await stage();
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 310000);
  expect((await list()).preview).toBeUndefined();
});

it('expires or cancels pending imports and rejects disabled access', async () => {
  const commit = await stage();
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 310000);
  await expect(request(commit)).rejects.toThrow('INVALID_PREVIEW');
  const second = await stage();
  await t.ctx.registry.setEnabled('community-addons', false);
  await expect(list()).rejects.toThrow('ACCESS_DENIED');
  await t.ctx.registry.setEnabled('community-addons', true);
  await expect(request(second)).rejects.toThrow('INVALID_PREVIEW');
});

it('retains stable progress across restart and rolls back without restoring consent', async () => {
  await request(await stage());
  expect((await change('grant')).entries[0].enabled).toBe(true);
  const fields = { card: 'clearfell', item: 'beira', value: true };
  await change('done', fields);
  await change('hidden', fields);
  await change('move', { card: 'clearfell', x: 0, y: 1 });
  await expect(change('done', { ...fields, item: 'missing' })).rejects.toThrow('UNKNOWN_ITEM');
  const upgraded = await request(await stage({ ...route, version: '1.1.0' }));
  expect(upgraded.entries[0].grant).toBeNull();
  resetElectronMock();
  registerAddonHandlers(t.ctx);
  expect((await list()).entries[0].progress.done).toEqual(['clearfell:beira']);
  await change('reset');
  await change('layout');
  expect((await change('rollback')).entries[0]).toMatchObject({
    route, enabled: false, grant: null, progress: { hidden: ['clearfell:beira'], positions: { clearfell: [0, 1] } },
  });
  await change('remove');
  expect(t.ctx.localDb.getJson(key)).toMatchObject({ entries: [] });
});

it('isolates bad records and fails closed on write errors', async () => {
  t.ctx.localDb.setJson(key, { version: 1, revision: 0, entries: [{}] });
  expect((await list()).quarantined).toBe(1);
  await request(await stage());
  await change('grant');
  vi.spyOn(t.ctx.localDb, 'setJson').mockImplementation(() => { throw Error('disk'); });
  await expect(change('remove')).rejects.toThrow('WRITE_FAILED');
  expect((await list()).entries[0].enabled).toBe(true);
  await expect(change('revoke')).rejects.toThrow('SESSION_ONLY');
  expect((await list()).entries[0].enabled).toBe(false);
});
it('shows granted matching objectives only and never auto-completes them', async () => {
  const sender = t.window.webContents;
  const cards = () => ipcHandlers.get('addons:cards')!({ sender, senderFrame: Reflect.get(sender, 'mainFrame') });
  await request(await stage());
  t.ctx.state.currentZone = 'Clearfell';
  expect(await cards()).toEqual([]);
  await change('grant');
  expect(await cards()).toMatchObject([{ items: [{ done: false }, { done: false }] }]);
  await change('hidden', { card: 'clearfell', item: 'beira', value: true });
  expect(await cards()).toMatchObject([{ items: [{ text: 'Collect the reward' }] }]);
  t.ctx.state.currentZone = 'Elsewhere';
  expect(await cards()).toEqual([]);
  await change('disable');
  t.ctx.state.currentZone = 'Clearfell';
  expect(await cards()).toEqual([]);
});

it('caps the HUD, prioritises a fourth route and isolates identical objective IDs', async () => {
  const sender = t.window.webContents;
  const cards = () => ipcHandlers.get('addons:cards')!({ sender, senderFrame: Reflect.get(sender, 'mainFrame') });
  t.ctx.state.currentZone = 'Clearfell';
  for (const suffix of ['aa', 'bb', 'cc', 'dd']) {
    await request(await stage({ ...route, id: suffix }));
    await change('grant', { id: suffix });
  }
  await change('done', { id: 'aa', card: 'clearfell', item: 'beira', value: true });
  expect(await cards()).toHaveLength(3);
  await change('first', { id: 'dd' });
  expect(await cards()).toMatchObject([
    { key: 'dd:clearfell', items: [{ done: false }, { done: false }] },
    { key: 'aa:clearfell', items: [{ done: true }, { done: false }] },
    { key: 'bb:clearfell' },
  ]);
});

it('rejects changed origins, child frames and stale previews', async () => {
  const sender = t.window.webContents;
  const frame = Reflect.get(sender, 'mainFrame');
  const call = ipcHandlers.get('addons:request')!;
  await expect(call({ sender, senderFrame: { ...frame } }, { action: 'list' })).rejects.toThrow('ACCESS_DENIED');
  const trusted = frame.url;
  frame.url = 'https://example.org/';
  await expect(list()).rejects.toThrow('ACCESS_DENIED');
  frame.url = trusted;
  const commit = await stage();
  await request({ action: 'cancel' });
  await expect(request(commit)).rejects.toThrow('INVALID_PREVIEW');
  dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true });
  expect((await request({ action: 'preview' })).preview).toBeUndefined();
});

it('leaves unknown storage formats untouched', async () => {
  t.ctx.localDb.setJson(key, { version: 2 });
  await expect(list()).rejects.toThrow('INVALID_STORAGE');
  expect(t.ctx.localDb.getJson(key)).toEqual({ version: 2 });
});
