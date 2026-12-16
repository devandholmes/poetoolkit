import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '@poetoolkit/core';
import { LocalSqliteStore } from '@poetoolkit/native-os';
import type { IPobLuaEngine, PobSmokeProbeResult } from './pob-engine.js';
import { fetchPobbInShareCode, uploadToPobbIn } from './pob-pobbin.js';
import { isAllowedUpstreamGithubUrl, PobRuntimeUpdater } from './pob-updater.js';
import { extractPobRuntimeZip, isAllowedPobRuntimePath } from './zip-extract.js';

/** Builds a minimal valid uncompressed/deflated ZIP archive buffer for unit tests. */
function makeTestZip(entries: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.from(entry.content, 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);

    // CRC32
    let crc = 0xffffffff;
    for (let i = 0; i < rawBuf.length; i++) {
      crc ^= rawBuf[i];
      for (let bit = 0; bit < 8; bit++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
    crc = (crc ^ 0xffffffff) >>> 0;

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0, 6);
    localHdr.writeUInt16LE(8, 8); // deflate
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(compBuf.length, 18);
    localHdr.writeUInt32LE(rawBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    localParts.push(localHdr, nameBuf, compBuf);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE(20, 4);
    centralHdr.writeUInt16LE(20, 6);
    centralHdr.writeUInt16LE(0, 8);
    centralHdr.writeUInt16LE(8, 10);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(compBuf.length, 20);
    centralHdr.writeUInt32LE(rawBuf.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt32LE(offset, 42);
    centralParts.push(centralHdr, nameBuf);

    offset += localHdr.length + nameBuf.length + compBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function makeMinimalPobArchive(prefix: string, treeVer = '1_0'): Buffer {
  const entries = [
    { name: `${prefix}LICENSE.md`, content: 'MIT License' },
    { name: `${prefix}src/Launch.lua`, content: '-- launch' },
    { name: `${prefix}src/GameVersions.lua`, content: `latestTreeVersion = "${treeVer}"\n` },
    { name: `${prefix}src/Modules/Main.lua`, content: '-- main' },
    { name: `${prefix}src/Modules/Common.lua`, content: '-- common' },
    { name: `${prefix}src/Classes/PassiveTree.lua`, content: '-- tree' },
    { name: `${prefix}src/Data/Misc.lua`, content: '-- data' },
    { name: `${prefix}src/TreeData/${treeVer}/tree.lua`, content: 'return {}' },
    { name: `${prefix}src/TreeData/${treeVer}/tree.json`, content: '{"huge":true}' },
    { name: `${prefix}runtime/lua/xml.lua`, content: 'return {}' },
    { name: `${prefix}runtime/lua/base64.lua`, content: 'return {}' },
    { name: `${prefix}runtime/lua/sha1.lua`, content: 'return {}' },
  ];
  return makeTestZip(entries);
}

const tempDirs: string[] = [];
const dbs: LocalSqliteStore[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function createFakeEngine(smokeResult: PobSmokeProbeResult = { ok: true, reasons: [], treeVersion: '1_0', nodeCount: 5400 }): IPobLuaEngine {
  let state: 'stopped' | 'starting' | 'ready' | 'error' = 'stopped';
  return {
    getWorkerState: () => state,
    ensureStarted: vi.fn(async (_dir, ver) => {
      state = 'ready';
      return { version: ver, treeVersion: '1_0' };
    }),
    calculateBuild: vi.fn(),
    getTreeGraph: vi.fn(),
    evaluateItemDelta: vi.fn(),
    evaluateNodeDelta: vi.fn(),
    runIsolatedSmokeProbe: vi.fn(async () => smokeResult),
    dispose: vi.fn(() => {
      state = 'stopped';
    }),
  };
}

describe('zip-extract & URL guards', () => {
  it('enforces strict GitHub HTTPS host allowlist', () => {
    expect(isAllowedUpstreamGithubUrl('https://api.github.com/repos/PathOfBuildingCommunity/PathOfBuilding-PoE2/zipball/v0.26.0')).toBe(true);
    expect(isAllowedUpstreamGithubUrl('https://codeload.github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/legacy.zip/refs/tags/v0.26.0')).toBe(true);
    expect(isAllowedUpstreamGithubUrl('http://api.github.com/insecure')).toBe(false);
    expect(isAllowedUpstreamGithubUrl('https://evil.example.com/archive.zip')).toBe(false);
  });

  it('allows only runtime Lua/TreeData/LICENSE files and strips tree.json and traversal paths', () => {
    expect(isAllowedPobRuntimePath('src/Launch.lua')).toBe(true);
    expect(isAllowedPobRuntimePath('src/TreeData/1_0/tree.lua')).toBe(true);
    expect(isAllowedPobRuntimePath('src/TreeData/1_0/tree.json')).toBe(false);
    expect(isAllowedPobRuntimePath('src/Assets/big.dds')).toBe(false);
    expect(isAllowedPobRuntimePath('../escape.lua')).toBe(false);
    expect(isAllowedPobRuntimePath('C:/windows/system32/bad.lua')).toBe(false);
  });

  it('rejects zip-slip entries during extraction', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pob-zip-'));
    tempDirs.push(tmp);
    const malicious = makeTestZip([
      { name: 'repo-root/src/Launch.lua', content: 'ok' },
      { name: 'repo-root/../../evil.lua', content: 'pwn' },
    ]);
    expect(() => extractPobRuntimeZip(malicious, path.join(tmp, 'out'), { stripTopLevelDir: true })).toThrow(
      /unsafe|escape/i,
    );
  });
});

describe('PobRuntimeUpdater', () => {
  it('extracts bundled offline fallback, installs verified GitHub update, and supports rollback', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pob-upd-'));
    tempDirs.push(tmp);
    const db = new LocalSqliteStore(':memory:');
    dbs.push(db);

    const bundledZip = makeMinimalPobArchive('', '0_4');
    const bundledPath = path.join(tmp, 'pob-fallback.zip');
    const metaPath = path.join(tmp, 'pob-fallback-meta.json');
    fs.writeFileSync(bundledPath, bundledZip);
    fs.writeFileSync(
      metaPath,
      JSON.stringify({
        version: '0.25.0',
        tagName: 'v0.25.0',
        bundledZipSha256: crypto.createHash('sha256').update(bundledZip).digest('hex'),
      }),
    );

    const remoteZip = makeMinimalPobArchive('PathOfBuildingCommunity-PathOfBuilding-PoE2-abc123/', '1_0');
    const fetcher: FetchLike = vi.fn<FetchLike>(async (url) => {
      if (url.includes('/releases/latest')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => ({
            tag_name: 'v0.26.0',
            zipball_url: 'https://api.github.com/repos/PathOfBuildingCommunity/PathOfBuilding-PoE2/zipball/v0.26.0',
            html_url: 'https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/releases/tag/v0.26.0',
          }),
          text: async () => '',
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({}),
        text: async () => '',
        arrayBuffer: async () => new Uint8Array(remoteZip).buffer,
      };
    });

    const engine = createFakeEngine();
    const updater = new PobRuntimeUpdater(
      tmp,
      db,
      fetcher,
      engine,
      () => 'PathOfBuildingCommunity/PathOfBuilding-PoE2',
      vi.fn(),
      { zipPath: bundledPath, metaPath },
    );

    const fallback = updater.ensureActiveRuntimeInstalled();
    expect(fallback?.version).toBe('0.25.0');
    expect(fallback?.isBundled).toBe(true);
    expect(fs.existsSync(path.join(fallback!.installPath, 'src', 'TreeData', '0_4', 'tree.json'))).toBe(false);

    const checked = await updater.checkForUpdates();
    expect(checked.updateStatus).toBe('update-available');
    expect(checked.latestVersion).toBe('0.26.0');

    const installed = await updater.installLatestUpdate();
    expect(installed.updateStatus).toBe('ready');
    expect(installed.activeVersion).toBe('0.26.0');
    expect(installed.activeTreeVersion).toBe('1_0');
    expect(engine.runIsolatedSmokeProbe).toHaveBeenCalledTimes(1);

    const rolledBack = await updater.rollbackToVersion('0.25.0');
    expect(rolledBack.updateStatus).toBe('ready');
    expect(rolledBack.activeVersion).toBe('0.25.0');
  });

  it('refuses activation and preserves previous runtime when smoke verification fails', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pob-smoke-fail-'));
    tempDirs.push(tmp);
    const db = new LocalSqliteStore(':memory:');
    dbs.push(db);

    const bundledZip = makeMinimalPobArchive('', '0_4');
    const bundledPath = path.join(tmp, 'pob-fallback.zip');
    fs.writeFileSync(bundledPath, bundledZip);

    const badZip = makeMinimalPobArchive('repo-root/', '1_0');
    const fetcher: FetchLike = vi.fn<FetchLike>(async (url) => {
      if (url.includes('/releases/latest')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => ({
            tag_name: 'v0.99.0',
            zipball_url: 'https://api.github.com/repos/PathOfBuildingCommunity/PathOfBuilding-PoE2/zipball/v0.99.0',
          }),
          text: async () => '',
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({}),
        text: async () => '',
        arrayBuffer: async () => new Uint8Array(badZip).buffer,
      };
    });

    const engine = createFakeEngine({ ok: false, reasons: ['Lua syntax error in CalcOffence.lua'] });
    const updater = new PobRuntimeUpdater(
      tmp,
      db,
      fetcher,
      engine,
      () => 'PathOfBuildingCommunity/PathOfBuilding-PoE2',
      vi.fn(),
      { zipPath: bundledPath },
    );

    updater.ensureActiveRuntimeInstalled();
    const res = await updater.installLatestUpdate();
    expect(res.updateStatus).toBe('error');
    expect(res.error).toContain('Smoke verification failed');
    expect(res.activeVersion).toBe('bundled');
  });
});

describe('pob-pobbin client', () => {
  it('fetches raw share codes and uploads share codes to pobb.in', async () => {
    const fetcher: FetchLike = vi.fn(async (url, init) => {
      if (init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => ({}),
          text: async () => 'AbCdEf1234',
        };
      }
      expect(url).toBe('https://pobb.in/MyBuild123/raw');
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({}),
        text: async () => 'eNrtW1234567890ShareCode',
      };
    });

    const fetched = await fetchPobbInShareCode('https://pobb.in/MyBuild123', fetcher);
    expect(fetched.shareCode).toBe('eNrtW1234567890ShareCode');
    expect(fetched.canonicalUrl).toBe('https://pobb.in/MyBuild123');

    const uploaded = await uploadToPobbIn('eNrtW1234567890ShareCode', fetcher);
    expect(uploaded.url).toBe('https://pobb.in/AbCdEf1234');
  });
});
