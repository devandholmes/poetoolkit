#!/usr/bin/env node
/**
 * Multi-platform application icon generator for PoEToolkit.
 *
 * Reads the canonical vector source `assets/icon.svg` and uses Electron's
 * built-in Chromium renderer (zero external native image dependencies) to emit:
 *   - `assets/icon.png` (1024×1024 master PNG)
 *   - `build/icon.png` (512×512 standard Linux/Electron PNG)
 *   - `build/icons/{16,24,32,48,64,128,256,512,1024}x*.png` (full PNG icon set)
 *   - `build/icon.ico` (multi-resolution Windows ICO: 16, 24, 32, 48, 64, 128, 256px)
 *   - `build/icon.icns` (multi-resolution macOS ICNS: icp4/icp5/icp6/ic07/ic08/ic09/ic10)
 *   - `apps/desktop/src/renderer/src/assets/icon.svg` (UI header/about vector asset)
 *
 * Usage:
 *   npm run icons
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SVG_PATH = path.join(ROOT_DIR, 'assets', 'icon.svg');
const ASSETS_PNG_PATH = path.join(ROOT_DIR, 'assets', 'icon.png');
const BUILD_DIR = path.join(ROOT_DIR, 'build');
const BUILD_ICONS_DIR = path.join(BUILD_DIR, 'icons');
const RENDERER_SVG_PATH = path.join(
  ROOT_DIR,
  'apps',
  'desktop',
  'src',
  'renderer',
  'src',
  'assets',
  'icon.svg',
);

const ALL_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const ICNS_CHUNKS = [
  { type: 'icp4', size: 16 },
  { type: 'icp5', size: 32 },
  { type: 'icp6', size: 64 },
  { type: 'ic07', size: 128 },
  { type: 'ic08', size: 256 },
  { type: 'ic09', size: 512 },
  { type: 'ic10', size: 1024 },
];

/**
 * Encodes an array of `{ size, png: Buffer }` entries into a standard Windows `.ico` container
 * (PNG-compressed entries supported natively by Windows Vista/7/10/11 & electron-builder/rcedit).
 */
function buildWindowsIco(entries) {
  const count = entries.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  let offset = headerSize + count * dirEntrySize;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Type = 1 (ICON)
  header.writeUInt16LE(count, 4);

  const dirBuffers = [];
  const dataBuffers = [];

  for (const { size, png } of entries) {
    const dir = Buffer.alloc(dirEntrySize);
    dir.writeUInt8(size >= 256 ? 0 : size, 0); // Width (0 encodes 256)
    dir.writeUInt8(size >= 256 ? 0 : size, 1); // Height (0 encodes 256)
    dir.writeUInt8(0, 2); // Color palette count
    dir.writeUInt8(0, 3); // Reserved
    dir.writeUInt16LE(1, 4); // Color planes
    dir.writeUInt16LE(32, 6); // Bits per pixel (RGBA)
    dir.writeUInt32LE(png.length, 8); // Image byte size
    dir.writeUInt32LE(offset, 12); // Offset to PNG payload

    dirBuffers.push(dir);
    dataBuffers.push(png);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirBuffers, ...dataBuffers]);
}

/**
 * Encodes standard PNG icon chunks into a valid macOS `.icns` container.
 */
function buildMacIcns(chunks) {
  const chunkBuffers = [];
  let totalLength = 8; // 'icns' magic (4) + uint32BE total length (4)

  for (const { type, png } of chunks) {
    const chunkHeader = Buffer.alloc(8);
    chunkHeader.write(type, 0, 4, 'ascii');
    chunkHeader.writeUInt32BE(8 + png.length, 4);
    chunkBuffers.push(chunkHeader, png);
    totalLength += 8 + png.length;
  }

  const fileHeader = Buffer.alloc(8);
  fileHeader.write('icns', 0, 4, 'ascii');
  fileHeader.writeUInt32BE(totalLength, 4);

  return Buffer.concat([fileHeader, ...chunkBuffers]);
}

// Worker mode executed inside Electron to rasterize SVG -> exact pixel PNG buffers via Chromium canvas
async function runElectronRasterizer() {
  const { app, BrowserWindow } = await import('electron');
  app.disableHardwareAcceleration();
  await app.whenReady();

  const svgText = fs.readFileSync(SVG_PATH, 'utf8');
  const svgDataUri = `data:image/svg+xml;base64,${Buffer.from(svgText, 'utf8').toString('base64')}`;

  const win = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    webPreferences: {
      offscreen: true,
      contextIsolation: false,
      nodeIntegration: false,
    },
  });

  await win.loadURL('data:text/html,<!doctype html><html><body style="margin:0;background:transparent"></body></html>');

  fs.mkdirSync(BUILD_ICONS_DIR, { recursive: true });
  const pngBySize = new Map();

  for (const size of ALL_SIZES) {
    const dataUrl = await win.webContents.executeJavaScript(`
      new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = ${size};
          canvas.height = ${size};
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.clearRect(0, 0, ${size}, ${size});
          ctx.drawImage(img, 0, 0, ${size}, ${size});
          resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = (e) => reject(new Error('Failed to render SVG at ${size}px'));
        img.src = ${JSON.stringify(svgDataUri)};
      })
    `);
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    const pngBuffer = Buffer.from(base64, 'base64');
    pngBySize.set(size, pngBuffer);
    fs.writeFileSync(path.join(BUILD_ICONS_DIR, `${size}x${size}.png`), pngBuffer);
  }

  // Write canonical master PNGs
  fs.writeFileSync(ASSETS_PNG_PATH, pngBySize.get(1024));
  fs.writeFileSync(path.join(BUILD_DIR, 'icon.png'), pngBySize.get(512));

  // Write multi-resolution Windows .ico (16, 24, 32, 48, 64, 128, 256)
  const icoBuffer = buildWindowsIco(
    ICO_SIZES.map((size) => ({ size, png: pngBySize.get(size) })),
  );
  fs.writeFileSync(path.join(BUILD_DIR, 'icon.ico'), icoBuffer);

  // Write multi-resolution macOS .icns (16..1024)
  const icnsBuffer = buildMacIcns(
    ICNS_CHUNKS.map(({ type, size }) => ({ type, png: pngBySize.get(size) })),
  );
  fs.writeFileSync(path.join(BUILD_DIR, 'icon.icns'), icnsBuffer);

  // Sync canonical SVG into renderer assets for in-app header & About branding
  fs.mkdirSync(path.dirname(RENDERER_SVG_PATH), { recursive: true });
  fs.copyFileSync(SVG_PATH, RENDERER_SVG_PATH);

  console.log('Generated PoEToolkit multi-platform icon assets:');
  console.log(`  - ${path.relative(ROOT_DIR, ASSETS_PNG_PATH)} (1024x1024)`);
  console.log(`  - ${path.relative(ROOT_DIR, path.join(BUILD_DIR, 'icon.ico'))} (${ICO_SIZES.join(', ')}px layers, ${icoBuffer.length} bytes)`);
  console.log(`  - ${path.relative(ROOT_DIR, path.join(BUILD_DIR, 'icon.icns'))} (${ICNS_CHUNKS.map((c) => c.size).join(', ')}px layers, ${icnsBuffer.length} bytes)`);
  console.log(`  - ${path.relative(ROOT_DIR, BUILD_ICONS_DIR)}/ (${ALL_SIZES.length} PNG sizes)`);
  console.log(`  - ${path.relative(ROOT_DIR, RENDERER_SVG_PATH)}`);

  win.destroy();
  app.exit(0);
}

if (process.env.POETOOLKIT_ICON_WORKER === '1') {
  runElectronRasterizer().catch((err) => {
    console.error('[generate-icons] Worker error:', err);
    process.exit(1);
  });
} else {
  if (!fs.existsSync(SVG_PATH)) {
    console.error(`[generate-icons] Source SVG not found: ${SVG_PATH}`);
    process.exit(1);
  }
  const require = createRequire(import.meta.url);
  const electronBin = require('electron');
  const res = spawnSync(electronBin, [__filename], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      POETOOLKIT_ICON_WORKER: '1',
    },
    stdio: 'inherit',
  });
  process.exit(res.status ?? 1);
}
