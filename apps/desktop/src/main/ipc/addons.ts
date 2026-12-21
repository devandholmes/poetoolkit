import { createHash, randomUUID } from 'node:crypto';
import { open, lstat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { dialog, type IpcMainInvokeEvent } from 'electron';
import {
  applySession, sessionActions, type SessionAction, AddonCommandSchema, COMMUNITY_PLUGIN, InstallationSchema, ROUTE_LIMIT,
  compareVersions, decodeRoute, reconcile, matchingCards, type AddonView, type Installation,
} from '@poetoolkit/core';
import type { MainContext } from '../context.js';
import { createHandleIpc } from './handle-ipc.js';

import navigatorRoute from '../../../../../examples/routes/navigator.json';
import essentials from '../../../../../examples/routes/essentials.json';
import fast from '../../../../../examples/routes/fast.json';

const samples = { navigator: navigatorRoute, essentials, fast };

function candidateFromBytes(content: Buffer) {
  return { route: decodeRoute(content), digest: createHash('sha256').update(content).digest('hex') };
}

const key = 'plugin:community-addons:inventory:v1';
const limit = 4 * 1024 * 1024;

async function readCandidate(file: string) {
  if (!path.isAbsolute(file) || file.startsWith('\\\\') || !(await lstat(file)).isFile()) {
    throw Error('INVALID_PACKAGE');
  }
  const handle = await open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > ROUTE_LIMIT) throw Error('INVALID_PACKAGE');
    const bytes = Buffer.alloc(stat.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const { bytesRead } = await handle.read(bytes, count, bytes.length - count, count);
      if (!bytesRead) break;
      count += bytesRead;
    }
    if (count !== stat.size) throw Error('INVALID_PACKAGE');
    const content = bytes.subarray(0, count);
    return candidateFromBytes(content);
  } finally {
    await handle.close();
  }
}

function restore(ctx: MainContext) {
  const data = ctx.localDb.getJson<{ version: number; revision: number; entries: unknown[] }>(key, true)
    ?? { version: 1, revision: 0, entries: [] };
  if (data.version !== 1 || !Number.isSafeInteger(data.revision) || data.revision < 0 ||
    !Array.isArray(data.entries) || data.entries.length > 20 ||
    Buffer.byteLength(JSON.stringify(data)) > limit) throw Error('INVALID_STORAGE');
  const entries: Installation[] = [];
  const quarantine: unknown[] = [];
  for (const item of data.entries) {
    const parsed = InstallationSchema.safeParse(item);
    if (parsed.success && entries.some(e => e.route.id === parsed.data.route.id)) throw Error('INVALID_STORAGE');
    if (!parsed.success) quarantine.push(item);
    else entries.push(parsed.data);
  }
  return { revision: data.revision, entries, quarantine };
}

function trusted(ctx: MainContext, event: IpcMainInvokeEvent) {
  const win = ctx.getMainWindow();
  if (!win || win.isDestroyed() || event.sender !== win.webContents ||
    !event.senderFrame || event.senderFrame !== win.webContents.mainFrame) return false;
  const url = new URL(event.senderFrame.url);
  const dev = process.env.ELECTRON_RENDERER_URL;
  return dev ? url.origin === new URL(dev).origin :
    url.href === pathToFileURL(path.join(__dirname, '../renderer/index.html')).href;
}

/** Bind local route operations to the trusted window. All writes finish synchronously. */
export function registerAddonHandlers(ctx: MainContext): void {
  let state: ReturnType<typeof restore> | undefined;
  let pending: (Awaited<ReturnType<typeof readCandidate>> & {
    owner: Electron.WebFrameMain; bundled: boolean; token: string; expires: number; revision: number;
  }) | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  const active = () => ctx.registry.isEnabled(COMMUNITY_PLUGIN.manifest.id);
  const cancel = () => { generation++; clearTimeout(expiry); pending = undefined; };
  ctx.registry.onChange(() => {
    if (!active()) {
      cancel();
      ctx.state.addonSession = null;
    }
  });

  createHandleIpc(ctx)('addons:session', async (event, action: SessionAction) => {
    if (!active() || !trusted(ctx, event)) throw Error('ACCESS_DENIED');
    if (!sessionActions.includes(action)) throw Error('INVALID_COMMAND');
    if (action !== 'read') {
      ctx.state.addonSession = applySession(ctx.state.addonSession ?? null,
        action === 'session.started' ? { type: action, zone: ctx.state.currentZone } : { type: action }, Date.now());
    }
    return ctx.state.addonSession ?? null;
  });

  function inventory() {
    try {
      return state ??= restore(ctx);
    } catch {
      throw Error('INVALID_STORAGE');
    }
  }

  createHandleIpc(ctx)('addons:cards', async event => {
    if (!active() || !trusted(ctx, event)) throw Error('ACCESS_DENIED');
    const cards = [];
    for (const { route, enabled, grant, digest, progress } of inventory().entries) {
      if (!enabled || grant !== digest) continue;
      const hidden = new Set(progress.hidden);
      const done = new Set(progress.done);
      for (const card of matchingCards(route, ctx.state.currentZone)) {
        const items = card.items.filter(item => !hidden.has(card.id + ':' + item.id))
          .map(item => ({ text: item.text, done: done.has(card.id + ':' + item.id) }));
        if (!items.length) continue;
        cards.push({
          key: route.id + ':' + card.id,
          name: route.name,
          title: card.title,
          position: progress.positions[card.id],
          items,
        });
        if (cards.length === 3) return cards;
      }
    }
    return cards;
  });

  createHandleIpc(ctx)('addons:request', async (event, input: unknown): Promise<AddonView> => {
    if (!active() || !trusted(ctx, event)) throw Error('ACCESS_DENIED');
    const parsed = AddonCommandSchema.safeParse(input);
    if (!parsed.success) throw Error('INVALID_COMMAND');
    const cmd = parsed.data;
    const { entries, revision, quarantine } = inventory();
    const view = { entries, revision, quarantined: quarantine.length };
    if ('revision' in cmd && cmd.revision !== revision) throw Error('STALE_REVISION');
    if (cmd.action === 'list') {
      // The native picker can blur the game overlay and unmount the settings panel.
      if (pending && (pending.expires <= Date.now() || pending.revision !== revision)) cancel();
      if (!pending || pending.owner !== event.senderFrame) return view;
      const { token, route, bundled } = pending;
      return { ...view, preview: { token, route, bundled } };
    }
    if (cmd.action === 'cancel') { cancel(); return view; }
    if (cmd.action === 'preview' || cmd.action === 'sample') {
      cancel();
      const request = generation;
      const owner = event.senderFrame!;
      const overlay = ctx.nativeBridge.overlay;
      const restorePanel = cmd.action === 'preview' && overlay.getStatus().gameAttached &&
        overlay.getStatus().mode === 'interactive';
      try {
        let candidate: ReturnType<typeof candidateFromBytes>;
        if (cmd.action === 'sample') {
          candidate = candidateFromBytes(Buffer.from(JSON.stringify(samples[cmd.sample], null, 2) + '\n'));
        } else {
          const selection = await dialog.showOpenDialog(ctx.getMainWindow()!, {
            properties: ['openFile'], filters: [{ name: 'Campaign route', extensions: ['json'] }],
          });
          if (selection.canceled) return { ...view, revision: inventory().revision, entries: inventory().entries };
          candidate = await readCandidate(selection.filePaths[0]).catch(() => { throw Error('INVALID_PACKAGE'); });
        }
        if (!active() || request !== generation || !trusted(ctx, event) || inventory().revision !== revision) {
          throw Error('STALE_REVISION');
        }
        const previous = entries.find(e => e.route.id === candidate.route.id);
        if (previous) {
          if (previous.digest === candidate.digest) throw Error('ALREADY_INSTALLED');
          if (compareVersions(candidate.route.version, previous.route.version) <= 0) throw Error('VERSION_CONFLICT');
        } else if (entries.length + quarantine.length >= 20) throw Error('STORAGE_LIMIT');
        pending = { ...candidate, owner, revision, bundled: cmd.action === 'sample', token: randomUUID(), expires: Date.now() + 300000 };
        expiry = setTimeout(cancel, 300000);
        expiry.unref();
        return { ...view, preview: { token: pending.token, route: pending.route, bundled: cmd.action === 'sample' } };
      } finally {
        // Wait until the preview is staged before a remounted panel can request it.
        if (restorePanel && generation === request && active() && trusted(ctx, event)) {
          const status = overlay.getStatus();
          if (status.gameAttached && status.mode === 'hidden') overlay.setMode('interactive');
        }
      }
    }

    const next = entries.slice();
    if (cmd.action === 'commit') {
      const staged = pending;
      cancel();
      if (!staged || staged.owner !== event.senderFrame || staged.token !== cmd.token ||
        staged.expires <= Date.now() || staged.revision !== revision) throw Error('INVALID_PREVIEW');
      const { route, digest } = staged;
      const index = entries.findIndex(e => e.route.id === route.id);
      const old = entries[index];
      next[index < 0 ? entries.length : index] = {
        route, digest, progress: reconcile(route, old?.progress), enabled: false, grant: null,
        previous: old && { route: old.route, digest: old.digest, progress: old.progress },
      };
    } else if ('id' in cmd) {
      const index = entries.findIndex(e => e.route.id === cmd.id);
      if (index < 0) throw Error('UNKNOWN_ROUTE');
      const row = next[index] = structuredClone(entries[index]);
      const progress = row.progress;
      if ('card' in cmd) {
        const card = row.route.cards.find(c => c.id === cmd.card);
        if (!card) throw Error('UNKNOWN_CARD');
        if (cmd.action === 'move') progress.positions[cmd.card] = [cmd.x, cmd.y];
        else {
          if (!card.items.some(i => i.id === cmd.item)) throw Error('UNKNOWN_ITEM');
          const values = new Set(progress[cmd.action]);
          const item = cmd.card + ':' + cmd.item;
          if (cmd.value) values.add(item);
          else values.delete(item);
          progress[cmd.action] = [...values];
        }
      } else switch (cmd.action) {
        case 'first': next.splice(index, 1); next.unshift(row); break;
        case 'remove': next.splice(index, 1); break;
        case 'grant': row.grant = row.digest; row.enabled = true; break;
        case 'disable': row.enabled = false; break;
        case 'revoke': row.enabled = false; row.grant = null; break;
        case 'reset': progress.done = []; break;
        case 'layout': progress.positions = {}; progress.hidden = []; break;
        case 'rollback':
          if (!row.previous) throw Error('NO_BACKUP');
          next[index] = { ...row.previous, grant: null, enabled: false };
          break;
      }
    }
    const stored = { version: 1, revision: revision + 1, entries: [...next, ...quarantine] };
    try {
      if (Buffer.byteLength(JSON.stringify(stored)) > limit) throw Error();
      ctx.localDb.setJson(key, stored);
    } catch {
      if (cmd.action === 'disable' || cmd.action === 'revoke') {
        state = { quarantine, revision: stored.revision, entries: next };
        throw Error('SESSION_ONLY');
      }
      throw Error('WRITE_FAILED');
    }
    state = { revision: stored.revision, entries: next, quarantine };
    return { entries: next, revision: stored.revision, quarantined: quarantine.length };
  });
}
