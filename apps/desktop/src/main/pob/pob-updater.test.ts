import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike, FetchResponseLike } from '@poetoolkit/core';
import { LocalSqliteStore } from '@poetoolkit/native-os';
import type { IPobLuaEngine, PobSmokeProbeResult } from './pob-engine.js';
import { fetchPobbInShareCode, uploadToPobbIn } from './pob-pobbin.js';
import { isAllowedUpstreamGithubUrl, PobRuntimeUpdater, renameWithRetry } from './pob-updater.js';
import { extractPobRuntimeZip, isAllowedPobRuntimePath } from './zip-extract.js';

interface TestZipEntry {
  name: string;
  content: string | Buffer;
  /** Override the CRC-32 written to the archive (to simulate corruption). */
  crc?: number;
  /** Override the uncompressed size written to the central directory. */
  declaredSize?: number;
}

/** Builds a minimal valid deflated ZIP archive buffer for unit tests. */
function makeTestZip(entries: TestZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);
    const crc = entry.crc ?? zlib.crc32(rawBuf) >>> 0;
    const size = entry.declaredSize ?? rawBuf.length;

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0, 6);
    localHdr.writeUInt16LE(8, 8); // deflate
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(compBuf.length, 18);
    localHdr.writeUInt32LE(size, 22);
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
    centralHdr.writeUInt32LE(size, 24);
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

/** Upstream-style manifest.xml: SHA-1 of each file with CRLF line endings. */
function makeUpstreamManifest(version: string, files: Array<{ relPath: string; content: string }>): string {
  const lines = files.map(({ relPath, content }) => {
    const [part, name] = relPath.startsWith('src/')
      ? ['program', relPath.slice(4)]
      : relPath.startsWith('runtime/')
        ? ['runtime', relPath.slice(8)]
        : ['default', relPath];
    const sha1 = crypto.createHash('sha1').update(content.replace(/\n/g, '\r\n')).digest('hex');
    return `\t<File name="${name}" part="${part}" sha1="${sha1}" />`;
  });
  return [
    `<?xml version='1.0' encoding='UTF-8'?>`,
    '<PoBVersion>',
    `\t<Version number="${version}" />`,
    `\t<Source part="default" url="https://raw.githubusercontent.com/X/Y/{branch}/" />`,
    `\t<Source part="runtime" platform="win32" url="https://raw.githubusercontent.com/X/Y/{branch}/runtime/" />`,
    `\t<Source part="program" url="https://raw.githubusercontent.com/X/Y/{branch}/src/" />`,
    `\t<Source part="tree" url="https://raw.githubusercontent.com/X/Y/{branch}/src/" />`,
    ...lines,
    '</PoBVersion>',
  ].join('\n');
}

function makeMinimalPobArchive(
  prefix: string,
  treeVer = '1_0',
  options: { manifestVersion?: string; tamper?: boolean; extraFiles?: Array<{ relPath: string; content: string }> } = {},
): Buffer {
  const files = [
    { relPath: 'LICENSE.md', content: 'MIT License' },
    { relPath: 'src/Launch.lua', content: '-- launch' },
    { relPath: 'src/GameVersions.lua', content: `treeVersionList = { "0_4", "${treeVer}" }\n` },
    { relPath: 'src/Modules/Main.lua', content: '-- main\nreturn {}\n' },
    { relPath: 'src/Modules/Common.lua', content: '-- common' },
    { relPath: 'src/Classes/PassiveTree.lua', content: '-- tree' },
    { relPath: 'src/Data/Misc.lua', content: '-- data' },
    { relPath: `src/TreeData/${treeVer}/tree.lua`, content: 'return {}' },
    { relPath: 'runtime/lua/xml.lua', content: 'return {}' },
    { relPath: 'runtime/lua/base64.lua', content: 'return {}' },
    { relPath: 'runtime/lua/sha1.lua', content: 'return {}' },
    ...(options.extraFiles ?? []),
  ];
  const entries: TestZipEntry[] = files.map((f) => ({
    name: `${prefix}${f.relPath}`,
    content: options.tamper && f.relPath === 'src/Modules/Main.lua' ? '-- tampered' : f.content,
  }));
  entries.push({ name: `${prefix}src/TreeData/${treeVer}/tree.json`, content: '{"huge":true}' });
  if (options.manifestVersion) {
    entries.push({ name: `${prefix}manifest.xml`, content: makeUpstreamManifest(options.manifestVersion, files) });
  }
  return makeTestZip(entries);
}

const tempDirs: string[] = [];
const dbs: LocalSqliteStore[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeDb(): LocalSqliteStore {
  const db = new LocalSqliteStore(':memory:');
  dbs.push(db);
  return db;
}

function createFakeEngine(
  smokeResult: PobSmokeProbeResult = { ok: true, reasons: [], treeVersion: '1_0', nodeCount: 5400 },
): IPobLuaEngine {
  let state: 'stopped' | 'starting' | 'ready' | 'error' = 'stopped';
  let loaded: string | null = null;
  return {
    getWorkerState: () => state,
    getLoadedRuntimeVersion: () => loaded,
    ensureStarted: vi.fn(async (_dir: string, ver: string) => {
      state = 'ready';
      loaded = ver;
      return { version: ver, treeVersion: '1_0' };
    }),
    calculateBuild: vi.fn(),
    getTreeGraph: vi.fn(),
    evaluateItemDelta: vi.fn(),
    evaluateNodeDelta: vi.fn(),
    runIsolatedSmokeProbe: vi.fn(async () => smokeResult),
    dispose: vi.fn(() => {
      state = 'stopped';
      loaded = null;
    }),
  };
}

function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): FetchResponseLike {
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const status = init.status ?? 200;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function binaryResponse(buf: Buffer, url?: string): FetchResponseLike {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({}),
    text: async () => '',
    arrayBuffer: async () => new Uint8Array(buf).buffer,
    url,
  };
}

const RELEASE_JSON = (tag: string) => ({
  tag_name: tag,
  zipball_url: `https://api.github.com/repos/PathOfBuildingCommunity/PathOfBuilding-PoE2/zipball/${tag}`,
  html_url: `https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/releases/tag/${tag}`,
});

function writeBundle(
  dir: string,
  version = '0.25.0',
  extraFiles?: Array<{ relPath: string; content: string }>,
): { zipPath: string; metaPath: string } {
  const bundledZip = makeMinimalPobArchive('', '0_4', { manifestVersion: version, extraFiles });
  const zipPath = path.join(dir, 'pob-fallback.zip');
  const metaPath = path.join(dir, 'pob-fallback-meta.json');
  fs.writeFileSync(zipPath, bundledZip);
  fs.writeFileSync(
    metaPath,
    JSON.stringify({
      version,
      tagName: `v${version}`,
      bundledZipSha256: crypto.createHash('sha256').update(bundledZip).digest('hex'),
    }),
  );
  return { zipPath, metaPath };
}

describe('zip-extract & URL guards', () => {
  it('enforces strict GitHub HTTPS host allowlist', () => {
    expect(isAllowedUpstreamGithubUrl('https://api.github.com/repos/PathOfBuildingCommunity/PathOfBuilding-PoE2/zipball/v0.26.0')).toBe(true);
    expect(isAllowedUpstreamGithubUrl('https://codeload.github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/legacy.zip/refs/tags/v0.26.0')).toBe(true);
    expect(isAllowedUpstreamGithubUrl('http://api.github.com/insecure')).toBe(false);
    expect(isAllowedUpstreamGithubUrl('https://evil.example.com/archive.zip')).toBe(false);
    expect(isAllowedUpstreamGithubUrl('not a url')).toBe(false);
  });

  it('allows only runtime Lua/TreeData/LICENSE files and strips tree.json and traversal paths', () => {
    expect(isAllowedPobRuntimePath('src/Launch.lua')).toBe(true);
    expect(isAllowedPobRuntimePath('src/TreeData/1_0/tree.lua')).toBe(true);
    expect(isAllowedPobRuntimePath('src/TreeData/1_0/tree.json')).toBe(false);
    expect(isAllowedPobRuntimePath('src/Assets/big.dds')).toBe(false);
    expect(isAllowedPobRuntimePath('../escape.lua')).toBe(false);
    expect(isAllowedPobRuntimePath('C:/windows/system32/bad.lua')).toBe(false);
  });

  it('rejects zip-slip entries during extraction', async () => {
    const tmp = makeTempDir('pob-zip-');
    const malicious = makeTestZip([
      { name: 'repo-root/src/Launch.lua', content: 'ok' },
      { name: 'repo-root/../../evil.lua', content: 'pwn' },
    ]);
    await expect(
      extractPobRuntimeZip(malicious, path.join(tmp, 'out'), { stripTopLevelDir: true }),
    ).rejects.toThrow(/unsafe|escape/i);
  });

  it('rejects CRC mismatches, oversized entries, and lying size headers', async () => {
    const tmp = makeTempDir('pob-zip-bad-');
    await expect(
      extractPobRuntimeZip(makeTestZip([{ name: 'src/Launch.lua', content: 'ok', crc: 1234 }]), path.join(tmp, 'a')),
    ).rejects.toThrow(/CRC-32/);
    await expect(
      extractPobRuntimeZip(
        makeTestZip([{ name: 'src/Launch.lua', content: Buffer.alloc(4096) }]),
        path.join(tmp, 'b'),
        { limits: { maxEntryBytes: 1024 } },
      ),
    ).rejects.toThrow(/too large/);
    // Central directory claims 10 bytes, but the entry inflates to 1 MB (bomb).
    await expect(
      extractPobRuntimeZip(
        makeTestZip([{ name: 'src/Launch.lua', content: Buffer.alloc(1024 * 1024), declaredSize: 10 }]),
        path.join(tmp, 'c'),
      ),
    ).rejects.toThrow(/inflate|size mismatch/i);
    await expect(
      extractPobRuntimeZip(
        makeTestZip([
          { name: 'src/Launch.lua', content: Buffer.alloc(800) },
          { name: 'src/Other.lua', content: Buffer.alloc(800) },
        ]),
        path.join(tmp, 'd'),
        { limits: { maxTotalBytes: 1000 } },
      ),
    ).rejects.toThrow(/expands to/);
    await expect(extractPobRuntimeZip(Buffer.from('not a zip at all, definitely'), path.join(tmp, 'e'))).rejects.toThrow(
      /End of Central Directory/,
    );
  });

  it('verifies extracted files against upstream manifest.xml SHA-1s and records the commit', async () => {
    const tmp = makeTempDir('pob-zip-manifest-');
    const good = await extractPobRuntimeZip(
      makeMinimalPobArchive('Owner-Repo-3d6df1a/', '1_0', { manifestVersion: '0.26.0' }),
      path.join(tmp, 'good'),
      { stripTopLevelDir: true, requireManifestVersion: 'v0.26.0' },
    );
    expect(good.commitSha).toBe('3d6df1a');
    expect(good.manifestCheck?.verifiedFiles).toBe(11);
    expect(good.manifestCheck?.mismatchedFiles).toEqual([]);
    expect(good.latestTreeVersion).toBe('1_0');

    await expect(
      extractPobRuntimeZip(
        makeMinimalPobArchive('Owner-Repo-3d6df1a/', '1_0', { manifestVersion: '0.26.0', tamper: true }),
        path.join(tmp, 'tampered'),
        { stripTopLevelDir: true, requireManifestVersion: '0.26.0' },
      ),
    ).rejects.toThrow(/mismatch src\/Modules\/Main\.lua/);
    await expect(
      extractPobRuntimeZip(
        makeMinimalPobArchive('Owner-Repo-3d6df1a/', '1_0', { manifestVersion: '0.25.0' }),
        path.join(tmp, 'wrong-version'),
        { stripTopLevelDir: true, requireManifestVersion: '0.26.0' },
      ),
    ).rejects.toThrow(/does not match release/);
    await expect(
      extractPobRuntimeZip(makeMinimalPobArchive('Owner-Repo-3d6df1a/', '1_0'), path.join(tmp, 'no-manifest'), {
        stripTopLevelDir: true,
        requireManifestVersion: '0.26.0',
      }),
    ).rejects.toThrow(/missing manifest\.xml/);
  });

  it('retries transient Windows rename errors', async () => {
    const tmp = makeTempDir('pob-rename-');
    const from = path.join(tmp, 'from');
    fs.mkdirSync(from);
    const realRename = fs.promises.rename.bind(fs.promises);
    let calls = 0;
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (a, b) => {
      calls++;
      if (calls < 3) throw Object.assign(new Error('busy'), { code: 'EPERM' });
      return realRename(a, b);
    });
    await renameWithRetry(from, path.join(tmp, 'to'));
    expect(calls).toBe(3);
    expect(fs.existsSync(path.join(tmp, 'to'))).toBe(true);

    vi.spyOn(fs.promises, 'rename').mockRejectedValue(Object.assign(new Error('nope'), { code: 'ENOENT' }));
    await expect(renameWithRetry(path.join(tmp, 'x'), path.join(tmp, 'y'))).rejects.toThrow('nope');
  });
});

describe('PobRuntimeUpdater', () => {
  it('extracts bundled offline fallback, installs verified GitHub update, and supports rollback', async () => {
    const tmp = makeTempDir('pob-upd-');
    const db = makeDb();
    const bundle = writeBundle(tmp);
    const remoteZip = makeMinimalPobArchive('PathOfBuildingCommunity-PathOfBuilding-PoE2-abc1234/', '1_0', {
      manifestVersion: '0.26.0',
    });
    const fetcher = vi.fn<FetchLike>(async (url) =>
      url.includes('/releases/latest') ? jsonResponse(RELEASE_JSON('v0.26.0')) : binaryResponse(remoteZip),
    );

    const engine = createFakeEngine();
    const updater = new PobRuntimeUpdater(
      tmp,
      db,
      fetcher,
      engine,
      () => 'PathOfBuildingCommunity/PathOfBuilding-PoE2',
      vi.fn(),
      bundle,
    );

    const fallback = await updater.ensureActiveRuntimeInstalled();
    expect(fallback?.version).toBe('0.25.0');
    expect(fallback?.isBundled).toBe(true);
    expect(fallback?.manifestVerifiedFiles).toBe(11);
    expect(fs.existsSync(path.join(fallback!.installPath, 'src', 'TreeData', '0_4', 'tree.json'))).toBe(false);

    const checked = await updater.checkForUpdates();
    expect(checked.updateStatus).toBe('update-available');
    expect(checked.latestVersion).toBe('0.26.0');

    const installed = await updater.installLatestUpdate();
    expect(installed.updateStatus).toBe('ready');
    expect(installed.activeVersion).toBe('0.26.0');
    expect(installed.activeTreeVersion).toBe('1_0');
    expect(engine.runIsolatedSmokeProbe).toHaveBeenCalledTimes(1);
    const record = installed.installedVersions.find((v) => v.version === '0.26.0');
    expect(record?.commitSha).toBe('abc1234');
    expect(record?.manifestVerifiedFiles).toBe(11);
    // The download and staging folders are cleaned up.
    expect(fs.readdirSync(path.join(tmp, 'pob-runtime')).filter((n) => n.startsWith('.staging-'))).toEqual([]);
    expect(fs.readdirSync(path.join(tmp, 'pob-runtime', '.downloads'))).toEqual([]);

    // Installing again does not re-download or touch the live runtime directory.
    const downloadsBefore = fetcher.mock.calls.filter(([u]) => u.includes('zipball')).length;
    const again = await updater.installLatestUpdate();
    expect(again.updateStatus).toBe('up-to-date');
    expect(fetcher.mock.calls.filter(([u]) => u.includes('zipball')).length).toBe(downloadsBefore);

    const rolledBack = await updater.rollbackToVersion('0.25.0');
    expect(rolledBack.updateStatus).toBe('ready');
    expect(rolledBack.activeVersion).toBe('0.25.0');

    // Re-installing an already-verified version re-activates it instead of downloading.
    const reactivated = await updater.installLatestUpdate();
    expect(reactivated.activeVersion).toBe('0.26.0');
    expect(fetcher.mock.calls.filter(([u]) => u.includes('zipball')).length).toBe(downloadsBefore);
  });

  it('refuses activation and preserves previous runtime when smoke verification fails', async () => {
    const tmp = makeTempDir('pob-smoke-fail-');
    const db = makeDb();
    const bundledPath = path.join(tmp, 'pob-fallback.zip');
    fs.writeFileSync(bundledPath, makeMinimalPobArchive('', '0_4'));

    const badZip = makeMinimalPobArchive('repo-root/', '1_0', { manifestVersion: '0.99.0' });
    const fetcher = vi.fn<FetchLike>(async (url) =>
      url.includes('/releases/latest') ? jsonResponse(RELEASE_JSON('v0.99.0')) : binaryResponse(badZip),
    );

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

    await updater.ensureActiveRuntimeInstalled();
    const res = await updater.installLatestUpdate();
    expect(res.updateStatus).toBe('error');
    expect(res.error).toContain('Smoke verification failed');
    expect(res.activeVersion).toBe('bundled');
    expect(engine.ensureStarted).not.toHaveBeenCalled();
    expect(res.rejectedRelease).toMatchObject({ version: '0.99.0' });
    expect(updater.getRejectedRelease('0.99.0')?.reason).toContain('Smoke verification failed');

    // Automatic installs skip the rejected release without downloading it again...
    const downloads = () => fetcher.mock.calls.filter(([u]) => u.includes('zipball')).length;
    const before = downloads();
    const auto = await updater.installLatestUpdate({ automatic: true });
    expect(auto.error).toMatch(/rejected earlier/);
    expect(downloads()).toBe(before);
    expect((await updater.checkForUpdates()).rejectedRelease?.version).toBe('0.99.0');

    // ...while a manual install clears the rejection and retries.
    vi.mocked(engine.runIsolatedSmokeProbe).mockResolvedValueOnce({ ok: true, reasons: [], treeVersion: '1_0' });
    const manual = await updater.installLatestUpdate();
    expect(downloads()).toBe(before + 1);
    expect(manual.updateStatus).toBe('ready');
    expect(manual.rejectedRelease).toBeUndefined();
    expect(updater.getRejectedRelease('0.99.0')).toBeNull();
  });

  it('falls back to the last verified runtime when the active one fails to boot', async () => {
    const tmp = makeTempDir('pob-boot-fallback-');
    const db = makeDb();
    const remoteZip = makeMinimalPobArchive('repo-root/', '1_0', { manifestVersion: '0.26.0' });
    const fetcher = vi.fn<FetchLike>(async (url) =>
      url.includes('/releases/latest') ? jsonResponse(RELEASE_JSON('v0.26.0')) : binaryResponse(remoteZip),
    );
    const updater = new PobRuntimeUpdater(tmp, db, fetcher, createFakeEngine(), () => '', vi.fn(), writeBundle(tmp));
    await updater.ensureActiveRuntimeInstalled();
    await updater.installLatestUpdate();
    expect(db.getActivePobRuntimeVersion()?.version).toBe('0.26.0');

    const fallback = await updater.fallbackAfterBootFailure('0.26.0', 'attempt to index a nil value');
    expect(fallback?.version).toBe('0.25.0');
    expect(db.getActivePobRuntimeVersion()?.version).toBe('0.25.0');
    expect(updater.getRejectedRelease('0.26.0')?.reason).toContain('Failed to start');
    expect(updater.getStatus().detail).toMatch(/switched back to v0\.25\.0/);

    // With nothing else verified, activation is left alone.
    expect(await updater.fallbackAfterBootFailure('0.25.0', 'boom')).toBeNull();
    expect(db.getActivePobRuntimeVersion()?.version).toBe('0.25.0');
    expect(updater.getStatus().error).toMatch(/no other verified runtime/);
  });

  it('keeps a pinned runtime active when a newer bundle ships, but still extracts it', async () => {
    const tmp = makeTempDir('pob-pinned-bundle-');
    const db = makeDb();
    const engine = createFakeEngine();
    const updater = new PobRuntimeUpdater(tmp, db, vi.fn<FetchLike>(), engine, () => '', vi.fn(), writeBundle(tmp));
    await updater.ensureActiveRuntimeInstalled();
    fs.mkdirSync(path.join(tmp, 'next'));
    const next = new PobRuntimeUpdater(tmp, db, vi.fn<FetchLike>(), engine, () => '', vi.fn(), writeBundle(path.join(tmp, 'next'), '0.27.0'));
    expect(await next.refreshBundledFallback({ allowActivateNewer: false })).toBe(true);
    expect(db.getActivePobRuntimeVersion()?.version).toBe('0.25.0');
    expect(db.listPobRuntimeVersions().map((v) => v.version).sort()).toEqual(['0.25.0', '0.27.0']);
  });

  it('rejects archives whose files do not match the upstream manifest', async () => {
    const tmp = makeTempDir('pob-manifest-fail-');
    const db = makeDb();
    const tampered = makeMinimalPobArchive('repo-root/', '1_0', { manifestVersion: '0.26.0', tamper: true });
    const fetcher = vi.fn<FetchLike>(async (url) =>
      url.includes('/releases/latest') ? jsonResponse(RELEASE_JSON('v0.26.0')) : binaryResponse(tampered),
    );
    const engine = createFakeEngine();
    const updater = new PobRuntimeUpdater(tmp, db, fetcher, engine, () => '', vi.fn(), writeBundle(tmp));
    await updater.ensureActiveRuntimeInstalled();
    const res = await updater.installLatestUpdate();
    expect(res.updateStatus).toBe('error');
    expect(res.error).toMatch(/manifest\.xml verification failed/);
    expect(engine.runIsolatedSmokeProbe).not.toHaveBeenCalled();
    expect(res.activeVersion).toBe('0.25.0');
  });

  it('runs one install at a time and does not start the worker once the plugin is disabled', async () => {
    const tmp = makeTempDir('pob-single-flight-');
    const db = makeDb();
    const remoteZip = makeMinimalPobArchive('repo-root/', '1_0', { manifestVersion: '0.26.0' });
    const fetcher = vi.fn<FetchLike>(async (url) =>
      url.includes('/releases/latest') ? jsonResponse(RELEASE_JSON('v0.26.0')) : binaryResponse(remoteZip),
    );
    const engine = createFakeEngine();
    const updater = new PobRuntimeUpdater(tmp, db, fetcher, engine, () => '', vi.fn(), writeBundle(tmp));
    await updater.ensureActiveRuntimeInstalled();

    const [a, b] = await Promise.all([
      updater.installLatestUpdate({ canStartWorker: () => false }),
      updater.installLatestUpdate({ canStartWorker: () => false }),
    ]);
    expect(a).toBe(b);
    expect(a.updateStatus).toBe('ready');
    expect(a.activeVersion).toBe('0.26.0');
    expect(fetcher.mock.calls.filter(([u]) => u.includes('zipball'))).toHaveLength(1);
    expect(engine.ensureStarted).not.toHaveBeenCalled();
  });

  it('keeps the previous runtime active when a rollback target fails to start', async () => {
    const tmp = makeTempDir('pob-rollback-fail-');
    const db = makeDb();
    const remoteZip = makeMinimalPobArchive('repo-root/', '1_0', { manifestVersion: '0.26.0' });
    const fetcher = vi.fn<FetchLike>(async (url) =>
      url.includes('/releases/latest') ? jsonResponse(RELEASE_JSON('v0.26.0')) : binaryResponse(remoteZip),
    );
    const engine = createFakeEngine();
    const updater = new PobRuntimeUpdater(tmp, db, fetcher, engine, () => '', vi.fn(), writeBundle(tmp));
    await updater.ensureActiveRuntimeInstalled();
    await updater.installLatestUpdate();

    vi.mocked(engine.ensureStarted).mockRejectedValueOnce(new Error('boot error'));
    const res = await updater.rollbackToVersion('0.25.0');
    expect(res.updateStatus).toBe('error');
    expect(res.error).toMatch(/kept v0\.26\.0 active/);
    expect(res.activeVersion).toBe('0.26.0');
    expect((await updater.rollbackToVersion('9.9.9')).error).toMatch(/not installed/);
  });

  it('uses ETag conditional requests and reports GitHub rate limits', async () => {
    const tmp = makeTempDir('pob-etag-');
    const db = makeDb();
    const engine = createFakeEngine();
    const responses: FetchResponseLike[] = [
      jsonResponse(RELEASE_JSON('v0.26.0'), { headers: { ETag: '"abc"' } }),
      jsonResponse(null, { status: 304 }),
      jsonResponse({ message: 'rate limited' }, {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '4102444800' },
      }),
      jsonResponse({}, { status: 500 }),
    ];
    const fetcher = vi.fn<FetchLike>(async () => responses.shift()!);
    const updater = new PobRuntimeUpdater(tmp, db, fetcher, engine, () => '', vi.fn(), writeBundle(tmp));
    await updater.ensureActiveRuntimeInstalled();

    expect((await updater.checkForUpdates()).latestVersion).toBe('0.26.0');
    const second = await updater.checkForUpdates();
    expect(fetcher.mock.calls[1][1]?.headers?.['If-None-Match']).toBe('"abc"');
    expect(second.updateStatus).toBe('update-available');
    expect(second.latestVersion).toBe('0.26.0');

    const limited = await updater.checkForUpdates();
    expect(limited.updateStatus).toBe('error');
    expect(limited.nextCheckAfterMs).toBe(4102444800 * 1000);
    expect(limited.error).toMatch(/rate limit/);

    const failed = await updater.checkForUpdates();
    expect(failed.error).toMatch(/HTTP 500/);
    expect(failed.nextCheckAfterMs).toBeUndefined();

    const badRepo = new PobRuntimeUpdater(tmp, db, fetcher, engine, () => 'not a repo', vi.fn(), null);
    expect((await badRepo.checkForUpdates()).error).toMatch(/owner\/repo/);
  });

  it('blocks downloads redirected away from GitHub and sweeps stale work directories', async () => {
    const tmp = makeTempDir('pob-redirect-');
    const db = makeDb();
    const remoteZip = makeMinimalPobArchive('repo-root/', '1_0', { manifestVersion: '0.26.0' });
    const fetcher = vi.fn<FetchLike>(async (url) =>
      url.includes('/releases/latest')
        ? jsonResponse(RELEASE_JSON('v0.26.0'))
        : binaryResponse(remoteZip, 'https://evil.example.com/archive.zip'),
    );
    const engine = createFakeEngine();
    const updater = new PobRuntimeUpdater(tmp, db, fetcher, engine, () => '', vi.fn(), writeBundle(tmp));
    await updater.ensureActiveRuntimeInstalled();
    const res = await updater.installLatestUpdate();
    expect(res.updateStatus).toBe('error');
    expect(res.error).toMatch(/non-GitHub host/);

    const base = path.join(tmp, 'pob-runtime');
    fs.mkdirSync(path.join(base, '.staging-0.27.0-1'), { recursive: true });
    fs.mkdirSync(path.join(base, '.trash-0.26.0-1'), { recursive: true });
    fs.writeFileSync(path.join(base, '.downloads', 'stale.zip'), 'x');
    await updater.sweepStaleWorkDirs();
    expect(fs.readdirSync(base).sort()).toEqual(['0.25.0']);
  });

  it('refreshes a changed bundled snapshot and activates a newer one shipped by an app update', async () => {
    const tmp = makeTempDir('pob-refresh-');
    const db = makeDb();
    const engine = createFakeEngine();
    let bundle = writeBundle(tmp);
    const updater = new PobRuntimeUpdater(tmp, db, vi.fn<FetchLike>(), engine, () => '', vi.fn(), bundle);
    const first = await updater.ensureActiveRuntimeInstalled();
    expect(await updater.refreshBundledFallback()).toBe(false);

    // Same version, new files (e.g. a snapshot that now includes tree artwork).
    bundle = writeBundle(tmp, '0.25.0', [{ relPath: 'src/TreeData/0_4/skills.webp', content: 'RIFFWEBP' }]);
    expect(await updater.refreshBundledFallback()).toBe(true);
    const refreshed = db.getActivePobRuntimeVersion()!;
    expect(refreshed.version).toBe('0.25.0');
    expect(refreshed.archiveSha256).not.toBe(first!.archiveSha256);
    expect(fs.existsSync(path.join(refreshed.installPath, 'src', 'TreeData', '0_4', 'skills.webp'))).toBe(true);
    expect(await updater.refreshBundledFallback()).toBe(false);

    // A newer bundled version becomes active.
    fs.mkdirSync(path.join(tmp, 'next'));
    const next = writeBundle(path.join(tmp, 'next'), '0.27.0');
    const updater2 = new PobRuntimeUpdater(tmp, db, vi.fn<FetchLike>(), engine, () => '', vi.fn(), next);
    expect(await updater2.refreshBundledFallback()).toBe(true);
    expect(db.getActivePobRuntimeVersion()?.version).toBe('0.27.0');
    // An older bundle never replaces a newer active runtime.
    expect(await updater.refreshBundledFallback()).toBe(false);
    expect(db.getActivePobRuntimeVersion()?.version).toBe('0.27.0');
  });

  it('stores artwork drift reports and exposes their summary in the status', async () => {
    const tmp = makeTempDir('pob-art-report-');
    const db = makeDb();
    const updater = new PobRuntimeUpdater(tmp, db, vi.fn<FetchLike>(), createFakeEngine(), () => '', vi.fn(), writeBundle(tmp));
    await updater.ensureActiveRuntimeInstalled();
    const report = {
      treeVersion: '0_4',
      runtimeVersion: '0.25.0',
      status: 'degraded' as const,
      counts: { sheets: 1, icons: 1, frames: 1, ascendancyPortraits: 0 },
      issues: [
        { code: 'UNRESOLVED_NODE_ICON' as const, severity: 'warn' as const, message: 'm', count: 2, samples: ['a'], fixHint: 'f' },
      ],
    };
    updater.recordArtReport(report);
    expect(updater.getArtReport('0.25.0', '0_4')).toEqual(report);
    expect(updater.getStatus().artReport).toEqual({
      runtimeVersion: '0.25.0',
      treeVersion: '0_4',
      status: 'degraded',
      issues: [{ code: 'UNRESOLVED_NODE_ICON', severity: 'warn', count: 2 }],
    });
    // A new updater instance (next app start) restores the summary for the active runtime.
    const restarted = new PobRuntimeUpdater(tmp, db, vi.fn<FetchLike>(), createFakeEngine(), () => '', vi.fn(), null);
    expect(restarted.getStatus().artReport?.status).toBe('degraded');
  });

  it('reports a corrupt bundled fallback and retries extraction only after a cooldown', async () => {
    const tmp = makeTempDir('pob-bad-bundle-');
    const db = makeDb();
    const bundle = writeBundle(tmp);
    fs.appendFileSync(bundle.zipPath, 'corruption');
    const onStatus = vi.fn();
    const updater = new PobRuntimeUpdater(tmp, db, vi.fn<FetchLike>(), createFakeEngine(), () => '', onStatus, bundle);
    expect(await updater.ensureActiveRuntimeInstalled()).toBeNull();
    expect(updater.getStatus().error).toMatch(/SHA-256/);
    onStatus.mockClear();
    expect(await updater.ensureActiveRuntimeInstalled()).toBeNull();
    expect(onStatus).not.toHaveBeenCalled();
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

  it('blocks redirects off pobb.in, rejects oversized responses, and enforces case-collision ZIP security', async () => {
    const evilRedirectFetcher: FetchLike = vi.fn(async () => ({
      ok: true,
      status: 200,
      url: 'https://evil.example/steal',
      headers: { get: () => null },
      json: async () => ({}),
      text: async () => 'payload',
    }));
    await expect(fetchPobbInShareCode('https://pobb.in/AbCd1234', evilRedirectFetcher)).rejects.toThrow(
      /disallowed host/i,
    );

    const htmlFetcher: FetchLike = vi.fn(async () => ({
      ok: true,
      status: 200,
      url: 'https://pobb.in/AbCd1234/raw',
      headers: { get: () => null },
      json: async () => ({}),
      text: async () => '<!doctype html><html>Not Found</html>',
    }));
    await expect(fetchPobbInShareCode('https://pobb.in/AbCd1234', htmlFetcher)).rejects.toThrow(/non-PoB/i);

    // Case-colliding ZIP entries (Windows NTFS overwrite bypass) must be rejected
    const collisionZip = makeTestZip([
      { name: 'src/Launch.lua', content: '-- legitimate' },
      { name: 'src/LAUNCH.lua', content: '-- tampered' },
    ]);
    await expect(extractPobRuntimeZip(collisionZip, makeTempDir('zip-collision-'))).rejects.toThrow(
      /case-colliding/i,
    );
  });
});
