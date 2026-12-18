/**
 * Upstream `PathOfBuildingCommunity/PathOfBuilding-PoE2` runtime manager & auto-updater:
 *
 * - Extracts the bundled offline fallback (`resources/pob-fallback.zip`) on first launch.
 * - Checks GitHub Releases with conditional requests (`If-None-Match`), request timeouts, and
 *   rate-limit awareness.
 * - Streams release zipballs to disk (stall timeout, byte cap, final-host allowlist), extracts
 *   them asynchronously into `<userData>/pob-runtime/.staging-<version>-<ts>/`, verifies every file
 *   against upstream `manifest.xml` SHA-1s, runs an isolated headless smoke probe, and swaps the
 *   result into `<userData>/pob-runtime/<version>/` with Windows-safe retrying renames.
 * - Runs one update operation at a time; tracks versions, hashes, and commit SHAs in SQLite
 *   `pob_runtime_versions` with 1-click rollback that reverts when the target fails to start.
 *
 * @module
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  compareSemver,
  normalizePobVersion,
  POB_UPSTREAM_GITHUB_REPO,
  POETOOLKIT_USER_AGENT,
  summarizePobTreeArtReport,
  type PobTreeArtReport,
  type FetchLike,
  type FetchResponseLike,
  type PobRuntimeReleaseInfo,
  type PobRuntimeStatus,
  type PobRuntimeVersionRecord,
} from '@poetoolkit/core';
import type { LocalSqliteStore } from '@poetoolkit/native-os';
import type { IPobLuaEngine } from './pob-engine.js';
import { extractPobRuntimeZipFile, sha256File } from './zip-extract.js';

const ALLOWED_GITHUB_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'codeload.github.com',
]);

/** `kv_state` key holding the last release metadata and its ETag. */
const RELEASE_CACHE_KEY = 'plugin:pob:runtime:release';
const METADATA_TIMEOUT_MS = 15_000;
const DOWNLOAD_STALL_TIMEOUT_MS = 30_000;
const MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024;
const FALLBACK_RETRY_AFTER_MS = 60_000;
const PROGRESS_EMIT_INTERVAL_MS = 250;

/** Returns `true` strictly for official HTTPS GitHub release/archive hosts. */
export function isAllowedUpstreamGithubUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      (ALLOWED_GITHUB_HOSTS.has(parsed.hostname) ||
        parsed.hostname.endsWith('.githubusercontent.com'))
    );
  } catch {
    return false;
  }
}

/** Resolves the bundled offline fallback zip (`resources/pob-fallback.zip`) in dev or packaged app. */
export function resolveBundledFallbackZipPath(): { zipPath: string; metaPath: string } | null {
  const candidates = [
    path.resolve(process.resourcesPath ?? '', 'pob-fallback', 'pob-fallback.zip'),
    path.resolve(process.resourcesPath ?? '', 'pob-fallback.zip'),
    path.resolve(__dirname, '../../../resources/pob-fallback.zip'),
    path.resolve(__dirname, '../../../../resources/pob-fallback.zip'),
    path.resolve(process.cwd(), 'resources/pob-fallback.zip'),
    path.resolve(process.cwd(), '../../resources/pob-fallback.zip'),
  ];
  for (const zipPath of candidates) {
    if (zipPath && fs.existsSync(zipPath)) {
      const metaPath = path.join(path.dirname(zipPath), 'pob-fallback-meta.json');
      return { zipPath, metaPath };
    }
  }
  return null;
}

const RETRYABLE_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY', 'EEXIST']);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Renames `from` to `to`, retrying transient Windows errors (antivirus or indexer handles on
 * freshly written files surface as `EPERM` / `EBUSY` / `EACCES`).
 *
 * @param from - Existing path.
 * @param to - New path (must not exist).
 * @param attempts - Maximum attempts (exponential backoff from 50 ms, capped at 1 s).
 */
export async function renameWithRetry(from: string, to: string, attempts = 10): Promise<void> {
  let delay = 50;
  for (let attempt = 1; ; attempt++) {
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (attempt >= attempts || !RETRYABLE_FS_CODES.has(code)) throw err;
      await sleep(delay);
      delay = Math.min(delay * 2, 1000);
    }
  }
}

async function removeDirWithRetry(dir: string): Promise<boolean> {
  try {
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    return true;
  } catch {
    return false;
  }
}

function isSemverLike(version: string): boolean {
  return /^\d+\.\d+\.\d+/.test(version);
}

function artReportKey(runtimeVersion: string, treeVersion: string): string {
  return `plugin:pob:artReport:${runtimeVersion}:${treeVersion}`;
}

interface BundleMeta {
  version: string;
  tagName: string;
  bundledZipSha256?: string;
}

interface CachedReleaseCheck {
  repo: string;
  etag: string | null;
  release: PobRuntimeReleaseInfo;
}

/** Options for {@link PobRuntimeUpdater.installLatestUpdate} and {@link PobRuntimeUpdater.rollbackToVersion}. */
export interface PobRuntimeActivationOptions {
  /**
   * Called right before the live worker is (re)started on the new runtime; return `false` (e.g.
   * the plugin was disabled meanwhile) to record the activation without starting a worker.
   */
  canStartWorker?: () => boolean;
  /**
   * `true` for background (automatic) installs: releases rejected earlier are skipped. A manual
   * install clears the rejection and retries.
   */
  automatic?: boolean;
}

/** A failure that would repeat on retry because the release itself is bad (remembered). */
class ReleaseRejectedError extends Error {}

/** A release (or installed runtime) that failed verification or failed to start. */
export interface PobRejectedRelease {
  /** Runtime version. */
  version: string;
  /** Why it was rejected. */
  reason: string;
  /** When it was rejected (epoch ms). */
  atMs: number;
}

function rejectedKey(version: string): string {
  return `plugin:pob:runtime:rejected:${version}`;
}

/**
 * Manages the `<userData>/pob-runtime/` directory, bundled offline fallback, GitHub release
 * checks, manifest verification, headless smoke-check gate, atomic activation, and rollback.
 *
 * Update operations (check, install, rollback, fallback extraction) run strictly one at a time; a
 * duplicate request of the operation already running shares its result.
 */
export class PobRuntimeUpdater {
  private readonly runtimeBaseDir: string;
  private latestRelease: PobRuntimeReleaseInfo | null = null;
  private status: PobRuntimeStatus;
  private opTail: Promise<unknown> = Promise.resolve();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private fallbackFailedAtMs = 0;

  constructor(
    private readonly userDataDir: string,
    private readonly localDb: LocalSqliteStore,
    private readonly fetcher: FetchLike,
    private readonly engine: IPobLuaEngine,
    private readonly getUpstreamRepo: () => string,
    private readonly onStatusChange: (status: PobRuntimeStatus) => void,
    private readonly bundledFallbackOverride?: { zipPath: string; metaPath?: string } | null,
  ) {
    this.runtimeBaseDir = path.resolve(this.userDataDir, 'pob-runtime');
    this.status = this.buildStatus({
      updateStatus: 'idle',
      artReport: this.storedArtSummary(this.localDb.getActivePobRuntimeVersion()),
    });
  }

  /** Returns the latest runtime & updater status snapshot. */
  getStatus(): PobRuntimeStatus {
    return this.buildStatus({});
  }

  /**
   * Stores a passive tree artwork drift report (full report in `kv_state`, summary in the runtime
   * status) so Settings, logs, and agents can see what upstream changed.
   *
   * @param report - Report from `buildPobTreeArtReport`.
   */
  recordArtReport(report: PobTreeArtReport): void {
    this.localDb.setJson(artReportKey(report.runtimeVersion, report.treeVersion), report);
    const active = this.localDb.getActivePobRuntimeVersion();
    if (!active || active.version === report.runtimeVersion) {
      this.emitStatus({ artReport: summarizePobTreeArtReport(report) });
    }
  }

  /**
   * Returns the stored artwork drift report of a runtime and tree version.
   *
   * @param runtimeVersion - Runtime version.
   * @param treeVersion - Tree version.
   * @returns The report, or `null` when none has been recorded.
   */
  getArtReport(runtimeVersion: string, treeVersion: string): PobTreeArtReport | null {
    return this.localDb.getJson<PobTreeArtReport>(artReportKey(runtimeVersion, treeVersion));
  }

  private storedArtSummary(rec: PobRuntimeVersionRecord | null): PobRuntimeStatus['artReport'] {
    const report = rec ? this.getArtReport(rec.version, rec.treeVersion) : null;
    return report ? summarizePobTreeArtReport(report) : undefined;
  }

  /** Returns the active runtime record when its files are on disk (no extraction, no I/O beyond a stat). */
  getActiveRuntimeRecord(): PobRuntimeVersionRecord | null {
    const active = this.localDb.getActivePobRuntimeVersion();
    return active && this.hasLaunchScript(active) ? active : null;
  }

  /**
   * Ensures at least one usable runtime directory exists on disk, extracting the bundled offline
   * fallback archive (asynchronously, off the Main thread's critical path) if no verified runtime
   * is installed yet. A failed extraction is not retried for a minute.
   *
   * @returns The active {@link PobRuntimeVersionRecord}, or `null` if neither installed nor bundled runtime exists.
   */
  async ensureActiveRuntimeInstalled(): Promise<PobRuntimeVersionRecord | null> {
    const active = this.getActiveRuntimeRecord();
    if (active) return active;

    const installed = this.localDb.listPobRuntimeVersions();
    const surviving = installed.find(
      (v) => v.smokePassed && this.hasLaunchScript(v) && !this.getRejectedRelease(v.version),
    );
    if (surviving) {
      this.localDb.setActivePobRuntimeVersion(surviving.version);
      this.emitStatus({ detail: `Recovered PoB runtime v${surviving.version}` });
      return { ...surviving, isActive: true };
    }

    if (Date.now() - this.fallbackFailedAtMs < FALLBACK_RETRY_AFTER_MS) return null;
    return this.runExclusive('fallback', () => this.extractBundledFallback());
  }

  /**
   * Removes leftovers of interrupted operations (`.staging-*`, `.trash-*`, `.downloads/`). Call
   * once at startup before any update operation runs. Serialized through the operation queue so
   * it never deletes an in-flight staging directory.
   */
  async sweepStaleWorkDirs(): Promise<void> {
    return this.runExclusive('sweep', async () => {
      let entries: string[];
      try {
        entries = await fs.promises.readdir(this.runtimeBaseDir);
      } catch {
        return;
      }
      await Promise.all(
        entries
          .filter((name) => name.startsWith('.staging-') || name.startsWith('.trash-') || name === '.downloads')
          .map((name) => removeDirWithRetry(path.join(this.runtimeBaseDir, name))),
      );
    });
  }

  /**
   * Checks GitHub Releases for a newer tagged release of `PathOfBuildingCommunity/PathOfBuilding-PoE2`.
   * Sends `If-None-Match` with the previous ETag, so unchanged results do not count against the
   * GitHub rate limit; a rate-limited response reports when the next check may run.
   */
  async checkForUpdates(): Promise<PobRuntimeStatus> {
    return this.runExclusive('check', () => this.doCheckForUpdates());
  }

  /**
   * Downloads the latest upstream release, verifies it against its `manifest.xml`, runs an isolated
   * headless smoke calculation, and swaps it into `<userData>/pob-runtime/<version>/`. A release
   * that is already installed and verified is simply re-activated.
   */
  async installLatestUpdate(options: PobRuntimeActivationOptions = {}): Promise<PobRuntimeStatus> {
    return this.runExclusive('install', () => this.doInstallLatestUpdate(options));
  }

  /**
   * Switches the active PoB runtime to another installed version (rollback or version pin) and
   * reloads the live worker; reverts to the previous version when the target fails to start.
   */
  async rollbackToVersion(version: string, options: PobRuntimeActivationOptions = {}): Promise<PobRuntimeStatus> {
    return this.runExclusive(`rollback:${version}`, () => this.doRollback(version, options));
  }

  // ======================== OPERATIONS ========================

  private runExclusive<T>(key: string, op: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const run = this.opTail.then(op, op);
    const tracked = run.finally(() => {
      if (this.inFlight.get(key) === tracked) this.inFlight.delete(key);
    });
    this.inFlight.set(key, tracked);
    this.opTail = tracked.catch(() => undefined);
    return tracked;
  }

  private hasLaunchScript(rec: PobRuntimeVersionRecord): boolean {
    return fs.existsSync(path.join(rec.installPath, 'src', 'Launch.lua'));
  }

  private resolveBundle(): { zipPath: string; metaPath?: string } | null {
    const bundled =
      this.bundledFallbackOverride !== undefined
        ? this.bundledFallbackOverride
        : resolveBundledFallbackZipPath();
    return bundled && fs.existsSync(bundled.zipPath) ? bundled : null;
  }

  private async readBundleMeta(bundled: { metaPath?: string }): Promise<BundleMeta> {
    const out: BundleMeta = { version: 'bundled', tagName: 'bundled' };
    if (bundled.metaPath && fs.existsSync(bundled.metaPath)) {
      try {
        const meta = JSON.parse(await fs.promises.readFile(bundled.metaPath, 'utf8')) as {
          version?: string;
          tagName?: string;
          bundledZipSha256?: string;
        };
        if (meta.version) out.version = meta.version;
        if (meta.tagName) out.tagName = meta.tagName;
        if (meta.bundledZipSha256) out.bundledZipSha256 = meta.bundledZipSha256.toLowerCase();
      } catch {
        // Non-fatal; proceed with zip extraction
      }
    }
    return out;
  }

  /**
   * Re-extracts the bundled snapshot when the app ships a bundle that differs from the bundled
   * runtime on disk (an app update with a newer or richer snapshot, e.g. one that adds tree
   * artwork). A newer bundle becomes active only when it is newer than the active runtime; a
   * refreshed bundle of the same version keeps its current activation.
   *
   * @param options - `allowActivateNewer: false` keeps the active runtime (e.g. pinned) and only
   *   extracts a newer bundle.
   * @returns `true` when the bundled runtime on disk changed.
   */
  async refreshBundledFallback(options: { allowActivateNewer?: boolean } = {}): Promise<boolean> {
    const bundled = this.resolveBundle();
    if (!bundled) return false;
    const meta = await this.readBundleMeta(bundled);
    const bundleSha = meta.bundledZipSha256 ?? (await sha256File(bundled.zipPath));
    const sameVersion = this.localDb.listPobRuntimeVersions().find((v) => v.version === meta.version);
    if (
      sameVersion &&
      this.hasLaunchScript(sameVersion) &&
      (!sameVersion.isBundled || sameVersion.archiveSha256.toLowerCase() === bundleSha)
    ) {
      // Installed from GitHub already, or this exact bundle is already extracted.
      return false;
    }
    const active = this.getActiveRuntimeRecord();
    const newerThanActive =
      !active ||
      (isSemverLike(meta.version) &&
        (!isSemverLike(active.version) || compareSemver(meta.version, active.version) > 0));
    if (!sameVersion && !newerThanActive) return false;
    // A pinned runtime stays active: a newer bundle is still extracted (ready to switch to).
    const activate = sameVersion
      ? sameVersion.isActive || !active
      : newerThanActive && (!active || (options.allowActivateNewer ?? true));
    const rec = await this.runExclusive('fallback', () => this.installBundle(bundled, { activate }));
    return rec !== null;
  }

  private async extractBundledFallback(): Promise<PobRuntimeVersionRecord | null> {
    const already = this.getActiveRuntimeRecord();
    if (already) return already;
    const bundled = this.resolveBundle();
    return bundled ? this.installBundle(bundled, { activate: true }) : null;
  }

  private async installBundle(
    bundled: { zipPath: string; metaPath?: string },
    options: { activate: boolean },
  ): Promise<PobRuntimeVersionRecord | null> {
    const { version, tagName, bundledZipSha256: expectedZipSha } = await this.readBundleMeta(bundled);
    const actualSha = await sha256File(bundled.zipPath);
    if (expectedZipSha && actualSha.toLowerCase() !== expectedZipSha.toLowerCase()) {
      this.fallbackFailedAtMs = Date.now();
      this.emitStatus({
        updateStatus: 'error',
        error: 'Bundled PoB fallback archive failed SHA-256 integrity verification.',
      });
      return null;
    }

    const safeFolder = version.replace(/[^A-Za-z0-9._-]/g, '_');
    const targetDir = path.resolve(this.runtimeBaseDir, safeFolder);
    const stagingDir = path.resolve(this.runtimeBaseDir, `.staging-bundled-${Date.now()}`);
    await fs.promises.mkdir(this.runtimeBaseDir, { recursive: true });

    try {
      const extracted = await extractPobRuntimeZipFile(bundled.zipPath, stagingDir, {
        stripTopLevelDir: false,
        requireManifestVersion: isSemverLike(version) ? version : undefined,
      });
      const check = extracted.manifestCheck;
      if (check) {
        const versionMismatch =
          isSemverLike(version) &&
          (!check.manifestVersion || normalizePobVersion(check.manifestVersion) !== normalizePobVersion(version));
        if (versionMismatch || check.mismatchedFiles.length > 0 || check.missingFiles.length > 0) {
          throw new Error(
            `Bundled PoB fallback failed manifest.xml verification (${check.mismatchedFiles.length} mismatched, ${check.missingFiles.length} missing${
              versionMismatch ? `, version ${check.manifestVersion ?? 'none'} ≠ ${version}` : ''
            }).`,
          );
        }
      }
      await this.swapIntoPlace(stagingDir, targetDir);

      const rec: PobRuntimeVersionRecord = {
        version,
        tagName,
        archiveSha256: actualSha,
        manifestSha256: extracted.manifestSha256,
        treeVersion: extracted.latestTreeVersion,
        installPath: targetDir,
        // The bundle is smoke-tested when it is built (scripts/sync-pob-fallback.mjs + CI).
        smokePassed: true,
        isActive: options.activate,
        isBundled: true,
        installedAtMs: Date.now(),
        manifestVerifiedFiles: extracted.manifestCheck?.verifiedFiles,
      };
      this.localDb.upsertPobRuntimeVersion(rec);
      this.fallbackFailedAtMs = 0;
      this.emitStatus({
        updateStatus: 'idle',
        error: undefined,
        detail: `Extracted offline PoB-PoE2 fallback v${version} (tree ${extracted.latestTreeVersion}).`,
      });
      return rec;
    } catch (err) {
      this.fallbackFailedAtMs = Date.now();
      await removeDirWithRetry(stagingDir);
      this.emitStatus({
        updateStatus: 'error',
        error: err instanceof Error ? err.message : 'Failed to extract offline PoB fallback.',
      });
      return null;
    }
  }

  private resolveRepo(): string | null {
    const repo = (this.getUpstreamRepo() || POB_UPSTREAM_GITHUB_REPO)
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\/+$/, '');
    return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ? repo : null;
  }

  private async fetchWithTimeout<T>(
    url: string,
    headers: Record<string, string>,
    timeoutMs: number,
    readBody?: (res: FetchResponseLike) => Promise<T>,
  ): Promise<{ res: FetchResponseLike; body?: T }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await this.fetcher(url, { headers, signal: controller.signal });
      const body = readBody ? await readBody(res) : undefined;
      return { res, body };
    } catch (err) {
      if (controller.signal.aborted) {
        throw new Error(`Request to ${new URL(url).hostname} timed out after ${timeoutMs / 1000}s.`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private async doCheckForUpdates(): Promise<PobRuntimeStatus> {
    const repo = this.resolveRepo();
    if (!repo) {
      return this.emitStatus({
        updateStatus: 'error',
        error: 'Invalid upstream PoB GitHub repository format. Expected "owner/repo".',
        checkedAtMs: Date.now(),
      });
    }

    this.emitStatus({
      updateStatus: 'checking',
      error: undefined,
      detail: `Checking github.com/${repo} for PathOfBuilding-PoE2 updates...`,
    });

    const cached = this.localDb.getJson<CachedReleaseCheck>(RELEASE_CACHE_KEY);
    const usableCache = cached && cached.repo === repo ? cached : null;
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': POETOOLKIT_USER_AGENT,
    };
    if (usableCache?.etag) headers['If-None-Match'] = usableCache.etag;

    try {
      const { res, body: jsonBody } = await this.fetchWithTimeout(
        `https://api.github.com/repos/${repo}/releases/latest`,
        headers,
        METADATA_TIMEOUT_MS,
        async (response) => {
          if (response.status === 304 || !response.ok) return undefined;
          return (await response.json()) as {
            tag_name?: string;
            zipball_url?: string;
            html_url?: string;
            body?: string;
            published_at?: string;
          };
        },
      );

      let release: PobRuntimeReleaseInfo;
      if (res.status === 304 && usableCache) {
        release = usableCache.release;
      } else if (!res.ok) {
        const remaining = res.headers.get('x-ratelimit-remaining');
        const reset = Number(res.headers.get('x-ratelimit-reset'));
        const retryAfter = Number(res.headers.get('retry-after'));
        const rateLimited =
          res.status === 429 ||
          (res.status === 403 && (remaining === '0' || (Number.isFinite(retryAfter) && retryAfter > 0)));
        let nextCheckAfterMs: number | undefined;
        if (rateLimited) {
          nextCheckAfterMs = Number.isFinite(retryAfter) && retryAfter > 0
            ? Date.now() + retryAfter * 1000
            : Number.isFinite(reset) && reset > 0
              ? reset * 1000
              : Date.now() + 60 * 60 * 1000;
        }
        return this.emitStatus({
          updateStatus: 'error',
          checkedAtMs: Date.now(),
          nextCheckAfterMs,
          error: rateLimited
            ? `GitHub API rate limit reached; next check after ${new Date(nextCheckAfterMs!).toLocaleTimeString()}.`
            : `GitHub Releases API returned HTTP ${res.status}.`,
        });
      } else {
        const json = jsonBody ?? {};
        const tagName = (json.tag_name ?? '').trim();
        const latestVersion = normalizePobVersion(tagName);
        const zipballUrl = (json.zipball_url ?? '').trim();
        if (!tagName || !latestVersion || !isAllowedUpstreamGithubUrl(zipballUrl)) {
          return this.emitStatus({
            updateStatus: 'error',
            checkedAtMs: Date.now(),
            error: 'Upstream GitHub release metadata is missing a valid zipball URL.',
          });
        }
        release = {
          version: latestVersion,
          tagName,
          zipballUrl,
          releaseUrl: json.html_url ?? `https://github.com/${repo}/releases/tag/${tagName}`,
          releaseNotes: (json.body ?? '').trim().slice(0, 1200) || undefined,
          publishedAt: json.published_at,
        };
        this.localDb.setJson(RELEASE_CACHE_KEY, {
          repo,
          etag: res.headers.get('etag'),
          release,
        } satisfies CachedReleaseCheck);
      }

      this.latestRelease = release;
      const active = this.localDb.getActivePobRuntimeVersion();
      const isNewer =
        !active ||
        !isSemverLike(active.version) ||
        compareSemver(release.version, active.version) > 0;

      return this.emitStatus({
        updateStatus: isNewer ? 'update-available' : 'up-to-date',
        latestVersion: release.version,
        latestTag: release.tagName,
        latestReleaseUrl: release.releaseUrl,
        checkedAtMs: Date.now(),
        nextCheckAfterMs: undefined,
        rejectedRelease: isNewer ? (this.getRejectedRelease(release.version) ?? undefined) : undefined,
        detail: isNewer
          ? `New upstream PathOfBuilding-PoE2 v${release.version} is available.`
          : `PoB-PoE2 runtime is up to date (v${active!.version}).`,
      });
    } catch (err) {
      return this.emitStatus({
        updateStatus: 'error',
        checkedAtMs: Date.now(),
        error: err instanceof Error ? err.message : 'Unable to reach GitHub Releases.',
      });
    }
  }

  private async doInstallLatestUpdate(options: PobRuntimeActivationOptions): Promise<PobRuntimeStatus> {
    if (!this.latestRelease) {
      const checked = await this.doCheckForUpdates();
      if (checked.updateStatus === 'error' || !this.latestRelease) {
        return checked;
      }
    }

    const release = this.latestRelease;
    if (!isAllowedUpstreamGithubUrl(release.zipballUrl)) {
      return this.emitStatus({
        updateStatus: 'error',
        error: 'Blocked PoB runtime download from non-GitHub or insecure URL.',
      });
    }

    const rejected = this.getRejectedRelease(release.version);
    if (rejected && options.automatic) {
      return this.emitStatus({
        updateStatus: 'error',
        rejectedRelease: rejected,
        error: `v${release.version} was rejected earlier (${rejected.reason}); install it manually to retry.`,
      });
    }
    if (rejected) this.clearRejectedRelease(release.version);

    // Already installed and verified: activate it instead of re-downloading (and never delete the
    // directory the live worker may be reading from).
    const existing = this.localDb
      .listPobRuntimeVersions()
      .find((v) => normalizePobVersion(v.version) === release.version && v.smokePassed && this.hasLaunchScript(v));
    if (existing) {
      if (existing.isActive) {
        return this.emitStatus({
          updateStatus: 'up-to-date',
          detail: `PoB-PoE2 runtime v${existing.version} is already installed.`,
        });
      }
      return this.doRollback(existing.version, options);
    }

    const safeVer = release.version.replace(/[^A-Za-z0-9._-]/g, '_');
    const stamp = Date.now();
    const downloadsDir = path.resolve(this.runtimeBaseDir, '.downloads');
    const zipPath = path.join(downloadsDir, `${safeVer}-${stamp}.zip`);
    const stagingDir = path.resolve(this.runtimeBaseDir, `.staging-${safeVer}-${stamp}`);
    const finalDir = path.resolve(this.runtimeBaseDir, safeVer);
    await fs.promises.mkdir(downloadsDir, { recursive: true });

    try {
      this.emitStatus({
        updateStatus: 'downloading',
        downloadPercent: 0,
        downloadedBytes: 0,
        error: undefined,
        detail: `Downloading PathOfBuilding-PoE2 ${release.tagName}...`,
      });
      const archiveSha256 = await this.downloadToFile(release.zipballUrl, zipPath, release.tagName);

      this.emitStatus({
        updateStatus: 'downloading',
        downloadPercent: 75,
        detail: `Extracting and verifying Lua modules & TreeData for v${release.version}...`,
      });
      const extracted = await extractPobRuntimeZipFile(zipPath, stagingDir, {
        stripTopLevelDir: true,
        requireManifestVersion: release.version,
      }).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        // A manifest mismatch is a property of the release; CRC/truncation errors may be transient.
        throw /manifest\.xml/i.test(message) ? new ReleaseRejectedError(message) : err;
      });
      if (extracted.fileCount < 10) {
        throw new ReleaseRejectedError(`Extracted archive contained too few PoB files (${extracted.fileCount}).`);
      }

      this.emitStatus({
        updateStatus: 'verifying-smoke',
        downloadPercent: 90,
        detail: `Running headless smoke calculation on v${release.version}...`,
      });
      const smoke = await this.engine.runIsolatedSmokeProbe(stagingDir, release.version);
      if (!smoke.ok) {
        const reason = `Smoke verification failed: ${smoke.reasons.join('; ')}`;
        // Local host/WASM/timeout errors are transient and should not permanently reject a good release.
        if (smoke.transient) {
          throw new Error(reason);
        }
        throw new ReleaseRejectedError(reason);
      }

      await this.swapIntoPlace(stagingDir, finalDir);

      const previous = this.localDb.getActivePobRuntimeVersion();
      if (options.canStartWorker?.() ?? true) {
        try {
          await this.engine.ensureStarted(finalDir, release.version);
        } catch (err) {
          if (previous) this.localDb.setActivePobRuntimeVersion(previous.version);
          throw new ReleaseRejectedError(
            `v${release.version} passed verification but failed to start: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      const record: PobRuntimeVersionRecord = {
        version: release.version,
        tagName: release.tagName,
        archiveSha256,
        manifestSha256: extracted.manifestSha256,
        treeVersion: smoke.treeVersion ?? extracted.latestTreeVersion,
        installPath: finalDir,
        smokePassed: true,
        isActive: true,
        isBundled: false,
        installedAtMs: Date.now(),
        commitSha: extracted.commitSha,
        manifestVerifiedFiles: extracted.manifestCheck?.verifiedFiles,
      };
      this.localDb.upsertPobRuntimeVersion(record);
      if (smoke.artReport) this.recordArtReport(smoke.artReport);
      // Prune only after the live worker has moved to the new runtime.
      await this.pruneOldRuntimes(record.version);

      return this.emitStatus({
        updateStatus: 'ready',
        downloadPercent: 100,
        rejectedRelease: undefined,
        detail: `Updated & verified PathOfBuilding-PoE2 v${record.version} (tree ${record.treeVersion}, ${
          record.manifestVerifiedFiles ?? 0
        } files verified${record.commitSha ? `, commit ${record.commitSha}` : ''}).`,
      });
    } catch (err) {
      await removeDirWithRetry(stagingDir);
      const message = err instanceof Error ? err.message : 'PoB runtime update failed.';
      const rejectedRelease =
        err instanceof ReleaseRejectedError ? this.markRejected(release.version, message) : undefined;
      return this.emitStatus({ updateStatus: 'error', error: message, rejectedRelease });
    } finally {
      await fs.promises.rm(zipPath, { force: true }).catch(() => undefined);
    }
  }

  /**
   * Returns the rejection recorded for a version, if any.
   *
   * @param version - Runtime version.
   * @returns The rejection, or `null`.
   */
  getRejectedRelease(version: string): PobRejectedRelease | null {
    return this.localDb.getJson<PobRejectedRelease>(rejectedKey(version));
  }

  private markRejected(version: string, reason: string): PobRejectedRelease {
    const rejected: PobRejectedRelease = { version, reason: reason.slice(0, 500), atMs: Date.now() };
    this.localDb.setJson(rejectedKey(version), rejected);
    return rejected;
  }

  private clearRejectedRelease(version: string): void {
    this.localDb.deleteKey(rejectedKey(version));
  }

  /**
   * Handles an active runtime that fails to boot: remembers it as rejected and activates the most
   * recently installed other runtime that passed verification and was not rejected.
   *
   * @param failedVersion - Version that failed to start.
   * @param reason - Boot error message.
   * @returns The runtime now active, or `null` when there is no fallback (activation unchanged).
   */
  async fallbackAfterBootFailure(failedVersion: string, reason: string): Promise<PobRuntimeVersionRecord | null> {
    return this.runExclusive(`boot-fallback:${failedVersion}`, async () => {
      const rejected = this.markRejected(failedVersion, `Failed to start: ${reason}`);
      const candidate = this.localDb
        .listPobRuntimeVersions()
        .find(
          (v) =>
            v.version !== failedVersion &&
            v.smokePassed &&
            this.hasLaunchScript(v) &&
            !this.getRejectedRelease(v.version),
        );
      if (!candidate) {
        this.emitStatus({
          updateStatus: 'error',
          rejectedRelease: rejected,
          error: `PoB runtime v${failedVersion} failed to start and no other verified runtime is installed: ${reason}`,
        });
        return null;
      }
      this.localDb.setActivePobRuntimeVersion(candidate.version);
      this.emitStatus({
        updateStatus: 'ready',
        error: undefined,
        rejectedRelease: rejected,
        artReport: this.storedArtSummary(candidate),
        detail: `PoB runtime v${failedVersion} failed to start; switched back to v${candidate.version}.`,
      });
      return { ...candidate, isActive: true };
    });
  }

  /** Streams `url` to `destPath` and returns the SHA-256 of the downloaded bytes. */
  private async downloadToFile(url: string, destPath: string, label: string): Promise<string> {
    const controller = new AbortController();
    let stallTimer: ReturnType<typeof setTimeout> = setTimeout(() => controller.abort(), DOWNLOAD_STALL_TIMEOUT_MS);
    const resetStall = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => controller.abort(), DOWNLOAD_STALL_TIMEOUT_MS);
    };
    const hash = crypto.createHash('sha256');
    let lastEmit = 0;
    let total = 0;
    const onBytes = (chunk: Uint8Array) => {
      total += chunk.byteLength;
      if (total > MAX_DOWNLOAD_BYTES) {
        throw new Error(`PoB runtime download exceeded ${MAX_DOWNLOAD_BYTES} bytes.`);
      }
      hash.update(chunk);
      const now = Date.now();
      if (now - lastEmit >= PROGRESS_EMIT_INTERVAL_MS) {
        lastEmit = now;
        this.emitStatus({
          updateStatus: 'downloading',
          downloadedBytes: total,
          detail: `Downloading PathOfBuilding-PoE2 ${label}... ${(total / 1048576).toFixed(1)} MB`,
        });
      }
    };

    try {
      const res = await this.fetcher(url, {
        headers: { 'User-Agent': POETOOLKIT_USER_AGENT },
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Download failed with HTTP ${res.status}.`);
      }
      if (res.url && !isAllowedUpstreamGithubUrl(res.url)) {
        throw new Error('Blocked PoB runtime download redirected to a non-GitHub host.');
      }
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > MAX_DOWNLOAD_BYTES) {
        throw new Error(`PoB runtime archive is too large (${declared} bytes).`);
      }

      const handle = await fs.promises.open(destPath, 'w');
      try {
        if (res.body) {
          const reader = res.body.getReader();
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              resetStall();
              onBytes(value);
              await handle.write(value);
            }
          } catch (err) {
            await reader.cancel().catch(() => undefined);
            throw err;
          }
        } else if (res.arrayBuffer) {
          const buf = new Uint8Array(await res.arrayBuffer());
          onBytes(buf);
          await handle.write(buf);
        } else {
          throw new Error('Binary download not supported by the active HTTP client.');
        }
      } finally {
        await handle.close();
      }
      return hash.digest('hex');
    } catch (err) {
      if (controller.signal.aborted) {
        throw new Error(`PoB runtime download stalled for ${DOWNLOAD_STALL_TIMEOUT_MS / 1000}s and was aborted.`);
      }
      throw err;
    } finally {
      clearTimeout(stallTimer);
    }
  }

  /**
   * Moves a verified staging directory into `finalDir`. An existing `finalDir` is first renamed
   * aside (restored if the swap fails), so a failure never leaves the version missing.
   */
  private async swapIntoPlace(stagingDir: string, finalDir: string): Promise<void> {
    const trashDir = path.resolve(this.runtimeBaseDir, `.trash-${path.basename(finalDir)}-${Date.now()}`);
    const hadExisting = fs.existsSync(finalDir);
    if (hadExisting) {
      await renameWithRetry(finalDir, trashDir);
    }
    try {
      await renameWithRetry(stagingDir, finalDir);
    } catch (err) {
      if (hadExisting) await renameWithRetry(trashDir, finalDir).catch(() => undefined);
      throw err;
    }
    if (hadExisting) void removeDirWithRetry(trashDir);
  }

  private async doRollback(version: string, options: PobRuntimeActivationOptions): Promise<PobRuntimeStatus> {
    const target = this.localDb.listPobRuntimeVersions().find((v) => v.version === version);
    if (!target || !this.hasLaunchScript(target)) {
      return this.emitStatus({
        updateStatus: 'error',
        error: `Runtime version "${version}" is not installed on disk.`,
      });
    }

    const previous = this.localDb.getActivePobRuntimeVersion();
    this.localDb.setActivePobRuntimeVersion(target.version);
    if (!(options.canStartWorker?.() ?? true)) {
      return this.emitStatus({
        updateStatus: 'ready',
        error: undefined,
        detail: `Switched active PoB runtime to v${target.version}.`,
      });
    }
    try {
      await this.engine.ensureStarted(target.installPath, target.version);
      this.clearRejectedRelease(target.version);
      return this.emitStatus({
        updateStatus: 'ready',
        error: undefined,
        rejectedRelease:
          this.status?.rejectedRelease?.version === target.version ? undefined : this.status?.rejectedRelease,
        artReport: this.storedArtSummary(target),
        detail: `Switched active PoB runtime to v${target.version}.`,
      });
    } catch (err) {
      if (previous && previous.version !== target.version) {
        this.localDb.setActivePobRuntimeVersion(previous.version);
      }
      return this.emitStatus({
        updateStatus: 'error',
        error: `Failed to start PoB runtime v${target.version}${
          previous ? `; kept v${previous.version} active` : ''
        }: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  /** Keeps active + 1 previous non-bundled rollback version + bundled fallback; prunes older dirs. */
  private async pruneOldRuntimes(activeVersion: string): Promise<void> {
    const all = this.localDb.listPobRuntimeVersions();
    const loaded = this.engine.getLoadedRuntimeVersion?.() ?? null;
    const keep = new Set<string>([activeVersion]);
    if (loaded) keep.add(loaded);
    let nonBundledBackupKept = 0;
    let bundledBackupKept = 0;

    for (const v of all) {
      if (v.version === activeVersion) {
        keep.add(v.version);
      } else if (v.isBundled && bundledBackupKept < 1) {
        keep.add(v.version);
        bundledBackupKept++;
      } else if (!v.isBundled && v.smokePassed && nonBundledBackupKept < 1) {
        keep.add(v.version);
        nonBundledBackupKept++;
      }
    }

    for (const v of all) {
      if (keep.has(v.version)) continue;
      const inside = v.installPath.startsWith(`${this.runtimeBaseDir}${path.sep}`);
      const removed = inside ? await removeDirWithRetry(v.installPath) : false;
      // Keep the row when the directory could not be removed, so it is retried next time.
      if (removed || !fs.existsSync(v.installPath)) {
        this.localDb.deletePobRuntimeVersion(v.version);
      }
    }
  }

  private buildStatus(patch: Partial<PobRuntimeStatus>): PobRuntimeStatus {
    const installedVersions = this.localDb.listPobRuntimeVersions();
    const active = installedVersions.find((v) => v.isActive) ?? null;
    const workerState = this.engine.getWorkerState();
    return {
      ...(this.status ?? {
        ready: false,
        activeVersion: null,
        activeTreeVersion: null,
        activeIsBundled: false,
        workerState: 'stopped',
        updateStatus: 'idle',
        installedVersions: [],
      }),
      ...patch,
      ready: Boolean(active) && workerState === 'ready',
      activeVersion: active?.version ?? null,
      activeTreeVersion: active?.treeVersion ?? null,
      activeIsBundled: active?.isBundled ?? false,
      workerState,
      installedVersions,
    };
  }

  private emitStatus(patch: Partial<PobRuntimeStatus>): PobRuntimeStatus {
    this.status = this.buildStatus(patch);
    this.onStatusChange(this.status);
    return this.status;
  }
}
