#!/usr/bin/env node
/**
 * Builds the bundled offline PathOfBuilding-PoE2 runtime snapshot (`resources/pob-fallback.zip`
 * plus `resources/pob-fallback-meta.json`) from an upstream GitHub release.
 *
 * The snapshot is a **generated build artifact and is not committed** (it would add 4–12 MB to git
 * history per upstream release). What is committed is `resources/pob-fallback.lock.json`: the
 * pinned release tag and the SHA-256 of the snapshot's file set. Building verifies the downloaded
 * content against that hash, so every build of a lock produces the same runtime files, and the
 * zip itself is deterministic (fixed timestamps, no build time inside).
 *
 * Only the headless runtime file set is kept (`isAllowedPobRuntimePath` from `@poetoolkit/core`):
 * upstream Lua modules, `TreeData` Lua and WebP artwork, `runtime/lua/`, `manifest.xml`, license.
 *
 * Usage:
 *   npm run build --workspace=@poetoolkit/core
 *   node scripts/sync-pob-fallback.mjs                 # build the pinned release (no-op when current)
 *   node scripts/sync-pob-fallback.mjs --latest        # pin the latest upstream release, then build
 *   node scripts/sync-pob-fallback.mjs --tag v0.26.0   # pin a specific release, then build
 *   Options: --out <zip path> (default resources/pob-fallback.zip),
 *            --lock <lock path> (default resources/pob-fallback.lock.json)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UPSTREAM_REPO = 'PathOfBuildingCommunity/PathOfBuilding-PoE2';
const USER_AGENT = 'poetoolkit-sync-pob/1.0.0 (+https://github.com/edwardyliu/poetoolkit)';

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'codeload.github.com',
]);

function isAllowedGithubUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  return (
    parsed.protocol === 'https:' &&
    (ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname) ||
      parsed.hostname.endsWith('.githubusercontent.com'))
  );
}

/**
 * Minimal, dependency-free ZIP archive reader supporting stored (0) and deflate (8) entries.
 */
export function* iterateZipEntries(zipBuffer) {
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuffer.length - 65557);
  for (let i = zipBuffer.length - 22; i >= minOffset; i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: End of Central Directory record not found.');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  let cursor = cdOffset;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > zipBuffer.length || zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`Invalid ZIP central directory entry at offset ${cursor}.`);
    }
    const method = zipBuffer.readUInt16LE(cursor + 10);
    const expectedCrc = zipBuffer.readUInt32LE(cursor + 16);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

    const rawName = zipBuffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith('/')) continue;

    if (localHeaderOffset + 30 > zipBuffer.length || zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local header for "${rawName}".`);
    }
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressedSlice = zipBuffer.subarray(dataStart, dataStart + compressedSize);

    yield {
      name: rawName,
      readContent() {
        let out;
        if (method === 0) out = Buffer.from(compressedSlice);
        else if (method === 8) out = zlib.inflateRawSync(compressedSlice);
        else throw new Error(`Unsupported ZIP compression method ${method} for "${rawName}".`);
        if (out.length !== uncompressedSize) {
          throw new Error(`ZIP entry "${rawName}" size mismatch (${out.length} != ${uncompressedSize}).`);
        }
        if (crc32(out) !== expectedCrc) {
          throw new Error(`ZIP entry "${rawName}" failed CRC-32 verification.`);
        }
        return out;
      },
    };
  }
}

// CRC-32 table for writing standard ZIP archives without external dependencies
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Builds a deterministic, deflate-compressed ZIP archive buffer from `{ name, data }` entries.
 */
export function buildZipArchive(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name.replace(/\\/g, '/'), 'utf8');
    const uncompressed = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const compressed = zlib.deflateRawSync(uncompressed, { level: 9 });
    const checksum = crc32(uncompressed);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralSize = centralParts.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

/**
 * Loads the runtime file allowlist shared with the desktop extractor
 * (`isAllowedPobRuntimePath` in `packages/core/src/pob/runtime-files.ts`), so the bundled
 * snapshot and auto-updated runtimes always contain the same files.
 */
async function loadRuntimeFileFilter() {
  try {
    const mod = await import('../packages/core/dist/pob/runtime-files.js');
    return mod.isAllowedPobRuntimePath;
  } catch {
    throw new Error(
      'Build @poetoolkit/core first (npm run build --workspace=@poetoolkit/core): ' +
        'this script uses its shared runtime file allowlist.',
    );
  }
}

function parseLatestTreeVersionFromGameVersions(gameVersionsText) {
  const m = gameVersionsText.match(/treeVersionList\s*=\s*\{([^}]+)\}/);
  if (!m) return null;
  const list = [...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]);
  return list.length > 0 ? list[list.length - 1] : null;
}

/** Lock fields: the pinned release and the SHA-256 of the snapshot's file set. */
const LOCK_FIELDS = [
  'repo',
  'version',
  'tagName',
  'publishedAt',
  'upstreamArchiveSha256',
  'manifestSha256',
  'fileCount',
  'treeVersions',
  'latestTreeVersion',
];

function argValue(args, name) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('--') ? args[idx + 1] : null;
}

function readJsonIfExists(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** `true` when the generated snapshot on disk was built from exactly the locked file set. */
function snapshotMatchesLock(zipPath, metaPath, lock) {
  const meta = readJsonIfExists(metaPath);
  if (!meta || !fs.existsSync(zipPath)) return false;
  return (
    meta.tagName === lock.tagName &&
    meta.manifestSha256 === lock.manifestSha256 &&
    sha256(fs.readFileSync(zipPath)) === meta.bundledZipSha256
  );
}

function githubHeaders(extra = {}) {
  const token = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  return {
    'User-Agent': USER_AGENT,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

async function fetchWithTimeout(url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Downloads an upstream release (or the latest when `tag` is null) and packs the runtime file set. */
async function buildSnapshot(tag, isAllowedPobRuntimePath, existingLock = null) {
  const releaseUrl = tag
    ? `https://api.github.com/repos/${UPSTREAM_REPO}/releases/tags/${encodeURIComponent(tag)}`
    : `https://api.github.com/repos/${UPSTREAM_REPO}/releases/latest`;

  console.log(`[pob-sync] Fetching release metadata: ${releaseUrl}`);
  const metaRes = await fetchWithTimeout(
    releaseUrl,
    {
      headers: githubHeaders({ Accept: 'application/vnd.github+json' }),
    },
    30_000,
  );
  if (!metaRes.ok) {
    throw new Error(`GitHub API error HTTP ${metaRes.status}: ${await metaRes.text()}`);
  }
  const release = await metaRes.json();
  const tagName = String(release.tag_name ?? tag ?? '').trim();
  const version = tagName.replace(/^v/i, '');
  const zipUrl = String(release.zipball_url ?? '');
  if (!tagName || !zipUrl || !isAllowedGithubUrl(zipUrl)) {
    throw new Error(`Invalid release metadata for ${UPSTREAM_REPO}: tag="${tagName}" zip="${zipUrl}"`);
  }
  if (!tag && existingLock && existingLock.tagName === tagName) {
    return { unchanged: true, tagName };
  }

  console.log(`[pob-sync] Downloading ${UPSTREAM_REPO} ${tagName}...`);
  const zipRes = await fetchWithTimeout(
    zipUrl,
    {
      redirect: 'follow',
      headers: githubHeaders(),
    },
    120_000,
  );
  if (!zipRes.ok) {
    throw new Error(`Zipball download failed HTTP ${zipRes.status}`);
  }
  if (zipRes.url && !isAllowedGithubUrl(zipRes.url)) {
    throw new Error(`Zipball download was redirected to a non-GitHub host: ${new URL(zipRes.url).hostname}`);
  }
  const upstreamZip = Buffer.from(await zipRes.arrayBuffer());
  const upstreamArchiveSha256 = sha256(upstreamZip);

  const entries = [];
  const treeVersionsSet = new Set();
  let latestTreeFromGameVersions = null;
  let totalRawBytes = 0;

  for (const entry of iterateZipEntries(upstreamZip)) {
    const slash = entry.name.indexOf('/');
    const relPath = slash >= 0 ? entry.name.slice(slash + 1) : entry.name;
    if (!isAllowedPobRuntimePath(relPath)) continue;

    const content = entry.readContent();
    totalRawBytes += content.length;
    const cleanRel = relPath.replace(/\\/g, '/');
    entries.push({ name: cleanRel, data: content });

    if (cleanRel.toLowerCase() === 'src/gameversions.lua') {
      latestTreeFromGameVersions = parseLatestTreeVersionFromGameVersions(content.toString('utf8'));
    }
    const treeMatch = cleanRel.match(/^src\/TreeData\/(\d+_\d+)\//i);
    if (treeMatch) treeVersionsSet.add(treeMatch[1]);
  }

  // Deterministic code-point order (localeCompare varies by OS locale and breaks lock hashes).
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const manifestHasher = crypto.createHash('sha256');
  for (const f of entries) {
    manifestHasher.update(`${f.name}:${sha256(f.data)}\n`);
  }
  const manifestSha256 = manifestHasher.digest('hex');
  const treeVersions = [...treeVersionsSet].sort();
  const latestTreeVersion = latestTreeFromGameVersions ?? treeVersions[treeVersions.length - 1] ?? '1_0';

  const metadata = {
    repo: UPSTREAM_REPO,
    version,
    tagName,
    publishedAt: release.published_at ?? null,
    upstreamArchiveSha256,
    manifestSha256,
    treeVersions,
    latestTreeVersion,
    fileCount: entries.length,
    uncompressedBytes: totalRawBytes,
  };

  // The embedded copy carries no build time, so the zip bytes depend only on the file set.
  entries.push({
    name: 'metadata.json',
    data: Buffer.from(`${JSON.stringify(metadata, null, 2)}\n`, 'utf8'),
  });

  const packedZip = buildZipArchive(entries);
  return {
    packedZip,
    totalRawBytes,
    fileCount: entries.length,
    metadata: {
      ...metadata,
      syncedAtIso: new Date().toISOString(),
      bundledZipSha256: sha256(packedZip),
      compressedBytes: packedZip.length,
    },
  };
}

async function main() {
  const isAllowedPobRuntimePath = await loadRuntimeFileFilter();
  const args = process.argv.slice(2);
  const latest = args.includes('--latest');
  const requestedTag = argValue(args, '--tag');
  const outZipPath = path.resolve(ROOT, argValue(args, '--out') ?? 'resources/pob-fallback.zip');
  const outMetaPath = path.resolve(path.dirname(outZipPath), 'pob-fallback-meta.json');
  const lockPath = path.resolve(ROOT, argValue(args, '--lock') ?? 'resources/pob-fallback.lock.json');
  const repin = latest || Boolean(requestedTag);
  const lock = readJsonIfExists(lockPath);

  if (!repin && !lock) {
    throw new Error(
      `${path.relative(ROOT, lockPath)} is missing: pin a release with --latest or --tag <tag>.`,
    );
  }
  if (!repin && snapshotMatchesLock(outZipPath, outMetaPath, lock)) {
    console.log(
      `[pob-sync] ${path.relative(ROOT, outZipPath)} already matches the lock (${lock.tagName}); nothing to do.`,
    );
    return;
  }

  const snapshot = await buildSnapshot(
    repin ? requestedTag : lock.tagName,
    isAllowedPobRuntimePath,
    latest && snapshotMatchesLock(outZipPath, outMetaPath, lock) ? lock : null,
  );
  if (snapshot.unchanged) {
    console.log(`[pob-sync] Upstream latest release is already pinned (${snapshot.tagName}); nothing to do.`);
    return;
  }
  if (!repin && snapshot.metadata.manifestSha256 !== lock.manifestSha256) {
    throw new Error(
      `Upstream ${lock.tagName} no longer matches ${path.relative(ROOT, lockPath)} ` +
        `(file-set SHA-256 ${snapshot.metadata.manifestSha256} != ${lock.manifestSha256}). ` +
        `If the runtime file allowlist changed on purpose, re-pin with: ` +
        `node scripts/sync-pob-fallback.mjs --tag ${lock.tagName}`,
    );
  }

  fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
  fs.writeFileSync(outZipPath, snapshot.packedZip);
  fs.writeFileSync(outMetaPath, `${JSON.stringify(snapshot.metadata, null, 2)}\n`);
  if (repin) {
    const nextLock = Object.fromEntries(LOCK_FIELDS.map((k) => [k, snapshot.metadata[k]]));
    fs.writeFileSync(lockPath, `${JSON.stringify(nextLock, null, 2)}\n`);
    console.log(`[pob-sync] Pinned ${nextLock.tagName} in ${path.relative(ROOT, lockPath)}.`);
  }

  console.log(
    `[pob-sync] Packed ${snapshot.fileCount} files (${(snapshot.totalRawBytes / (1024 * 1024)).toFixed(2)} MB raw -> ` +
      `${(snapshot.packedZip.length / (1024 * 1024)).toFixed(2)} MB zip) for ${snapshot.metadata.tagName}, ` +
      `latestTreeVersion=${snapshot.metadata.latestTreeVersion} -> ${path.relative(ROOT, outZipPath)}`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[pob-sync] Failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
