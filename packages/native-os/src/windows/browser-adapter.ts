/**
 * Windows browser detection and launching with an `http(s)`-only allow-list.
 *
 * @module
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type {
  BrowserOpenResult,
  IBrowserLauncherAdapter,
  InstalledBrowser,
} from '../interfaces.js';

interface BrowserCandidateSpec {
  id: string;
  name: string;
  paths: string[];
}

/** Injectable side effects of {@link WindowsBrowserLauncherAdapter}, for tests. */
export interface BrowserLauncherDeps {
  /** File-existence check (default `fs.existsSync`). */
  existsSync?: (p: string) => boolean;
  /** Launches a detached browser process (default `child_process.spawn` + `unref`). */
  spawnDetached?: (exe: string, args: string[]) => void;
  /** Environment used to resolve `ProgramFiles` and `LOCALAPPDATA` (default `process.env`). */
  env?: Record<string, string | undefined>;
}

function defaultSpawnDetached(exe: string, args: string[]): void {
  const child = spawn(exe, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();
}

/**
 * Whether a URL may be opened externally: only `https:` and `http:` are allowed.
 *
 * @param url - Candidate URL.
 */
export function isAllowedWebUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Windows v1.0 browser auto-scanner & launcher.
 * Scans standard Windows install directories for Chrome, Edge, Firefox, Brave,
 * Opera / Opera GX, Vivaldi, Arc, Floorp, and Zen without touching the registry.
 */
export class WindowsBrowserLauncherAdapter implements IBrowserLauncherAdapter {
  private readonly existsSyncFn: (p: string) => boolean;
  private readonly spawnDetachedFn: (exe: string, args: string[]) => void;
  private readonly env: Record<string, string | undefined>;

  constructor(deps?: BrowserLauncherDeps) {
    this.existsSyncFn = deps?.existsSync ?? fs.existsSync;
    this.spawnDetachedFn = deps?.spawnDetached ?? defaultSpawnDetached;
    this.env = deps?.env ?? process.env;
  }

  private getBrowserCandidates(): BrowserCandidateSpec[] {
    const pf = this.env['ProgramFiles'] || 'C:\\Program Files';
    const pfx86 = this.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localAppData = this.env['LOCALAPPDATA'] || '';

    const local = (...segments: string[]) =>
      localAppData ? [path.win32.join(localAppData, ...segments)] : [];

    return [
      {
        id: 'chrome',
        name: 'Google Chrome',
        paths: [
          path.win32.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          path.win32.join(pfx86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          ...local('Google', 'Chrome', 'Application', 'chrome.exe'),
        ],
      },
      {
        id: 'firefox',
        name: 'Mozilla Firefox',
        paths: [
          path.win32.join(pf, 'Mozilla Firefox', 'firefox.exe'),
          path.win32.join(pfx86, 'Mozilla Firefox', 'firefox.exe'),
          ...local('Mozilla Firefox', 'firefox.exe'),
        ],
      },
      {
        id: 'edge',
        name: 'Microsoft Edge',
        paths: [
          path.win32.join(pfx86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
          path.win32.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        ],
      },
      {
        id: 'brave',
        name: 'Brave Browser',
        paths: [
          path.win32.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
          path.win32.join(pfx86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
          ...local('BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        ],
      },
      {
        id: 'vivaldi',
        name: 'Vivaldi',
        paths: [
          ...local('Vivaldi', 'Application', 'vivaldi.exe'),
          path.win32.join(pf, 'Vivaldi', 'Application', 'vivaldi.exe'),
        ],
      },
      {
        id: 'opera-gx',
        name: 'Opera GX',
        paths: [
          ...local('Programs', 'Opera GX', 'opera.exe'),
          ...local('Programs', 'Opera GX', 'launcher.exe'),
        ],
      },
      {
        id: 'opera',
        name: 'Opera',
        paths: [
          ...local('Programs', 'Opera', 'opera.exe'),
          ...local('Programs', 'Opera', 'launcher.exe'),
          path.win32.join(pf, 'Opera', 'launcher.exe'),
        ],
      },
      {
        id: 'zen',
        name: 'Zen Browser',
        paths: [
          path.win32.join(pf, 'Zen Browser', 'zen.exe'),
          ...local('Zen Browser', 'zen.exe'),
        ],
      },
      {
        id: 'floorp',
        name: 'Floorp',
        paths: [
          path.win32.join(pf, 'Ablaze Floorp', 'floorp.exe'),
          ...local('Ablaze Floorp', 'floorp.exe'),
        ],
      },
    ];
  }

  detectInstalledBrowsers(): InstalledBrowser[] {
    const found: InstalledBrowser[] = [
      {
        id: 'system-default',
        name: 'System Default Browser',
        executablePath: '',
        isSystemDefault: true,
      },
    ];

    for (const spec of this.getBrowserCandidates()) {
      const hit = spec.paths.find((candidate) => {
        try {
          return this.existsSyncFn(candidate);
        } catch {
          return false;
        }
      });
      if (hit) {
        found.push({
          id: spec.id,
          name: spec.name,
          executablePath: hit,
        });
      }
    }

    return found;
  }

  async openUrl(
    url: string,
    options: {
      browserId?: string;
      customExecutablePath?: string;
      fallbackOpenExternal: (url: string) => Promise<void>;
    },
  ): Promise<BrowserOpenResult> {
    if (!isAllowedWebUrl(url)) {
      return { ok: false, browserUsed: 'none', error: 'Blocked non-HTTP(S) URL.' };
    }

    const browserId = options.browserId || 'system-default';

    if (browserId === 'custom' && options.customExecutablePath) {
      if (this.existsSyncFn(options.customExecutablePath)) {
        try {
          this.spawnDetachedFn(options.customExecutablePath, [url]);
          return { ok: true, browserUsed: path.win32.basename(options.customExecutablePath) };
        } catch (err) {
          return {
            ok: false,
            browserUsed: options.customExecutablePath,
            error: err instanceof Error ? err.message : 'Failed to launch custom browser.',
          };
        }
      }
    } else if (browserId !== 'system-default') {
      const installed = this.detectInstalledBrowsers();
      const match = installed.find((b) => b.id === browserId && b.executablePath);
      if (match) {
        try {
          this.spawnDetachedFn(match.executablePath, [url]);
          return { ok: true, browserUsed: match.name };
        } catch (err) {
          return {
            ok: false,
            browserUsed: match.name,
            error: err instanceof Error ? err.message : `Failed to launch ${match.name}.`,
          };
        }
      }
    }

    await options.fallbackOpenExternal(url);
    return { ok: true, browserUsed: 'System Default Browser' };
  }
}
