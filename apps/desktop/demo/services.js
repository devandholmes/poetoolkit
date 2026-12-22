import * as core from '@poetoolkit/core';
import navigator from '../../../examples/routes/navigator.json';
import fast from '../../../examples/routes/fast.json';
import essentials from '../../../examples/routes/essentials.json';

const samples = { navigator, fast, essentials };

export function inventory(data, save, choose) {
  let pending;
  let generation = 0;
  return async input => {
    const cmd = core.AddonCommandSchema.parse(input);
    const { entries, revision } = data;
    const view = { entries, revision, quarantined: 0 };
    if ('revision' in cmd && cmd.revision !== revision) throw Error('STALE_REVISION');
    if (cmd.action === 'list') return view;
    const staged = pending;
    pending = undefined;
    const request = ++generation;
    if (cmd.action === 'cancel') return view;
    if (cmd.action === 'preview' || cmd.action === 'sample') {
      const bundled = cmd.action === 'sample';
      const bytes = bundled ? new TextEncoder().encode(JSON.stringify(samples[cmd.sample])) : await choose();
      if (!bytes) return view;
      const route = core.decodeRoute(bytes);
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
      if (request !== generation || data.revision !== revision) throw Error('STALE_REVISION');
      const old = entries.find(e => e.route.id === route.id);
      if (old?.digest === digest) throw Error('ALREADY_INSTALLED');
      if (old && core.compareVersions(route.version, old.route.version) <= 0) throw Error('VERSION_CONFLICT');
      if (!old && entries.length >= 20) throw Error('STORAGE_LIMIT');
      const token = crypto.randomUUID();
      pending = { token, route, digest, expires: Date.now() + 300000 };
      return { ...view, preview: { token, route, bundled } };
    }
    if (cmd.action === 'commit' && (!staged || staged.token !== cmd.token || staged.expires <= Date.now()))
      throw Error('INVALID_PREVIEW');
    const next = core.changeRoutes(entries, cmd, staged);
    save({ entries: next, revision: revision + 1 });
    return { entries: next, revision: revision + 1, quarantined: 0 };
  };
}

export function summary(doc) {
  if (!doc) return null;
  const life = 50 + doc.level * 12;
  const totalDps = doc.level * (10 + doc.skillGroups.length * 5);
  return { unmetRequirements: [], skillBreakdown: [], warnings: [], runtimeVersion: "demo", life, ehp: life, totalDps, combinedDps: totalDps, activeSkillName: 'Demo estimate', speed: 1 };
}

// Use browser zlib streams and cap decompressed data before XML parsing.
async function transform(bytes, stream) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 2000000) {
      await reader.cancel();
      throw Error('Build exceeds demo size limit');
    }
    parts.push(value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

export async function importBuild({ input, name, mode }) {
  if (input.length > 2000000) throw Error('Build exceeds demo size limit');
  if (mode !== 'xml' && mode !== 'code') throw Error('Offline demo accepts XML and share codes');
  const xml = mode === 'xml' ? input : new TextDecoder().decode(
    await transform(core.decodeBase64Url(input), new DecompressionStream('deflate')));
  return core.parsePobXml(xml, { id: crypto.randomUUID(), name });
}

export async function exportBuild(doc, format) {
  if (format === 'ingame-json') return core.exportPobBuildToInGameJson(doc).json;
  if (format === 'pobbin') throw Error('Online publishing requires Electron');
  const xml = core.serializePobXml(doc);
  if (format === 'xml') return xml;
  return core.encodeBase64Url(await transform(new TextEncoder().encode(xml), new CompressionStream('deflate')));
}

export function prices({ item }) {
  const listings = [3, 5, 8].map(priceAmount => ({
    id: String(priceAmount), itemName: item.name, baseType: item.baseType,
    priceAmount, priceCurrency: 'exalted', itemLevel: item.itemLevel,
    prefixes: [], suffixes: [], implicits: [], otherMods: [], properties: [],
    characterName: 'Demo seller ' + priceAmount, indexedIso: new Date().toISOString(),
  }));
  return { listings, total: listings.length };
}
