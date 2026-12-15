import { describe, expect, it } from 'vitest';
import {
  compareSemver,
  GitHubReleaseUpdater,
  parseSemver,
  parseSha256Sums,
  selectReleaseAssetForPlatform,
  type GitHubReleaseAsset,
} from './github-updater.js';
import type { FetchLike } from '../market/poe-ninja.js';

function makeRes(ok: boolean, status: number, body: unknown, textBody?: string) {
  return {
    ok,
    status,
    headers: { get: () => null },
    json: async () => body,
    text: async () => textBody ?? (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

describe('Semver & SHA-256 helpers', () => {
  it('parses and compares semantic versions including prereleases', () => {
    expect(parseSemver('v1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: null });
    expect(parseSemver('0.2.0-beta.1')).toEqual({
      major: 0,
      minor: 2,
      patch: 0,
      prerelease: 'beta.1',
    });
    expect(parseSemver('not-a-version')).toBeNull();

    expect(compareSemver('1.0.0', '0.9.9')).toBe(1);
    expect(compareSemver('0.9.9', '1.0.0')).toBe(-1);
    expect(compareSemver('1.2.0', '1.1.9')).toBe(1);
    expect(compareSemver('1.1.0', '1.2.0')).toBe(-1);
    expect(compareSemver('1.1.2', '1.1.1')).toBe(1);
    expect(compareSemver('1.1.1', '1.1.2')).toBe(-1);
    expect(compareSemver('1.0.0', '1.0.0-beta.2')).toBe(1);
    expect(compareSemver('1.0.0-beta.1', '1.0.0')).toBe(-1);
    expect(compareSemver('1.0.0-beta.2', '1.0.0-beta.1')).toBe(1);
    expect(compareSemver('1.0.0-alpha.1', '1.0.0-beta.1')).toBe(-1);
    expect(compareSemver('v0.1.0', '0.1.0')).toBe(0);
    expect(compareSemver('invalid', '0.1.0')).toBe(0);
  });

  it('parses SHA256SUMS.txt lines accurately', () => {
    const hashA = 'a'.repeat(64);
    const hashB = 'B'.repeat(64);
    const sums = parseSha256Sums(`
      ${hashA}  poetoolkit-0.2.0-Setup.exe
      ${hashB} *poetoolkit-0.2.0-x86_64.AppImage
      not-a-valid-line
    `);
    expect(sums['poetoolkit-0.2.0-setup.exe']).toBe(hashA);
    expect(sums['poetoolkit-0.2.0-x86_64.appimage']).toBe(hashB.toLowerCase());
  });
});

describe('selectReleaseAssetForPlatform', () => {
  const sampleAssets: GitHubReleaseAsset[] = [
    { name: 'SHA256SUMS.txt', browser_download_url: 'https://dl/sums', size: 256 },
    { name: 'poetoolkit-0.2.0-Portable.exe', browser_download_url: 'https://dl/portable', size: 100 },
    { name: 'poetoolkit-0.2.0-Setup.exe', browser_download_url: 'https://dl/setup', size: 120 },
    { name: 'poetoolkit-0.2.0-arm64.dmg', browser_download_url: 'https://dl/mac-arm', size: 130 },
    { name: 'poetoolkit-0.2.0-x64.dmg', browser_download_url: 'https://dl/mac-x64', size: 130 },
    { name: 'poetoolkit-0.2.0-x86_64.AppImage', browser_download_url: 'https://dl/appimage', size: 140 },
    { name: 'poetoolkit-0.2.0-x64.tar.gz', browser_download_url: 'https://dl/targz', size: 140 },
  ];

  it('selects platform-matched executables cleanly across Windows, macOS, and Linux', () => {
    expect(selectReleaseAssetForPlatform([], 'win32')).toBeNull();
    expect(selectReleaseAssetForPlatform(sampleAssets, 'win32')?.name).toBe('poetoolkit-0.2.0-Setup.exe');
    expect(
      selectReleaseAssetForPlatform(
        sampleAssets.filter((a) => !a.name.includes('Setup')),
        'win32',
      )?.name,
    ).toBe('poetoolkit-0.2.0-Portable.exe');

    expect(selectReleaseAssetForPlatform(sampleAssets, 'darwin', 'arm64')?.name).toBe(
      'poetoolkit-0.2.0-arm64.dmg',
    );
    expect(selectReleaseAssetForPlatform(sampleAssets, 'darwin', 'riscv')?.name).toBe(
      'poetoolkit-0.2.0-arm64.dmg',
    );
    expect(
      selectReleaseAssetForPlatform(
        [{ name: 'poetoolkit-0.2.0-mac.zip', browser_download_url: 'https://dl/zip', size: 50 }],
        'darwin',
        'x64',
      )?.name,
    ).toBe('poetoolkit-0.2.0-mac.zip');

    expect(selectReleaseAssetForPlatform(sampleAssets, 'linux')?.name).toBe(
      'poetoolkit-0.2.0-x86_64.AppImage',
    );
    expect(
      selectReleaseAssetForPlatform(
        sampleAssets.filter((a) => !a.name.endsWith('.AppImage')),
        'linux',
      )?.name,
    ).toBe('poetoolkit-0.2.0-x64.tar.gz');

    expect(selectReleaseAssetForPlatform(sampleAssets, 'freebsd')).toBeNull();
  });
});

describe('GitHubReleaseUpdater', () => {
  it('validates owner/repo format before issuing requests', async () => {
    const updater = new GitHubReleaseUpdater(async () => makeRes(true, 200, {}));
    const res = await updater.checkForUpdates({
      currentVersion: '0.1.0',
      githubRepo: 'not-valid',
      platform: 'win32',
    });
    expect(res.status).toBe('error');
    expect(res.error).toContain('owner/repo');
  });

  it('handles 404 (no releases yet), HTTP errors, and network failures gracefully', async () => {
    const notFoundUpdater = new GitHubReleaseUpdater(async () => makeRes(false, 404, {}));
    const res404 = await notFoundUpdater.checkForUpdates({
      currentVersion: '0.1.0',
      githubRepo: 'https://github.com/example/poetoolkit/',
      platform: 'win32',
    });
    expect(res404.status).toBe('up-to-date');
    expect(res404.githubRepo).toBe('example/poetoolkit');

    const errorUpdater = new GitHubReleaseUpdater(async () => makeRes(false, 502, {}));
    const res502 = await errorUpdater.checkForUpdates({
      currentVersion: '0.1.0',
      githubRepo: 'example/poetoolkit',
      platform: 'win32',
    });
    expect(res502.status).toBe('error');
    expect(res502.error).toContain('HTTP 502');

    const offlineUpdater = new GitHubReleaseUpdater(async () => {
      throw new Error('ENOTFOUND');
    });
    const resOffline = await offlineUpdater.checkForUpdates({
      currentVersion: '0.1.0',
      githubRepo: 'example/poetoolkit',
      platform: 'win32',
    });
    expect(resOffline.status).toBe('error');
    expect(resOffline.error).toContain('ENOTFOUND');
  });

  it('reports up-to-date when current version matches or exceeds latest tag', async () => {
    const updater = new GitHubReleaseUpdater(async () =>
      makeRes(true, 200, {
        tag_name: 'v0.1.0',
        html_url: 'https://github.com/example/poetoolkit/releases/tag/v0.1.0',
        published_at: '2026-12-01T00:00:00Z',
        assets: [],
      }),
    );
    const state = await updater.checkForUpdates({
      currentVersion: '0.1.0',
      githubRepo: 'example/poetoolkit',
      platform: 'win32',
    });
    expect(state.status).toBe('up-to-date');
    expect(state.latestVersion).toBe('0.1.0');
  });

  it('detects newer release, resolves platform asset, and fetches expected SHA-256 checksum', async () => {
    const expectedHash = 'f'.repeat(64);
    const fetcher: FetchLike = async (url) => {
      if (url.includes('/releases/latest')) {
        return makeRes(true, 200, {
          tag_name: 'v0.2.0',
          html_url: 'https://github.com/example/poetoolkit/releases/tag/v0.2.0',
          body: 'Added SQLite cache and cross-platform builds.',
          published_at: '2026-12-15T00:00:00Z',
          assets: [
            {
              name: 'poetoolkit-0.2.0-Setup.exe',
              browser_download_url: 'https://github.com/example/poetoolkit/releases/download/v0.2.0/poetoolkit-0.2.0-Setup.exe',
              size: 98_000_000,
            },
            {
              name: 'SHA256SUMS.txt',
              browser_download_url: 'https://github.com/example/poetoolkit/releases/download/v0.2.0/SHA256SUMS.txt',
              size: 128,
            },
          ],
        });
      }
      return makeRes(true, 200, '', `${expectedHash}  poetoolkit-0.2.0-Setup.exe\n`);
    };

    const updater = new GitHubReleaseUpdater(fetcher);
    const state = await updater.checkForUpdates({
      currentVersion: '0.1.0',
      githubRepo: 'example/poetoolkit',
      platform: 'win32',
      arch: 'x64',
    });

    expect(state.status).toBe('update-available');
    expect(state.latestVersion).toBe('0.2.0');
    expect(state.assetName).toBe('poetoolkit-0.2.0-Setup.exe');
    expect(state.expectedSha256).toBe(expectedHash);
    expect(state.releaseNotes).toContain('SQLite');
  });

  it('continues gracefully when optional SHA256SUMS.txt fetch fails', async () => {
    const fetcher: FetchLike = async (url) => {
      if (url.includes('/releases/latest')) {
        return makeRes(true, 200, {
          tag_name: 'v0.3.0',
          html_url: 'https://github.com/example/poetoolkit/releases/tag/v0.3.0',
          assets: [
            {
              name: 'poetoolkit-0.3.0-Setup.exe',
              browser_download_url: 'https://dl/setup.exe',
              size: 500,
            },
            {
              name: 'SHA256SUMS.txt',
              browser_download_url: 'https://dl/SHA256SUMS.txt',
              size: 64,
            },
          ],
        });
      }
      throw new Error('checksum timeout');
    };

    const updater = new GitHubReleaseUpdater(fetcher);
    const state = await updater.checkForUpdates({
      currentVersion: '0.1.0',
      githubRepo: 'example/poetoolkit',
      platform: 'win32',
    });

    expect(state.status).toBe('update-available');
    expect(state.expectedSha256).toBeUndefined();
  });
});
