/**
 * App version and runtime icon resolution for the Main process.
 *
 * @module
 */
import fs from 'node:fs';
import path from 'node:path';
import { app, nativeImage } from 'electron';
import { POETOOLKIT_VERSION } from '@poetoolkit/core';

/**
 * Returns the version shown in the tray, the window, and `app:getInitialState`.
 *
 * During `npm run dev` Electron reports its own version unless packaged, so unpackaged runs use
 * `POETOOLKIT_VERSION`.
 *
 * @returns The packaged app version, or `POETOOLKIT_VERSION` when unpackaged.
 */
export function resolveAppVersion(): string {
  return app.isPackaged ? app.getVersion() : POETOOLKIT_VERSION;
}

/**
 * Resolves the PoEToolkit icon in both dev (`npm run dev`) and packaged Installed/Portable
 * executables (`asarUnpack/assets/*`).
 *
 * @param variant - `window` for the window/taskbar icon, `tray` for the 16 px tray icon.
 * @returns The first non-empty candidate image, or `undefined` when none exists.
 */
export function resolveRuntimeIcon(variant: 'window' | 'tray'): Electron.NativeImage | undefined {
  const appPath = app.getAppPath();
  const unpackedBase = appPath.replace(/app\.asar$/i, 'app.asar.unpacked');
  const candidates =
    variant === 'tray'
      ? [
          path.join(unpackedBase, 'assets', 'tray-icon.png'),
          path.join(appPath, 'assets', 'tray-icon.png'),
          path.resolve(__dirname, '../../../../build/icons/64x64.png'),
          path.resolve(__dirname, '../../../../build/icon.png'),
        ]
      : [
          ...(process.platform === 'win32'
            ? [
                path.join(unpackedBase, 'assets', 'icon.ico'),
                path.join(appPath, 'assets', 'icon.ico'),
                path.resolve(__dirname, '../../../../build/icon.ico'),
              ]
            : []),
          path.join(unpackedBase, 'assets', 'app-icon.png'),
          path.join(appPath, 'assets', 'app-icon.png'),
          path.resolve(__dirname, '../../../../build/icons/256x256.png'),
          path.resolve(__dirname, '../../../../build/icon.png'),
        ];

  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const img = nativeImage.createFromPath(filePath);
        if (!img.isEmpty()) return img;
      }
    } catch {
      // Try next candidate
    }
  }
  return undefined;
}
