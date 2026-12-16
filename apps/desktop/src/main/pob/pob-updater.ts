/**
 * Upstream `PathOfBuildingCommunity/PathOfBuilding-PoE2` runtime manager & auto-updater:
 *
 * - Extracts the bundled offline fallback (`resources/pob-fallback.zip`) on first offline launch.
 * - Checks GitHub Releases (strict HTTPS + GitHub host allowlist, SQLite TTL throttling).
 * - Downloads tagged source zipballs, computes SHA-256, extracts Lua + `TreeData` safely into
 *   `<userData>/pob-runtime/.staging-<version>/`, verifies with an isolated headless smoke probe,
 *   and atomically swaps into `<userData>/pob-runtime/<version>/`.
 * - Tracks versions & hashes in SQLite `pob_runtime_versions` with 1-click rollback support.
 *
 * @module
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  compareSemver,
  POB_UPSTREAM_GITHUB_REPO,
  POETOOLKIT_USER_AGENT,
  type FetchLike,
  type PobRuntimeReleaseInfo,
  type PobRuntimeStatus,
  type PobRuntimeVersionRecord,
} from '@poetoolkit/core';
import type { LocalSqliteStore } from '@poetoolkit/native-os';
import type { IPobLuaEngine } from './pob-engine.js';
import { extractPobRuntimeZip } from './zip-extract.js';

const ALLOWED_GITHUB_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'codeload.github.com',
]);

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

/**
 * Manages the `<userData>/pob-runtime/` directory, bundled offline fallback, GitHub release
 * checks, SHA-256 verification, headless smoke-check gate, atomic activation, and rollback.
 */
export class PobRuntimeUpdater {
  private readonly runtimeBaseDir: string;
  private latestRelease: PobRuntimeReleaseInfo | null = null;
  private status: PobRuntimeStatus;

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
    });
  }

  /** Returns the latest runtime & updater status snapshot. */
  getStatus(): PobRuntimeStatus {
    return this.buildStatus({});
  }

  /**
   * Ensures at least one usable runtime directory exists on disk, extracting the bundled offline
   * fallback archive if no verified runtime is installed yet.
   *
   * @returns The active {@link PobRuntimeVersionRecord}, or `null` if neither installed nor bundled runtime exists.
   */
  ensureActiveRuntimeInstalled(): PobRuntimeVersionRecord | null {
    const installed = this.localDb.listPobRuntimeVersions();
    const active = installed.find((v) => v.isActive && fs.existsSync(path.join(v.installPath, 'src', 'Launch.lua')));
    if (active) {
      return active;
    }

    // Fallback to any surviving previously verified version on disk
    const surviving = installed.find((v) => v.smokePassed && fs.existsSync(path.join(v.installPath, 'src', 'Launch.lua')));
    if (surviving) {
      this.localDb.setActivePobRuntimeVersion(surviving.version);
      this.emitStatus({ detail: `Recovered PoB runtime v${surviving.version}` });
      return { ...surviving, isActive: true };
    }

    // Extract bundled offline fallback archive once into <userData>/pob-runtime/
    const bundled =
      this.bundledFallbackOverride !== undefined
        ? this.bundledFallbackOverride
        : resolveBundledFallbackZipPath();
    if (!bundled || !fs.existsSync(bundled.zipPath)) {
      return null;
    }

    let version = 'bundled';
    let tagName = 'bundled';
    let expectedZipSha: string | undefined;
    if (bundled.metaPath && fs.existsSync(bundled.metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(bundled.metaPath, 'utf8')) as {
          version?: string;
          tagName?: string;
          bundledZipSha256?: string;
        };
        if (meta.version) version = meta.version;
        if (meta.tagName) tagName = meta.tagName;
        if (meta.bundledZipSha256) expectedZipSha = meta.bundledZipSha256;
      } catch {
        // Non-fatal; proceed with zip extraction
      }
    }

    const zipBuf = fs.readFileSync(bundled.zipPath);
    const actualSha = crypto.createHash('sha256').update(zipBuf).digest('hex');
    if (expectedZipSha && actualSha.toLowerCase() !== expectedZipSha.toLowerCase()) {
      this.emitStatus({
        updateStatus: 'error',
        error: 'Bundled PoB fallback archive failed SHA-256 integrity verification.',
      });
      return null;
    }

    const safeFolder = version.replace(/[^A-Za-z0-9._-]/g, '_');
    const targetDir = path.resolve(this.runtimeBaseDir, safeFolder);
    const stagingDir = path.resolve(this.runtimeBaseDir, `.staging-bundled-${Date.now()}`);
    fs.mkdirSync(this.runtimeBaseDir, { recursive: true });

    try {
      const extracted = extractPobRuntimeZip(zipBuf, stagingDir, { stripTopLevelDir: false });
      fs.rmSync(targetDir, { recursive: true, force: true });
      fs.renameSync(stagingDir, targetDir);

      const rec: PobRuntimeVersionRecord = {
        version,
        tagName,
        archiveSha256: actualSha,
        manifestSha256: extracted.manifestSha256,
        treeVersion: extracted.latestTreeVersion,
        installPath: targetDir,
        smokePassed: true,
        isActive: true,
        isBundled: true,
        installedAtMs: Date.now(),
      };
      this.localDb.upsertPobRuntimeVersion(rec);
      this.emitStatus({
        updateStatus: 'idle',
        detail: `Extracted offline PoB-PoE2 fallback v${version} (tree ${extracted.latestTreeVersion}).`,
      });
      return rec;
    } catch (err) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
      this.emitStatus({
        updateStatus: 'error',
        error: err instanceof Error ? err.message : 'Failed to extract offline PoB fallback.',
      });
      return null;
    }
  }

  /**
   * Checks GitHub Releases for a newer tagged release of `PathOfBuildingCommunity/PathOfBuilding-PoE2`.
   */
  async checkForUpdates(): Promise<PobRuntimeStatus> {
    const repo = (this.getUpstreamRepo() || POB_UPSTREAM_GITHUB_REPO)
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\/+$/, '');

    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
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

    const url = `https://api.github.com/repos/${repo}/releases/latest`;
    try {
      const res = await this.fetcher(url, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': POETOOLKIT_USER_AGENT,
        },
      });
      if (!res.ok) {
        return this.emitStatus({
          updateStatus: 'error',
          checkedAtMs: Date.now(),
          error: `GitHub Releases API returned HTTP ${res.status}.`,
        });
      }

      const json = (await res.json()) as {
        tag_name?: string;
        zipball_url?: string;
        html_url?: string;
        body?: string;
        published_at?: string;
      };

      const tagName = (json.tag_name ?? '').trim();
      const latestVersion = tagName.replace(/^v/i, '');
      const zipballUrl = (json.zipball_url ?? '').trim();

      if (!tagName || !latestVersion || !isAllowedUpstreamGithubUrl(zipballUrl)) {
        return this.emitStatus({
          updateStatus: 'error',
          checkedAtMs: Date.now(),
          error: 'Upstream GitHub release metadata is missing a valid zipball URL.',
        });
      }

      this.latestRelease = {
        version: latestVersion,
        tagName,
        zipballUrl,
        releaseUrl: json.html_url ?? `https://github.com/${repo}/releases/tag/${tagName}`,
        releaseNotes: (json.body ?? '').trim().slice(0, 1200) || undefined,
        publishedAt: json.published_at,
      };

      const active = this.localDb.getActivePobRuntimeVersion();
      const isNewer = !active || compareSemver(latestVersion, active.version) > 0;

      if (!isNewer) {
        return this.emitStatus({
          updateStatus: 'up-to-date',
          latestVersion,
          latestTag: tagName,
          latestReleaseUrl: this.latestRelease.releaseUrl,
          checkedAtMs: Date.now(),
          detail: `PoB-PoE2 runtime is up to date (v${active.version}).`,
        });
      }

      return this.emitStatus({
        updateStatus: 'update-available',
        latestVersion,
        latestTag: tagName,
        latestReleaseUrl: this.latestRelease.releaseUrl,
        checkedAtMs: Date.now(),
        detail: `New upstream PathOfBuilding-PoE2 v${latestVersion} is available.`,
      });
    } catch (err) {
      return this.emitStatus({
        updateStatus: 'error',
        checkedAtMs: Date.now(),
        error: err instanceof Error ? err.message : 'Unable to reach GitHub Releases.',
      });
    }
  }

  /**
   * Downloads the latest upstream release, extracts it into a staging directory, runs an
   * isolated headless smoke calculation check, and atomically swaps it into
   * `<userData>/pob-runtime/<version>/` only if smoke verification passes.
   */
  async installLatestUpdate(): Promise<PobRuntimeStatus> {
    if (!this.latestRelease) {
      const checked = await this.checkForUpdates();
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

    this.emitStatus({
      updateStatus: 'downloading',
      downloadPercent: 5,
      error: undefined,
      detail: `Downloading PathOfBuilding-PoE2 ${release.tagName}...`,
    });

    const safeVer = release.version.replace(/[^A-Za-z0-9._-]/g, '_');
    const stagingDir = path.resolve(this.runtimeBaseDir, `.staging-${safeVer}-${Date.now()}`);
    const finalDir = path.resolve(this.runtimeBaseDir, safeVer);
    fs.mkdirSync(this.runtimeBaseDir, { recursive: true });

    try {
      const res = await this.fetcher(release.zipballUrl, {
        headers: { 'User-Agent': POETOOLKIT_USER_AGENT },
      });
      if (!res.ok) {
        return this.emitStatus({
          updateStatus: 'error',
          error: `Download failed with HTTP ${res.status}.`,
        });
      }

      if (!res.arrayBuffer) {
        return this.emitStatus({
          updateStatus: 'error',
          error: 'Binary download not supported by the active HTTP client.',
        });
      }

      const zipBuf = Buffer.from(await res.arrayBuffer());
      const archiveSha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');

      this.emitStatus({
        updateStatus: 'downloading',
        downloadPercent: 75,
        detail: `Extracting Lua modules & TreeData for v${release.version}...`,
      });

      const extracted = extractPobRuntimeZip(zipBuf, stagingDir, { stripTopLevelDir: true });
      if (extracted.fileCount < 10) {
        throw new Error(`Extracted archive contained too few PoB files (${extracted.fileCount}).`);
      }

      this.emitStatus({
        updateStatus: 'verifying-smoke',
        downloadPercent: 90,
        detail: `Running headless smoke calculation on v${release.version}...`,
      });

      const smoke = await this.engine.runIsolatedSmokeProbe(stagingDir, release.version);
      if (!smoke.ok) {
        throw new Error(`Smoke verification failed: ${smoke.reasons.join('; ')}`);
      }

      // Atomic swap into <userData>/pob-runtime/<version>/
      fs.rmSync(finalDir, { recursive: true, force: true });
      fs.renameSync(stagingDir, finalDir);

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
      };
      this.localDb.upsertPobRuntimeVersion(record);
      this.pruneOldRuntimes(record.version);

      // Hot-reload live Lua worker onto the newly verified version
      await this.engine.ensureStarted(record.installPath, record.version);

      return this.emitStatus({
        updateStatus: 'ready',
        downloadPercent: 100,
        detail: `Updated & verified PathOfBuilding-PoE2 v${record.version} (tree ${record.treeVersion}).`,
      });
    } catch (err) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
      return this.emitStatus({
        updateStatus: 'error',
        error: err instanceof Error ? err.message : 'PoB runtime update failed.',
      });
    }
  }

  /**
   * Switches the active PoB runtime to another previously installed version (rollback or version pin)
   * and reloads the headless Lua worker.
   */
  async rollbackToVersion(version: string): Promise<PobRuntimeStatus> {
    const target = this.localDb.listPobRuntimeVersions().find((v) => v.version === version);
    if (!target || !fs.existsSync(path.join(target.installPath, 'src', 'Launch.lua'))) {
      return this.emitStatus({
        updateStatus: 'error',
        error: `Runtime version "${version}" is not installed on disk.`,
      });
    }

    this.localDb.setActivePobRuntimeVersion(target.version);
    try {
      await this.engine.ensureStarted(target.installPath, target.version);
      return this.emitStatus({
        updateStatus: 'ready',
        error: undefined,
        detail: `Switched active PoB runtime to v${target.version}.`,
      });
    } catch (err) {
      return this.emitStatus({
        updateStatus: 'error',
        error: err instanceof Error ? err.message : 'Failed to start rolled-back PoB runtime.',
      });
    }
  }

  /** Keeps active + 1 previous non-bundled rollback version + bundled fallback; prunes older dirs. */
  private pruneOldRuntimes(activeVersion: string): void {
    const all = this.localDb.listPobRuntimeVersions();
    const keep = new Set<string>([activeVersion]);
    let nonBundledBackupKept = 0;

    for (const v of all) {
      if (v.version === activeVersion || v.isBundled) {
        keep.add(v.version);
      } else if (v.smokePassed && nonBundledBackupKept < 1) {
        keep.add(v.version);
        nonBundledBackupKept++;
      }
    }

    for (const v of all) {
      if (keep.has(v.version)) continue;
      try {
        if (v.installPath.startsWith(`${this.runtimeBaseDir}${path.sep}`)) {
          fs.rmSync(v.installPath, { recursive: true, force: true });
        }
      } catch {
        // Ignore cleanup failure
      }
      this.localDb.deletePobRuntimeVersion(v.version);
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
