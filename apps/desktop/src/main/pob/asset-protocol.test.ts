import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PobRuntimeVersionRecord } from '@poetoolkit/core';
import { createPobAssetHandler, pobAssetUrl } from './asset-protocol.js';

let dir: string;
let runtime: PobRuntimeVersionRecord;
let enabled = true;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pob-asset-'));
  const treeDir = path.join(dir, '0.26.0', 'src', 'TreeData', '1_0');
  fs.mkdirSync(treeDir, { recursive: true });
  fs.writeFileSync(path.join(treeDir, 'skills.webp'), Buffer.from('RIFF....WEBPVP8 '));
  fs.writeFileSync(path.join(treeDir, 'tree.lua'), 'return {}');
  fs.writeFileSync(path.join(dir, '0.26.0', 'secret.webp'), 'nope');
  runtime = {
    version: '0.26.0',
    tagName: 'v0.26.0',
    archiveSha256: 'a',
    manifestSha256: 'b',
    treeVersion: '1_0',
    installPath: path.join(dir, '0.26.0'),
    smokePassed: true,
    isActive: true,
    isBundled: true,
    installedAtMs: 1,
  };
});

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const handler = () =>
  createPobAssetHandler({ listRuntimes: () => [runtime], isEnabled: () => enabled });

describe('pob-asset protocol', () => {
  it('serves tree WebP sheets of an installed runtime via fixed host without IPv4 canonicalization', async () => {
    expect(pobAssetUrl('0.26.0', '1_0', 'skills.webp')).toBe('pob-asset://runtime/0.26.0/1_0/skills.webp');
    const res = await handler()(new Request(pobAssetUrl('0.26.0', '1_0', 'skills.webp')));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('cache-control')).toContain('max-age=');
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(Buffer.from(await res.arrayBuffer()).toString('latin1')).toBe('RIFF....WEBPVP8 ');
  });

  it('refuses anything but runtime/<runtimeVersion>/<treeVersion>/<sheet>.webp inside TreeData', async () => {
    const h = handler();
    const status = async (url: string) => (await h(new Request(url))).status;
    expect(await status('pob-asset://0.26.0/1_0/skills.webp')).toBe(400);
    expect(await status('pob-asset://runtime/0.26.0/1_0/tree.lua')).toBe(400);
    expect(await status('pob-asset://runtime/0.26.0/../secret.webp')).toBe(400);
    expect(await status('pob-asset://runtime/0.26.0/1_0/%2E%2E%2Fsecret.webp')).toBe(400);
    expect(await status('pob-asset://runtime/0.26.0/1_0/%ZZ.webp')).toBe(400);
    expect(await status('pob-asset://runtime/0.26.0/latest/skills.webp')).toBe(400);
    expect(await status('pob-asset://runtime/0.26.0/1_0/missing.webp')).toBe(404);
    expect(await status('pob-asset://runtime/9.9.9/1_0/skills.webp')).toBe(404);
  });

  it('serves nothing while the plugin is disabled', async () => {
    enabled = false;
    try {
      expect((await handler()(new Request(pobAssetUrl('0.26.0', '1_0', 'skills.webp')))).status).toBe(403);
    } finally {
      enabled = true;
    }
  });
});
