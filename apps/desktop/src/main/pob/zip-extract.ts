/**
 * Zero-dependency ZIP archive extractor for upstream `PathOfBuilding-PoE2` GitHub zipballs
 * and the bundled offline fallback archive (`resources/pob-fallback.zip`).
 *
 * Strictly prevents zip-slip path traversal and strips binary executables, DLLs, art textures,
 * and duplicate JSON files, retaining only upstream Lua modules, `TreeData/*.lua`, `runtime/lua/`,
 * `manifest.xml`, `LICENSE.md`, and `metadata.json`.
 *
 * @module
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/** Summary returned by {@link extractPobRuntimeZip}. */
export interface ExtractedPobRuntimeSummary {
  /** Number of extracted files. */
  fileCount: number;
  /** Combined SHA-256 hex digest computed across all extracted files (sorted by path). */
  manifestSha256: string;
  /** Latest PoE 2 passive tree version found in `src/GameVersions.lua` or `src/TreeData/`. */
  latestTreeVersion: string;
  /** All tree versions present in `src/TreeData/`. */
  treeVersions: string[];
}

const ALLOWED_EXTENSIONS = new Set(['.lua', '.json', '.xml', '.md', '.txt']);

/**
 * Returns `true` when `relPath` belongs to the safe upstream PoB-PoE2 Lua/TreeData runtime set.
 */
export function isAllowedPobRuntimePath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.startsWith('/')) return false;
  if (/^[A-Za-z]:/.test(normalized)) return false;

  const lower = normalized.toLowerCase();
  const ext = path.extname(lower);
  if (!ALLOWED_EXTENSIONS.has(ext)) return false;

  if (lower === 'manifest.xml' || lower === 'license.md' || lower === 'license' || lower === 'metadata.json') {
    return true;
  }
  if (/^src\/[^/]+\.lua$/.test(lower)) return true;
  if (lower.startsWith('src/modules/')) return true;
  if (lower.startsWith('src/classes/')) return true;
  if (lower.startsWith('src/data/')) return true;
  if (lower.startsWith('src/treedata/')) return ext === '.lua';
  if (lower.startsWith('runtime/lua/')) return true;

  return false;
}

/**
 * Extracts a ZIP buffer safely into `destDir`, optionally stripping a single GitHub top-level
 * prefix directory (e.g. `PathOfBuildingCommunity-PathOfBuilding-PoE2-abc123/`).
 *
 * @param zipBuffer - Raw `.zip` bytes.
 * @param destDir - Destination directory (created if missing).
 * @param options - Whether to strip the leading GitHub zipball root folder.
 * @returns Manifest hash and discovered tree versions.
 * @throws `Error` on malformed ZIP structures or blocked path-traversal entries.
 */
export function extractPobRuntimeZip(
  zipBuffer: Buffer,
  destDir: string,
  options?: { stripTopLevelDir?: boolean },
): ExtractedPobRuntimeSummary {
  const stripTop = options?.stripTopLevelDir ?? false;

  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuffer.length - 65557);
  for (let i = zipBuffer.length - 22; i >= minOffset; i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid PoB ZIP archive: End of Central Directory record not found.');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  const resolvedRoot = path.resolve(destDir);
  fs.mkdirSync(resolvedRoot, { recursive: true });

  const fileHashes: Array<{ relPath: string; sha256: string }> = [];
  const treeVersionsSet = new Set<string>();
  let latestFromGameVersions: string | null = null;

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

    // Reject raw traversal before stripping
    const normalizedRaw = rawName.replace(/\\/g, '/');
    if (normalizedRaw.includes('..') || normalizedRaw.startsWith('/') || /^[A-Za-z]:/.test(normalizedRaw)) {
      throw new Error(`Blocked unsafe ZIP entry path: "${rawName}".`);
    }

    let relPath = normalizedRaw;
    if (stripTop) {
      const slash = relPath.indexOf('/');
      relPath = slash >= 0 ? relPath.slice(slash + 1) : relPath;
    }

    if (!isAllowedPobRuntimePath(relPath)) continue;

    if (localHeaderOffset + 30 > zipBuffer.length || zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local header for "${rawName}".`);
    }
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressedSlice = zipBuffer.subarray(dataStart, dataStart + compressedSize);

    let content: Buffer;
    if (method === 0) {
      content = Buffer.from(compressedSlice);
    } else if (method === 8) {
      content = zlib.inflateRawSync(compressedSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for "${rawName}".`);
    }

    const targetPath = path.resolve(resolvedRoot, relPath);
    if (!targetPath.startsWith(`${resolvedRoot}${path.sep}`)) {
      throw new Error(`Blocked path traversal outside runtime directory: "${relPath}".`);
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, content);

    const sha256 = crypto.createHash('sha256').update(content).digest('hex');
    fileHashes.push({ relPath, sha256 });

    if (relPath.toLowerCase() === 'src/gameversions.lua') {
      const text = content.toString('utf8');
      const m = text.match(/treeVersionList\s*=\s*\{([^}]+)\}/);
      if (m) {
        const list = [...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]);
        if (list.length > 0) latestFromGameVersions = list[list.length - 1];
      }
    }
    const treeMatch = relPath.match(/^src\/TreeData\/(\d+_\d+)\//i);
    if (treeMatch) treeVersionsSet.add(treeMatch[1]);
  }

  fileHashes.sort((a, b) => a.relPath.localeCompare(b.relPath));
  const manifestHasher = crypto.createHash('sha256');
  for (const f of fileHashes) {
    manifestHasher.update(`${f.relPath}:${f.sha256}\n`);
  }

  const treeVersions = [...treeVersionsSet].sort();
  return {
    fileCount: fileHashes.length,
    manifestSha256: manifestHasher.digest('hex'),
    latestTreeVersion: latestFromGameVersions ?? treeVersions[treeVersions.length - 1] ?? '1_0',
    treeVersions,
  };
}
