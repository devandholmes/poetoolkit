#!/usr/bin/env node
/**
 * Downloads a tagged release of PathOfBuildingCommunity/PathOfBuilding-PoE2 from GitHub
 * and builds the stripped, offline fallback runtime archive at `resources/pob-fallback.zip`
 * (plus `resources/pob-fallback-meta.json`).
 *
 * Only upstream Lua calculation scripts, `TreeData/<ver>/tree.lua` + `legion`, `runtime/lua/`,
 * `manifest.xml`, and `LICENSE.md` are retained; binaries, DLLs, art textures, and duplicate
 * `tree.json` files are stripped so the bundled archive stays compact (~7 MB).
 *
 * Usage:
 *   node scripts/sync-pob-fallback.mjs [--tag v0.26.0] [--out resources/pob-fallback.zip]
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
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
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
        if (method === 0) return Buffer.from(compressedSlice);
        if (method === 8) return zlib.inflateRawSync(compressedSlice);
        throw new Error(`Unsupported ZIP compression method ${method} for "${rawName}".`);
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

const ALLOWED_EXTENSIONS = new Set(['.lua', '.json', '.xml', '.md', '.txt']);

/**
 * Keeps only upstream Lua calculation scripts, `TreeData/<ver>/tree.lua`, runtime Lua libs,
 * manifest, and license; drops binaries, DDS/PNG art textures, and duplicate `tree.json` files.
 */
export function shouldIncludeUpstreamPath(relPath) {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.startsWith('/')) return false;

  const lower = normalized.toLowerCase();
  const ext = path.extname(lower);
  if (!ALLOWED_EXTENSIONS.has(ext)) return false;

  if (lower === 'manifest.xml' || lower === 'license.md' || lower === 'license') return true;
  if (/^src\/[^/]+\.lua$/.test(lower)) return true;
  if (lower.startsWith('src/modules/')) return true;
  if (lower.startsWith('src/classes/')) return true;
  if (lower.startsWith('src/data/')) return true;
  if (lower.startsWith('src/treedata/')) {
    // PassiveTree.lua reads tree.lua directly; skip duplicate tree.json to save ~9 MB
    return ext === '.lua';
  }
  if (lower.startsWith('runtime/lua/')) return true;

  return false;
}

function parseLatestTreeVersionFromGameVersions(gameVersionsText) {
  const m = gameVersionsText.match(/treeVersionList\s*=\s*\{([^}]+)\}/);
  if (!m) return null;
  const list = [...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]);
  return list.length > 0 ? list[list.length - 1] : null;
}

async function main() {
  const args = process.argv.slice(2);
  const tagIdx = args.indexOf('--tag');
  const outIdx = args.indexOf('--out');
  const requestedTag = tagIdx >= 0 ? args[tagIdx + 1] : null;
  const outZipPath = path.resolve(ROOT, outIdx >= 0 ? args[outIdx + 1] : 'resources/pob-fallback.zip');
  const outMetaPath = path.resolve(path.dirname(outZipPath), 'pob-fallback-meta.json');

  const releaseUrl = requestedTag
    ? `https://api.github.com/repos/${UPSTREAM_REPO}/releases/tags/${encodeURIComponent(requestedTag)}`
    : `https://api.github.com/repos/${UPSTREAM_REPO}/releases/latest`;

  console.log(`[pob-sync] Fetching release metadata: ${releaseUrl}`);
  const metaRes = await fetch(releaseUrl, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': USER_AGENT,
    },
  });
  if (!metaRes.ok) {
    throw new Error(`GitHub API error HTTP ${metaRes.status}: ${await metaRes.text()}`);
  }
  const release = await metaRes.json();
  const tagName = String(release.tag_name ?? requestedTag ?? '').trim();
  const version = tagName.replace(/^v/i, '');
  const zipUrl = String(release.zipball_url ?? '');
  if (!tagName || !zipUrl || !isAllowedGithubUrl(zipUrl)) {
    throw new Error(`Invalid release metadata for ${UPSTREAM_REPO}: tag="${tagName}" zip="${zipUrl}"`);
  }

  console.log(`[pob-sync] Downloading ${UPSTREAM_REPO} ${tagName}...`);
  const zipRes = await fetch(zipUrl, {
    redirect: 'follow',
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!zipRes.ok) {
    throw new Error(`Zipball download failed HTTP ${zipRes.status}`);
  }
  const upstreamZip = Buffer.from(await zipRes.arrayBuffer());
  const upstreamArchiveSha256 = crypto.createHash('sha256').update(upstreamZip).digest('hex');

  const entries = [];
  const treeVersionsSet = new Set();
  let latestTreeFromGameVersions = null;
  let totalRawBytes = 0;

  for (const entry of iterateZipEntries(upstreamZip)) {
    const slash = entry.name.indexOf('/');
    const relPath = slash >= 0 ? entry.name.slice(slash + 1) : entry.name;
    if (!shouldIncludeUpstreamPath(relPath)) continue;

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

  entries.sort((a, b) => a.name.localeCompare(b.name));
  const manifestHasher = crypto.createHash('sha256');
  for (const f of entries) {
    const fileHash = crypto.createHash('sha256').update(f.data).digest('hex');
    manifestHasher.update(`${f.name}:${fileHash}\n`);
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
    syncedAtIso: new Date().toISOString(),
  };

  entries.push({
    name: 'metadata.json',
    data: Buffer.from(`${JSON.stringify(metadata, null, 2)}\n`, 'utf8'),
  });

  const packedZip = buildZipArchive(entries);
  const bundledZipSha256 = crypto.createHash('sha256').update(packedZip).digest('hex');
  metadata.bundledZipSha256 = bundledZipSha256;
  metadata.compressedBytes = packedZip.length;

  fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
  fs.writeFileSync(outZipPath, packedZip);
  fs.writeFileSync(outMetaPath, `${JSON.stringify(metadata, null, 2)}\n`);

  console.log(
    `[pob-sync] Packed ${entries.length} files (${(totalRawBytes / (1024 * 1024)).toFixed(2)} MB raw -> ` +
      `${(packedZip.length / (1024 * 1024)).toFixed(2)} MB zip) for ${tagName}, ` +
      `latestTreeVersion=${latestTreeVersion} -> ${path.relative(ROOT, outZipPath)}`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[pob-sync] Failed:', err);
    process.exit(1);
  });
}
