/**
 * Zero-dependency, fully asynchronous ZIP extractor for upstream `PathOfBuilding-PoE2` GitHub
 * zipballs and the bundled offline fallback archive (`resources/pob-fallback.zip`).
 *
 * - Reads the archive with positional file reads (never the whole archive in memory) and inflates
 *   on the libuv thread pool, so the Electron Main thread stays responsive.
 * - Blocks zip-slip traversal, encrypted entries, and decompression bombs (per-entry and total
 *   uncompressed caps enforced while inflating), and verifies every entry's CRC-32.
 * - Keeps only the headless runtime file set ({@link isAllowedPobRuntimePath}).
 * - Verifies extracted files against the upstream `manifest.xml` SHA-1s, using the same rule as
 *   upstream PoB's own updater (`sha1(content)` or `sha1(content with LF → CRLF)`).
 *
 * @module
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import {
  isAllowedPobRuntimePath,
  normalizePobVersion,
  parsePobUpstreamManifest,
} from '@poetoolkit/core';

export { isAllowedPobRuntimePath };

const inflateRawAsync = promisify(zlib.inflateRaw);

/** Size limits enforced while extracting an archive. */
export interface PobZipLimits {
  /** Maximum uncompressed size of one extracted entry. */
  maxEntryBytes: number;
  /** Maximum total uncompressed size of all extracted entries. */
  maxTotalBytes: number;
  /** Maximum number of central-directory entries scanned. */
  maxEntries: number;
}

/** Default limits: generous for real PoB releases (~50 MB extracted), fatal for bombs. */
export const DEFAULT_POB_ZIP_LIMITS: PobZipLimits = {
  maxEntryBytes: 64 * 1024 * 1024,
  maxTotalBytes: 512 * 1024 * 1024,
  maxEntries: 200_000,
};

/** Outcome of checking extracted files against the upstream `manifest.xml`. */
export interface PobManifestVerification {
  /** `<Version number>` from the archive's `manifest.xml`, or `null` when absent. */
  manifestVersion: string | null;
  /** Number of extracted files whose SHA-1 matched the manifest. */
  verifiedFiles: number;
  /** Runtime files the manifest lists that the archive did not contain. */
  missingFiles: string[];
  /** Extracted files whose content did not match the manifest SHA-1. */
  mismatchedFiles: string[];
}

/** Summary returned by {@link extractPobRuntimeZipFile}. */
export interface ExtractedPobRuntimeSummary {
  /** Number of extracted files. */
  fileCount: number;
  /** Combined SHA-256 hex digest computed across all extracted files (sorted by path). */
  manifestSha256: string;
  /** Latest PoE 2 passive tree version found in `src/GameVersions.lua` or `src/TreeData/`. */
  latestTreeVersion: string;
  /** All tree versions present in `src/TreeData/`. */
  treeVersions: string[];
  /** Short upstream commit SHA parsed from a GitHub zipball root folder, when stripped. */
  commitSha?: string;
  /** Upstream `manifest.xml` verification result (absent when the archive has no manifest). */
  manifestCheck?: PobManifestVerification;
  /** Total uncompressed bytes written. */
  totalBytes: number;
}

/** Options for {@link extractPobRuntimeZipFile}. */
export interface ExtractPobRuntimeOptions {
  /** Strip the single GitHub zipball root folder (`Owner-Repo-<sha>/`). */
  stripTopLevelDir?: boolean;
  /** Size limits (defaults to {@link DEFAULT_POB_ZIP_LIMITS}). */
  limits?: Partial<PobZipLimits>;
  /**
   * When set, the archive's `manifest.xml` must exist, report this version, and match every
   * extracted file; otherwise extraction throws.
   */
  requireManifestVersion?: string;
}

interface ZipReader {
  size: number;
  read(offset: number, length: number): Promise<Buffer>;
}

interface CentralEntry {
  rawName: string;
  relPath: string;
  method: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function bufferReader(buf: Buffer): ZipReader {
  return {
    size: buf.length,
    read: async (offset, length) => buf.subarray(offset, Math.min(buf.length, offset + length)),
  };
}

async function readExact(handle: fs.promises.FileHandle, offset: number, length: number): Promise<Buffer> {
  const out = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await handle.read(out, done, length - done, offset + done);
    if (bytesRead === 0) break;
    done += bytesRead;
  }
  return done === length ? out : out.subarray(0, done);
}

/** CRC-32 (IEEE) of `data`, matching the ZIP central directory field. */
export function zipCrc32(data: Uint8Array): number {
  return zlib.crc32(data) >>> 0;
}

function sha1Hex(data: Uint8Array): string {
  return crypto.createHash('sha1').update(data).digest('hex');
}

/** Returns `true` when `content` matches an upstream manifest SHA-1 (raw or LF → CRLF). */
export function matchesUpstreamSha1(content: Buffer, expectedSha1: string): boolean {
  if (sha1Hex(content) === expectedSha1) return true;
  if (!content.includes(10)) return false;
  const crlf = Buffer.from(content.toString('latin1').replace(/\r?\n/g, '\r\n'), 'latin1');
  return sha1Hex(crlf) === expectedSha1;
}

async function readCentralDirectory(
  reader: ZipReader,
  stripTop: boolean,
  limits: PobZipLimits,
): Promise<{ entries: CentralEntry[]; commitSha?: string }> {
  if (reader.size < 22) {
    throw new Error('Invalid PoB ZIP archive: file is too small.');
  }
  const tailLength = Math.min(reader.size, 65557);
  const tail = await reader.read(reader.size - tailLength, tailLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new Error('Invalid PoB ZIP archive: End of Central Directory record not found.');
  }
  const totalEntries = tail.readUInt16LE(eocd + 10);
  const cdSize = tail.readUInt32LE(eocd + 12);
  const cdOffset = tail.readUInt32LE(eocd + 16);
  if (totalEntries === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new Error('Unsupported PoB ZIP archive: ZIP64 archives are not supported.');
  }
  if (totalEntries > limits.maxEntries) {
    throw new Error(`PoB ZIP archive has too many entries (${totalEntries}).`);
  }
  const MAX_CENTRAL_DIR_BYTES = 16 * 1024 * 1024;
  if (cdSize > MAX_CENTRAL_DIR_BYTES) {
    throw new Error(`PoB ZIP central directory is too large (${cdSize} bytes).`);
  }
  if (cdOffset + cdSize > reader.size) {
    throw new Error('Invalid PoB ZIP archive: central directory lies outside the file.');
  }
  const cd = await reader.read(cdOffset, cdSize);

  const entries: CentralEntry[] = [];
  const seenLowerPaths = new Set<string>();
  let commitSha: string | undefined;
  let cursor = 0;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > cd.length || cd.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`Invalid ZIP central directory entry at offset ${cdOffset + cursor}.`);
    }
    const flags = cd.readUInt16LE(cursor + 8);
    const method = cd.readUInt16LE(cursor + 10);
    const crc32 = cd.readUInt32LE(cursor + 16);
    const compressedSize = cd.readUInt32LE(cursor + 20);
    const uncompressedSize = cd.readUInt32LE(cursor + 24);
    const nameLen = cd.readUInt16LE(cursor + 28);
    const extraLen = cd.readUInt16LE(cursor + 30);
    const commentLen = cd.readUInt16LE(cursor + 32);
    const localHeaderOffset = cd.readUInt32LE(cursor + 42);
    const rawName = cd.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    const normalizedRaw = rawName.replace(/\\/g, '/');
    if (normalizedRaw.split('/').includes('..') || normalizedRaw.startsWith('/') || /^[A-Za-z]:/.test(normalizedRaw)) {
      throw new Error(`Blocked unsafe ZIP entry path: "${rawName}".`);
    }

    let relPath = normalizedRaw;
    if (stripTop) {
      const slash = relPath.indexOf('/');
      if (slash >= 0) {
        if (!commitSha) {
          // GitHub zipball roots look like `Owner-Repo-<short sha>/`.
          const root = relPath.slice(0, slash);
          const m = root.match(/-([0-9a-f]{7,40})$/i);
          if (m) commitSha = m[1].toLowerCase();
        }
        relPath = relPath.slice(slash + 1);
      }
    }
    if (normalizedRaw.endsWith('/') || !isAllowedPobRuntimePath(relPath)) continue;
    if (flags & 0x1) {
      throw new Error(`Encrypted ZIP entries are not supported ("${rawName}").`);
    }
    if (method !== 0 && method !== 8) {
      throw new Error(`Unsupported ZIP compression method ${method} for "${rawName}".`);
    }
    if (uncompressedSize > limits.maxEntryBytes) {
      throw new Error(`ZIP entry "${rawName}" is too large (${uncompressedSize} bytes).`);
    }
    const maxCompressedBytes = Math.min(limits.maxTotalBytes, limits.maxEntryBytes * 2 + 1024);
    if (compressedSize > maxCompressedBytes) {
      throw new Error(`ZIP entry "${rawName}" compressed payload is too large (${compressedSize} bytes).`);
    }
    const lowerRel = relPath.toLowerCase();
    if (seenLowerPaths.has(lowerRel)) {
      throw new Error(`Duplicate or case-colliding ZIP entry "${relPath}" blocked.`);
    }
    seenLowerPaths.add(lowerRel);
    entries.push({ rawName, relPath, method, crc32, compressedSize, uncompressedSize, localHeaderOffset });
  }
  return { entries, commitSha };
}

async function readEntry(reader: ZipReader, entry: CentralEntry): Promise<Buffer> {
  const header = await reader.read(entry.localHeaderOffset, 30);
  if (header.length < 30 || header.readUInt32LE(0) !== 0x04034b50) {
    throw new Error(`Invalid ZIP local header for "${entry.rawName}".`);
  }
  const dataStart = entry.localHeaderOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
  if (dataStart + entry.compressedSize > reader.size) {
    throw new Error(`Truncated ZIP entry "${entry.rawName}".`);
  }
  const compressed = await reader.read(dataStart, entry.compressedSize);
  let content: Buffer;
  if (entry.method === 0) {
    content = Buffer.from(compressed);
  } else {
    try {
      // maxOutputLength stops a lying central directory from expanding past the declared size.
      content = await inflateRawAsync(compressed, { maxOutputLength: Math.max(1, entry.uncompressedSize) });
    } catch (err) {
      throw new Error(
        `Failed to inflate ZIP entry "${entry.rawName}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  if (content.length !== entry.uncompressedSize) {
    throw new Error(`ZIP entry "${entry.rawName}" size mismatch.`);
  }
  if (zipCrc32(content) !== entry.crc32) {
    throw new Error(`ZIP entry "${entry.rawName}" failed CRC-32 verification.`);
  }
  return content;
}

function parseTreeVersions(relPath: string, content: Buffer, acc: { tree: Set<string>; latest: string | null }): void {
  if (relPath.toLowerCase() === 'src/gameversions.lua') {
    const m = content.toString('utf8').match(/treeVersionList\s*=\s*\{([^}]+)\}/);
    if (m) {
      const list = [...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]);
      if (list.length > 0) acc.latest = list[list.length - 1];
    }
  }
  const treeMatch = relPath.match(/^src\/TreeData\/(\d+_\d+)\//i);
  if (treeMatch) acc.tree.add(treeMatch[1]);
}

async function extractFromReader(
  reader: ZipReader,
  destDir: string,
  options: ExtractPobRuntimeOptions,
): Promise<ExtractedPobRuntimeSummary> {
  const limits: PobZipLimits = { ...DEFAULT_POB_ZIP_LIMITS, ...options.limits };
  const { entries, commitSha } = await readCentralDirectory(reader, options.stripTopLevelDir ?? false, limits);
  const declaredTotal = entries.reduce((sum, e) => sum + e.uncompressedSize, 0);
  if (declaredTotal > limits.maxTotalBytes) {
    throw new Error(`PoB ZIP archive expands to ${declaredTotal} bytes (limit ${limits.maxTotalBytes}).`);
  }

  const resolvedRoot = path.resolve(destDir);
  await fs.promises.mkdir(resolvedRoot, { recursive: true });

  // Read manifest.xml first so every other file can be verified as it is written.
  const manifestEntry = entries.find((e) => e.relPath.toLowerCase() === 'manifest.xml');
  let manifest: ReturnType<typeof parsePobUpstreamManifest> | null = null;
  if (manifestEntry) {
    manifest = parsePobUpstreamManifest((await readEntry(reader, manifestEntry)).toString('utf8'));
  }
  if (options.requireManifestVersion !== undefined) {
    if (!manifest) throw new Error('Upstream archive is missing manifest.xml.');
    if (
      !manifest.version ||
      normalizePobVersion(manifest.version) !== normalizePobVersion(options.requireManifestVersion)
    ) {
      throw new Error(
        `Upstream manifest.xml version "${manifest.version ?? 'none'}" does not match release "${options.requireManifestVersion}".`,
      );
    }
    if (manifest.files.length === 0) {
      throw new Error('Upstream manifest.xml lists no verifiable files.');
    }
  }
  const expectedSha1 = new Map((manifest?.files ?? []).map((f) => [f.relPath.toLowerCase(), f.sha1]));
  const strictManifest = Boolean(manifest && options.requireManifestVersion !== undefined);

  const fileHashes: Array<{ relPath: string; sha256: string }> = [];
  const treeAcc = { tree: new Set<string>(), latest: null as string | null };
  const mismatched: string[] = [];
  const extractedLower = new Set<string>();
  let verified = 0;
  let totalBytes = 0;

  for (const entry of entries) {
    const lowerRel = entry.relPath.toLowerCase();
    const expected = expectedSha1.get(lowerRel);
    // When enforcing an upstream manifest.xml, only write files covered by the manifest (plus
    // manifest.xml / metadata.json) so unlisted tampered files can never be planted on disk.
    if (strictManifest && !expected && lowerRel !== 'manifest.xml' && lowerRel !== 'metadata.json') {
      continue;
    }
    const targetPath = path.resolve(resolvedRoot, entry.relPath);
    if (!targetPath.startsWith(`${resolvedRoot}${path.sep}`)) {
      throw new Error(`Blocked path traversal outside runtime directory: "${entry.relPath}".`);
    }
    const content = await readEntry(reader, entry);
    totalBytes += content.length;
    if (totalBytes > limits.maxTotalBytes) {
      throw new Error(`PoB ZIP archive exceeds ${limits.maxTotalBytes} extracted bytes.`);
    }
    if (expected) {
      if (matchesUpstreamSha1(content, expected)) verified++;
      else mismatched.push(entry.relPath);
    }
    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.promises.writeFile(targetPath, content);
    extractedLower.add(lowerRel);
    if (lowerRel !== 'metadata.json') {
      fileHashes.push({
        relPath: entry.relPath,
        sha256: crypto.createHash('sha256').update(content).digest('hex'),
      });
    }
    parseTreeVersions(entry.relPath, content, treeAcc);
  }

  let manifestCheck: PobManifestVerification | undefined;
  if (manifest) {
    const missingFiles = manifest.files
      .filter((f) => isAllowedPobRuntimePath(f.relPath) && !extractedLower.has(f.relPath.toLowerCase()))
      .map((f) => f.relPath);
    manifestCheck = {
      manifestVersion: manifest.version,
      verifiedFiles: verified,
      missingFiles,
      mismatchedFiles: mismatched,
    };
    if (
      options.requireManifestVersion !== undefined &&
      (verified === 0 || missingFiles.length > 0 || mismatched.length > 0)
    ) {
      const sample = [...mismatched.map((f) => `mismatch ${f}`), ...missingFiles.map((f) => `missing ${f}`)]
        .slice(0, 5)
        .join(', ');
      throw new Error(
        `Upstream manifest.xml verification failed (${mismatched.length} mismatched, ${missingFiles.length} missing): ${sample}`,
      );
    }
  }

  // Deterministic code-point order (localeCompare varies by OS locale and breaks lock hashes).
  fileHashes.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  const manifestHasher = crypto.createHash('sha256');
  for (const f of fileHashes) {
    manifestHasher.update(`${f.relPath}:${f.sha256}\n`);
  }
  const treeVersions = [...treeAcc.tree].sort();
  return {
    fileCount: fileHashes.length,
    manifestSha256: manifestHasher.digest('hex'),
    latestTreeVersion: treeAcc.latest ?? treeVersions[treeVersions.length - 1] ?? '1_0',
    treeVersions,
    commitSha,
    manifestCheck,
    totalBytes,
  };
}

/**
 * Extracts a ZIP archive on disk into `destDir` without loading it fully into memory.
 *
 * @param zipPath - Archive path.
 * @param destDir - Destination directory (created if missing).
 * @param options - Root stripping, size limits, and required manifest version.
 * @returns File-set hash, tree versions, commit SHA, and manifest verification.
 * @throws `Error` on malformed or oversized archives, traversal, CRC or manifest mismatches.
 */
export async function extractPobRuntimeZipFile(
  zipPath: string,
  destDir: string,
  options: ExtractPobRuntimeOptions = {},
): Promise<ExtractedPobRuntimeSummary> {
  const handle = await fs.promises.open(zipPath, 'r');
  try {
    const { size } = await handle.stat();
    return await extractFromReader(
      { size, read: (offset, length) => readExact(handle, offset, length) },
      destDir,
      options,
    );
  } finally {
    await handle.close();
  }
}

/**
 * Extracts an in-memory ZIP archive into `destDir` (tests and small archives).
 *
 * @param zipBuffer - Raw `.zip` bytes.
 * @param destDir - Destination directory (created if missing).
 * @param options - Root stripping, size limits, and required manifest version.
 * @returns File-set hash, tree versions, commit SHA, and manifest verification.
 * @throws `Error` on malformed or oversized archives, traversal, CRC or manifest mismatches.
 */
export async function extractPobRuntimeZip(
  zipBuffer: Buffer,
  destDir: string,
  options: ExtractPobRuntimeOptions = {},
): Promise<ExtractedPobRuntimeSummary> {
  return extractFromReader(bufferReader(zipBuffer), destDir, options);
}

/**
 * Computes the SHA-256 of a file by streaming it (no full read into memory).
 *
 * @param filePath - File to hash.
 * @returns Lower-case hex digest.
 */
export async function sha256File(filePath: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve());
  });
  return hash.digest('hex');
}
