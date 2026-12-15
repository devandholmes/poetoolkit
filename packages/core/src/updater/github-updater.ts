/**
 * GitHub Releases update checks: semver comparison, platform asset selection, and SHA-256
 * checksum parsing. Downloading and installing live in the desktop app's `updater.ts`.
 *
 * @module
 */
import type { FetchLike } from '../market/poe-ninja.js';

/** Stage of the auto-update flow shown in Settings and the HUD pill. */
export type UpdateStatusKind =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'update-available'
  | 'downloading'
  | 'ready-to-install'
  | 'error';

/** One downloadable asset of a GitHub release (field names as returned by the GitHub API). */
export interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

/** Auto-updater state, broadcast to the renderer on `event:updateStatus`. */
export interface UpdateState {
  status: UpdateStatusKind;
  currentVersion: string;
  latestVersion?: string;
  githubRepo: string;
  releaseUrl?: string;
  releaseNotes?: string;
  publishedAt?: string;
  assetName?: string;
  assetUrl?: string;
  assetSizeBytes?: number;
  expectedSha256?: string;
  downloadPercent?: number;
  downloadedPath?: string;
  checkedAtMs?: number;
  detail?: string;
  error?: string;
}

/** Numeric parts of a semantic version, as returned by {@link parseSemver}. */
export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

/**
 * Parses a semver tag like `v0.2.1` or `1.0.0-beta.2` into structured numeric parts.
 */
export function parseSemver(raw: string): ParsedSemver | null {
  const match = raw.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  };
}

/**
 * Compares two semantic version strings.
 * Returns `1` if `a > b`, `-1` if `a < b`, or `0` if equal/unparseable.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  // Release build (`1.0.0`) ranks newer than prerelease (`1.0.0-beta.1`)
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  if (pa.prerelease && pb.prerelease && pa.prerelease !== pb.prerelease) {
    return pa.prerelease > pb.prerelease ? 1 : -1;
  }

  return 0;
}

/**
 * Parses standard `SHA256SUMS.txt` content (`<64-char-hex>  <filename>`) into a map.
 */
export function parseSha256Sums(text: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (match) {
      map[match[2].trim().toLowerCase()] = match[1].toLowerCase();
    }
  }
  return map;
}

/**
 * Selects the best standalone installer/binary asset from a GitHub Release for the current OS & CPU arch.
 */
export function selectReleaseAssetForPlatform(
  assets: GitHubReleaseAsset[],
  platform: string,
  arch = 'x64',
): GitHubReleaseAsset | null {
  const cleanAssets = assets.filter(
    (a) => a?.name && a?.browser_download_url && !a.name.toLowerCase().endsWith('.txt'),
  );
  if (cleanAssets.length === 0) return null;

  const lowerArch = arch.toLowerCase();

  if (platform === 'win32') {
    const exeAssets = cleanAssets.filter((a) => a.name.toLowerCase().endsWith('.exe'));
    const setup = exeAssets.find((a) => /setup|installer/i.test(a.name));
    if (setup) return setup;
    return exeAssets[0] ?? null;
  }

  if (platform === 'darwin') {
    const macAssets = cleanAssets.filter((a) => /\.(dmg|zip)$/i.test(a.name));
    const archMatch = macAssets.find(
      (a) => a.name.toLowerCase().includes(lowerArch) && a.name.toLowerCase().endsWith('.dmg'),
    );
    if (archMatch) return archMatch;
    return macAssets.find((a) => a.name.toLowerCase().endsWith('.dmg')) ?? macAssets[0] ?? null;
  }

  if (platform === 'linux') {
    const appImage = cleanAssets.find((a) => a.name.toLowerCase().endsWith('.appimage'));
    if (appImage) return appImage;
    return cleanAssets.find((a) => a.name.toLowerCase().endsWith('.tar.gz')) ?? null;
  }

  return null;
}

/**
 * Pure GitHub Releases client checking `api.github.com/repos/<owner>/<repo>/releases/latest`
 * and resolving platform-matched binaries + optional SHA-256 verification checksums.
 */
export class GitHubReleaseUpdater {
  /** @param fetcher - HTTP client used for GitHub API requests. */
  constructor(private readonly fetcher: FetchLike) {}

  /**
   * Checks the latest GitHub release of `githubRepo` against `currentVersion` and picks the asset
   * for this platform/architecture (plus its SHA-256 from `SHA256SUMS.txt` when published).
   *
   * Never throws: network and validation failures are returned as `status: 'error'`.
   *
   * @param options - Running version, `owner/repo` slug, `process.platform`, and optional `process.arch`.
   * @returns The resulting update state.
   */
  async checkForUpdates(options: {
    currentVersion: string;
    githubRepo: string;
    platform: string;
    arch?: string;
  }): Promise<UpdateState> {
    const repo = options.githubRepo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
    const checkedAtMs = Date.now();

    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
      return {
        status: 'error',
        currentVersion: options.currentVersion,
        githubRepo: repo,
        checkedAtMs,
        error: 'Invalid GitHub repository format. Expected "owner/repo".',
      };
    }

    const url = `https://api.github.com/repos/${repo}/releases/latest`;
    try {
      const res = await this.fetcher(url, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `poetoolkit/${options.currentVersion}`,
        },
      });

      if (res.status === 404) {
        return {
          status: 'up-to-date',
          currentVersion: options.currentVersion,
          latestVersion: options.currentVersion,
          githubRepo: repo,
          checkedAtMs,
          detail: 'No published GitHub Releases found yet for this repository.',
        };
      }

      if (!res.ok) {
        return {
          status: 'error',
          currentVersion: options.currentVersion,
          githubRepo: repo,
          checkedAtMs,
          error: `GitHub Releases API returned HTTP ${res.status}.`,
        };
      }

      const json = (await res.json()) as {
        tag_name?: string;
        html_url?: string;
        body?: string;
        published_at?: string;
        assets?: GitHubReleaseAsset[];
      };

      const latestTag = (json.tag_name ?? '').trim();
      const latestClean = latestTag.replace(/^v/i, '');
      const isNewer = latestClean ? compareSemver(latestClean, options.currentVersion) > 0 : false;

      if (!isNewer) {
        return {
          status: 'up-to-date',
          currentVersion: options.currentVersion,
          latestVersion: latestClean || options.currentVersion,
          githubRepo: repo,
          releaseUrl: json.html_url,
          publishedAt: json.published_at,
          checkedAtMs,
          detail: `You are running the latest version (v${options.currentVersion}).`,
        };
      }

      const assets = Array.isArray(json.assets) ? json.assets : [];
      const selectedAsset = selectReleaseAssetForPlatform(assets, options.platform, options.arch);

      let expectedSha256: string | undefined;
      const checksumAsset = assets.find((a) => /sha256sums/i.test(a.name));
      if (selectedAsset && checksumAsset?.browser_download_url) {
        try {
          const sumRes = await this.fetcher(checksumAsset.browser_download_url, {
            headers: { 'User-Agent': `poetoolkit/${options.currentVersion}` },
          });
          if (sumRes.ok) {
            const sums = parseSha256Sums(await sumRes.text());
            expectedSha256 = sums[selectedAsset.name.toLowerCase()];
          }
        } catch {
          // Optional checksum lookup failure is non-fatal
        }
      }

      return {
        status: 'update-available',
        currentVersion: options.currentVersion,
        latestVersion: latestClean,
        githubRepo: repo,
        releaseUrl: json.html_url,
        releaseNotes: (json.body ?? '').trim().slice(0, 1200) || undefined,
        publishedAt: json.published_at,
        assetName: selectedAsset?.name,
        assetUrl: selectedAsset?.browser_download_url,
        assetSizeBytes: selectedAsset?.size,
        expectedSha256,
        checkedAtMs,
        detail: `New release v${latestClean} is available.`,
      };
    } catch (err) {
      return {
        status: 'error',
        currentVersion: options.currentVersion,
        githubRepo: repo,
        checkedAtMs,
        error: err instanceof Error ? err.message : 'Unable to reach GitHub Releases.',
      };
    }
  }
}
