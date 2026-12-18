/**
 * Cross-platform file I/O for Path of Exile 2's native in-game Build Planner (`BuildPlanner/*.build`).
 *
 * Writes `.build` JSON files atomically (temporary sibling file + Windows-safe retrying rename)
 * so the live PoE 2 client file watcher never observes a half-written JSON document, and sanitizes
 * all filenames against path traversal and Windows reserved device names.
 *
 * @module
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { POB_INGAME_BUILD_MAX_BYTES, sanitizeInGameBuildFilename } from '@poetoolkit/core';
import type { IPlatformPaths } from './interfaces.js';

const RETRYABLE_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'EEXIST']);

/** Result of writing one `.build` file into PoE 2's `BuildPlanner` folder. */
export interface BuildPlannerWriteResult {
  /** Final absolute file path written on disk. */
  filePath: string;
  /** Sanitized `.build` filename (basename only). */
  filename: string;
  /** UTF-8 byte size written. */
  bytesWritten: number;
}

/** Result of reading a `.build` JSON file from disk with size enforcement. */
export interface BuildPlannerReadResult {
  /** UTF-8 file contents. */
  content: string;
  /** Basename of the file read. */
  filename: string;
  /** File size in bytes. */
  sizeBytes: number;
}

/** Metadata of an existing `.build` file discovered in PoE 2's `BuildPlanner` folder. */
export interface BuildPlannerFileEntry {
  /** Basename of the `.build` file. */
  filename: string;
  /** Absolute path on disk. */
  filePath: string;
  /** Last modified timestamp in epoch milliseconds. */
  updatedAtMs: number;
  /** File size in bytes. */
  sizeBytes: number;
}

/**
 * Resolves the target PoE 2 `BuildPlanner` directory: uses `overrideDir` when explicitly configured,
 * otherwise falls back to {@link IPlatformPaths.getBuildPlannerDirectory}.
 *
 * @param paths - Platform path resolver.
 * @param overrideDir - Optional user-configured directory override from plugin settings.
 * @returns Resolved absolute directory path.
 */
export function resolveBuildPlannerDirectory(
  paths: Pick<IPlatformPaths, 'getBuildPlannerDirectory'>,
  overrideDir?: string,
): string {
  const trimmed = overrideDir?.trim();
  if (trimmed) {
    return path.resolve(trimmed);
  }
  return path.resolve(paths.getBuildPlannerDirectory());
}

async function renameAtomicWithRetry(src: string, dest: string, maxAttempts = 6): Promise<void> {
  let delayMs = 40;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await fs.promises.rename(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (attempt === maxAttempts || !code || !RETRYABLE_FS_CODES.has(code)) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      delayMs = Math.min(delayMs * 2, 400);
    }
  }
}

async function unlinkWithRetry(targetPath: string, maxAttempts = 6): Promise<boolean> {
  let delayMs = 40;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await fs.promises.unlink(targetPath);
      return true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return false;
      }
      if (attempt === maxAttempts || !code || !RETRYABLE_FS_CODES.has(code)) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      delayMs = Math.min(delayMs * 2, 400);
    }
  }
  return false;
}

/**
 * Atomically writes a `.build` JSON file inside `targetDir` using a hidden temporary sibling file
 * and retrying rename so PoE 2's live file watcher never reads a truncated JSON file.
 *
 * Rejects path traversal attempts by sanitizing `rawFilename` and verifying that the final
 * destination resolves strictly inside `targetDir`.
 *
 * @param targetDir - Target `BuildPlanner` directory (created recursively if absent).
 * @param rawFilename - Build or stage display name / `.build` filename to sanitize.
 * @param jsonContent - Valid UTF-8 `.build` JSON content.
 * @returns Written file metadata.
 * @throws `Error` when the payload exceeds {@link POB_INGAME_BUILD_MAX_BYTES} or filesystem I/O fails.
 */
export async function writeInGameBuildFileAtomic(
  targetDir: string,
  rawFilename: string,
  jsonContent: string,
): Promise<BuildPlannerWriteResult> {
  const bytes = Buffer.from(jsonContent, 'utf8');
  if (bytes.byteLength > POB_INGAME_BUILD_MAX_BYTES) {
    throw new Error(
      `Refusing to write .build file exceeding ${POB_INGAME_BUILD_MAX_BYTES} bytes (${bytes.byteLength} bytes).`,
    );
  }

  const resolvedDir = path.resolve(targetDir);
  const filename = sanitizeInGameBuildFilename(rawFilename);
  const destPath = path.resolve(resolvedDir, filename);

  if (!destPath.startsWith(`${resolvedDir}${path.sep}`)) {
    throw new Error(`Blocked unsafe .build output path "${rawFilename}".`);
  }

  await fs.promises.mkdir(resolvedDir, { recursive: true });

  const suffix = `${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
  const tmpPath = path.join(resolvedDir, `.${filename}.${suffix}.tmp`);
  try {
    await fs.promises.writeFile(tmpPath, bytes);
    await renameAtomicWithRetry(tmpPath, destPath);
    return {
      filePath: destPath,
      filename,
      bytesWritten: bytes.byteLength,
    };
  } catch (err) {
    await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

/**
 * Reads a `.build` file from disk while enforcing a strict maximum byte cap before allocation.
 *
 * @param filePath - Path to the `.build` file to read.
 * @param maxBytes - Maximum accepted file size in bytes (defaults to {@link POB_INGAME_BUILD_MAX_BYTES}).
 * @returns UTF-8 contents, basename, and byte size.
 * @throws `Error` when the file is missing, unreadable, or exceeds `maxBytes`.
 */
export async function readInGameBuildFile(
  filePath: string,
  maxBytes = POB_INGAME_BUILD_MAX_BYTES,
): Promise<BuildPlannerReadResult> {
  const stat = await fs.promises.stat(filePath);
  if (!stat.isFile()) {
    throw new Error('Selected .build path is not a regular file.');
  }
  if (stat.size > maxBytes) {
    throw new Error(`In-game .build file is too large (${stat.size} bytes; limit ${maxBytes} bytes).`);
  }
  const buf = await fs.promises.readFile(filePath);
  if (buf.byteLength > maxBytes) {
    throw new Error(`In-game .build file is too large (${buf.byteLength} bytes; limit ${maxBytes} bytes).`);
  }
  return {
    content: buf.toString('utf8'),
    filename: path.basename(filePath),
    sizeBytes: buf.byteLength,
  };
}

/**
 * Lists `.build` files currently present inside PoE 2's `BuildPlanner` folder, sorted newest first.
 *
 * @param targetDir - Directory to scan.
 * @returns Metadata for each `.build` file, or an empty array when the directory does not exist.
 */
export async function listInGameBuildFiles(targetDir: string): Promise<BuildPlannerFileEntry[]> {
  const resolvedDir = path.resolve(targetDir);
  let names: string[];
  try {
    names = await fs.promises.readdir(resolvedDir);
  } catch {
    return [];
  }

  const out: BuildPlannerFileEntry[] = [];
  for (const name of names) {
    if (!name.toLowerCase().endsWith('.build') || name.startsWith('.')) continue;
    const filePath = path.join(resolvedDir, name);
    try {
      const stat = await fs.promises.stat(filePath);
      if (stat.isFile()) {
        out.push({
          filename: name,
          filePath,
          updatedAtMs: stat.mtimeMs,
          sizeBytes: stat.size,
        });
      }
    } catch {
      // Skip transient or unreadable entries
    }
  }
  out.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  return out;
}

/**
 * Deletes a single `.build` file inside `targetDir`, safely sanitizing `rawFilename` and refusing
 * to touch directories or paths outside `targetDir`.
 *
 * Retries transient Windows file-lock errors (`EPERM`, `EBUSY`, `EACCES`) that can occur when
 * PoE 2's live `BuildPlanner` watcher briefly reads the file. Missing files return `false`.
 *
 * @param targetDir - Target `BuildPlanner` directory.
 * @param rawFilename - Build/stage name or `.build` basename to remove.
 * @returns `true` if a regular `.build` file was deleted, or `false` if it did not exist (or was a directory).
 * @throws `Error` when `rawFilename` resolves outside `targetDir` or a non-retryable I/O error occurs.
 */
export async function deleteInGameBuildFile(
  targetDir: string,
  rawFilename: string,
): Promise<boolean> {
  const resolvedDir = path.resolve(targetDir);
  const filename = sanitizeInGameBuildFilename(rawFilename);
  const destPath = path.resolve(resolvedDir, filename);

  if (!destPath.startsWith(`${resolvedDir}${path.sep}`)) {
    throw new Error(`Blocked unsafe .build delete path "${rawFilename}".`);
  }

  let stat: fs.Stats;
  try {
    stat = await fs.promises.lstat(destPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return false;
    }
    throw err;
  }

  if (!stat.isFile()) {
    return false;
  }

  return unlinkWithRetry(destPath);
}
