/**
 * Which upstream `PathOfBuilding-PoE2` files make up a headless PoEToolkit runtime, and how to read
 * the upstream `manifest.xml` that lists every file with its SHA-1.
 *
 * Shared by the desktop runtime extractor and `scripts/sync-pob-fallback.mjs`, so the bundled
 * offline snapshot and auto-updated runtimes always contain the same file set.
 *
 * @module
 */

/** File extensions kept from an upstream release archive. */
export const POB_RUNTIME_ALLOWED_EXTENSIONS: readonly string[] = ['.lua', '.json', '.xml', '.md', '.txt', '.webp'];

/**
 * Returns `true` for passive tree artwork sheets (`src/TreeData/<version>/*.webp`): node icons,
 * frames, ascendancy portraits, group backgrounds, and mastery art referenced by the tree data's
 * `spriteCoords`. Older tree versions ship DDS textures instead, which are not kept.
 *
 * @param relPath - Repository-relative path (`/`-separated).
 * @returns Whether the file is a tree artwork sheet.
 */
export function isPobTreeArtPath(relPath: string): boolean {
  return /^src\/treedata\/[^/]+\/[^/]+\.webp$/.test(relPath.replace(/\\/g, '/').toLowerCase());
}

function extensionOf(lowerPath: string): string {
  const slash = lowerPath.lastIndexOf('/');
  const dot = lowerPath.lastIndexOf('.');
  return dot > slash ? lowerPath.slice(dot) : '';
}

/**
 * Returns `true` when `relPath` (relative to the repository root, `/`-separated) belongs to the
 * headless runtime set: top-level `src/*.lua`, `src/Modules|Classes|Data/`, `src/TreeData/` Lua and
 * WebP artwork sheets, `runtime/lua/`, and `manifest.xml` / license / metadata files. Rejects
 * traversal and absolute paths.
 *
 * @param relPath - Archive entry path after stripping any GitHub zipball root folder.
 * @returns Whether the file should be extracted.
 */
export function isAllowedPobRuntimePath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.startsWith('/')) return false;
  if (/^[A-Za-z]:/.test(normalized) || normalized.includes(':')) return false;

  const lower = normalized.toLowerCase();
  const ext = extensionOf(lower);
  if (!POB_RUNTIME_ALLOWED_EXTENSIONS.includes(ext)) return false;

  if (lower === 'manifest.xml' || lower === 'license.md' || lower === 'license' || lower === 'metadata.json') {
    return true;
  }
  if (/^src\/[^/]+\.lua$/.test(lower)) return true;
  if (lower.startsWith('src/modules/')) return true;
  if (lower.startsWith('src/classes/')) return true;
  if (lower.startsWith('src/data/')) return true;
  if (lower.startsWith('src/treedata/')) return ext === '.lua' || isPobTreeArtPath(lower);
  if (lower.startsWith('runtime/lua/')) return true;
  return false;
}

/** One file listed in an upstream `manifest.xml`. */
export interface PobUpstreamManifestFile {
  /** Repository-relative path (`src/Modules/Main.lua`). */
  relPath: string;
  /** Upstream SHA-1 (hex) of the file with CRLF line endings, as upstream PoB computes it. */
  sha1: string;
}

/** Parsed upstream `manifest.xml`. */
export interface PobUpstreamManifest {
  /** `<Version number="...">`, or `null` when absent. */
  version: string | null;
  /** Every `<File>` entry whose `part` maps to a known repository folder. */
  files: PobUpstreamManifestFile[];
}

const MANIFEST_PART_PREFIX_FALLBACK: Record<string, string> = {
  default: '',
  program: 'src/',
  tree: 'src/',
  runtime: 'runtime/',
};

/**
 * Parses an upstream `PathOfBuilding-PoE2` `manifest.xml` (the file upstream's own updater uses):
 * the release version and each file's repository path and SHA-1.
 *
 * Folder prefixes come from each `<Source part=... url=".../{branch}/<prefix>">`, falling back to the
 * known upstream layout.
 *
 * @param xml - Raw `manifest.xml` text.
 * @returns The parsed version and files.
 */
export function parsePobUpstreamManifest(xml: string): PobUpstreamManifest {
  const version = xml.match(/<Version\s+number="([^"]+)"/)?.[1] ?? null;
  const prefixes: Record<string, string> = { ...MANIFEST_PART_PREFIX_FALLBACK };
  for (const m of xml.matchAll(/<Source\s+([^>]*?)\/?>/g)) {
    const attrs = m[1];
    const part = attrs.match(/\bpart="([^"]+)"/)?.[1];
    const url = attrs.match(/\burl="([^"]+)"/)?.[1];
    if (!part || !url) continue;
    const after = url.split('{branch}/')[1];
    if (after !== undefined) prefixes[part] = after;
  }
  const files: PobUpstreamManifestFile[] = [];
  for (const m of xml.matchAll(/<File\s+([^>]*?)\/?>/g)) {
    const attrs = m[1];
    const name = attrs.match(/\bname="([^"]+)"/)?.[1];
    const part = attrs.match(/\bpart="([^"]+)"/)?.[1] ?? 'default';
    const sha1 = attrs.match(/\bsha1="([0-9a-fA-F]{40})"/)?.[1];
    const prefix = prefixes[part];
    if (!name || !sha1 || prefix === undefined) continue;
    files.push({ relPath: `${prefix}${name}`, sha1: sha1.toLowerCase() });
  }
  return { version, files };
}

/**
 * Normalizes a release tag or version string for comparison (`v0.26.0` → `0.26.0`).
 *
 * @param version - Tag or version text.
 * @returns Lower-cased version without a leading `v`.
 */
export function normalizePobVersion(version: string): string {
  return version.trim().replace(/^v/i, '').toLowerCase();
}
