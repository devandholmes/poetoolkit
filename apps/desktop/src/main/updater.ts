import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { app, net, shell } from 'electron';
import {
  GitHubReleaseUpdater,
  POETOOLKIT_VERSION,
  type FetchLike,
  type UpdateState,
} from '@poetoolkit/core';

function resolveCurrentVersion(): string {
  return app.isPackaged ? app.getVersion() : POETOOLKIT_VERSION;
}

/**
 * Manages automated GitHub Release checks, SHA-256 verified binary downloads,
 * and seamless installer launch & application restart for poetoolkit.
 */
export class DesktopUpdateManager {
  private readonly releaseClient: GitHubReleaseUpdater;
  private state: UpdateState;

  constructor(
    private readonly userDataDir: string,
    fetcher: FetchLike,
    private readonly getRepoSlug: () => string,
    private readonly onStateChange: (state: UpdateState) => void,
  ) {
    this.releaseClient = new GitHubReleaseUpdater(fetcher);
    this.state = {
      status: 'idle',
      currentVersion: resolveCurrentVersion(),
      githubRepo: getRepoSlug(),
    };
  }

  getState(): UpdateState {
    return this.state;
  }

  private setState(next: UpdateState): UpdateState {
    this.state = next;
    this.onStateChange(next);
    return next;
  }

  async checkForUpdates(): Promise<UpdateState> {
    const githubRepo = this.getRepoSlug();
    this.setState({
      ...this.state,
      status: 'checking',
      githubRepo,
      error: undefined,
      detail: `Checking github.com/${githubRepo} for updates...`,
    });

    const result = await this.releaseClient.checkForUpdates({
      currentVersion: resolveCurrentVersion(),
      githubRepo,
      platform: process.platform,
      arch: process.arch,
    });
    return this.setState(result);
  }

  async downloadUpdate(): Promise<UpdateState> {
    if (!this.state.assetUrl || !this.state.assetName) {
      return this.setState({
        ...this.state,
        status: 'error',
        error: 'No downloadable release asset found for this platform.',
      });
    }

    // Security hardening: enforce HTTPS downloads strictly from official GitHub release hosts
    try {
      const parsedUrl = new URL(this.state.assetUrl);
      const allowedHost =
        parsedUrl.hostname === 'github.com' ||
        parsedUrl.hostname.endsWith('.githubusercontent.com');
      if (parsedUrl.protocol !== 'https:' || !allowedHost) {
        return this.setState({
          ...this.state,
          status: 'error',
          error: 'Blocked update download from non-GitHub or insecure URL.',
        });
      }
    } catch {
      return this.setState({
        ...this.state,
        status: 'error',
        error: 'Malformed update asset URL.',
      });
    }

    const updatesDir = path.resolve(this.userDataDir, 'updates');
    fs.mkdirSync(updatesDir, { recursive: true });
    const safeName = path.basename(this.state.assetName).replace(/[^A-Za-z0-9._-]/g, '_');
    const destPath = path.resolve(updatesDir, safeName);
    if (!destPath.startsWith(`${updatesDir}${path.sep}`)) {
      return this.setState({
        ...this.state,
        status: 'error',
        error: 'Blocked invalid release asset path.',
      });
    }
    const tmpPath = `${destPath}.part`;

    this.setState({
      ...this.state,
      status: 'downloading',
      downloadPercent: 0,
      error: undefined,
      detail: `Downloading ${safeName}...`,
    });

    try {
      const response = await net.fetch(this.state.assetUrl, {
        redirect: 'follow',
        headers: { 'User-Agent': `poetoolkit/${resolveCurrentVersion()}` },
      });

      if (!response.ok || !response.body) {
        return this.setState({
          ...this.state,
          status: 'error',
          error: `Download failed with HTTP ${response.status}.`,
        });
      }

      const totalBytes = Number(response.headers.get('content-length')) || this.state.assetSizeBytes || 0;
      const hash = crypto.createHash('sha256');
      const writeStream = fs.createWriteStream(tmpPath);
      const reader = response.body.getReader();

      let downloadedBytes = 0;
      let lastReportedPct = -1;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;

          const chunk = Buffer.from(value);
          hash.update(chunk);
          writeStream.write(chunk);
          downloadedBytes += chunk.byteLength;

          if (totalBytes > 0) {
            const pct = Math.min(99, Math.round((downloadedBytes / totalBytes) * 100));
            if (pct !== lastReportedPct && pct % 5 === 0) {
              lastReportedPct = pct;
              this.setState({
                ...this.state,
                status: 'downloading',
                downloadPercent: pct,
              });
            }
          }
        }
      } finally {
        await new Promise<void>((resolve, reject) => {
          writeStream.end((err?: Error | null) => (err ? reject(err) : resolve()));
        });
      }

      const actualSha = hash.digest('hex').toLowerCase();
      if (this.state.expectedSha256 && actualSha !== this.state.expectedSha256.toLowerCase()) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore cleanup failure
        }
        return this.setState({
          ...this.state,
          status: 'error',
          error: 'Downloaded installer failed SHA-256 integrity check and was discarded.',
        });
      }

      fs.renameSync(tmpPath, destPath);
      if (process.platform === 'linux' && safeName.toLowerCase().endsWith('.appimage')) {
        fs.chmodSync(destPath, 0o755);
      }

      return this.setState({
        ...this.state,
        status: 'ready-to-install',
        downloadPercent: 100,
        downloadedPath: destPath,
        detail: `Verified ${safeName} — ready to install & restart.`,
      });
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
      return this.setState({
        ...this.state,
        status: 'error',
        error: err instanceof Error ? err.message : 'Update download failed.',
      });
    }
  }

  /**
   * Launches the downloaded release installer/binary detached and quits the current instance
   * so the updated version seamlessly replaces and restarts poetoolkit.
   */
  async installAndRestart(): Promise<{ ok: boolean; error?: string }> {
    const filePath = this.state.downloadedPath;
    if (!filePath || !fs.existsSync(filePath)) {
      return { ok: false, error: 'Downloaded installer file is missing. Download the update again.' };
    }

    try {
      if (process.platform === 'win32') {
        const isNsisSetup = /setup|installer/i.test(path.basename(filePath));
        const args = isNsisSetup ? ['/S'] : [];
        const child = spawn(filePath, args, {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
      } else if (process.platform === 'linux' && filePath.toLowerCase().endsWith('.appimage')) {
        const child = spawn(filePath, [], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
      } else {
        await shell.openPath(filePath);
      }

      setTimeout(() => {
        app.quit();
      }, 350);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to launch installer.',
      };
    }
  }
}
