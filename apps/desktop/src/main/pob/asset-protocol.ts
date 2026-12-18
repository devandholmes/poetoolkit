/**
 * `pob-asset://` protocol: serves upstream passive tree artwork sheets (WebP) from an installed
 * PathOfBuilding-PoE2 runtime to the renderer, so the tree canvas can draw node icons, frames, and
 * ascendancy portraits without loading files from arbitrary disk paths.
 *
 * URL shape: `pob-asset://<runtimeVersion>/<treeVersion>/<sheet>.webp`, e.g.
 * `pob-asset://0.26.0/1_0/skills.webp`. Responses are immutable (a runtime version's files never
 * change in place), restricted to `.webp` files inside that runtime's `src/TreeData/<treeVersion>/`.
 *
 * @module
 */
import fs from 'node:fs';
import path from 'node:path';
import { POB_ASSET_HOST, POB_ASSET_SCHEME, pobAssetUrl, type PobRuntimeVersionRecord } from '@poetoolkit/core';

export { POB_ASSET_HOST, POB_ASSET_SCHEME, pobAssetUrl };

const TREE_VERSION_RE = /^\d+_\d+$/;
const SHEET_FILE_RE = /^[A-Za-z0-9._-]+\.webp$/;

/** Privileges for `protocol.registerSchemesAsPrivileged` (must run before the app is ready). */
export const POB_ASSET_SCHEME_PRIVILEGES = {
  scheme: POB_ASSET_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
} as const;

/** Dependencies of {@link createPobAssetHandler}. */
export interface PobAssetHandlerDeps {
  /** Installed runtime versions (from SQLite `pob_runtime_versions`). */
  listRuntimes: () => PobRuntimeVersionRecord[];
  /** Whether the `pob` plugin is enabled (nothing is served while it is disabled). */
  isEnabled: () => boolean;
}

function textResponse(status: number, body: string): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

/**
 * Creates the `protocol.handle` callback for {@link POB_ASSET_SCHEME}. Resolution is strict: the
 * host must be {@link POB_ASSET_HOST}, the path must be `<runtimeVersion>/<treeVersion>/<sheet>.webp`,
 * and the real resolved file must stay inside that runtime's `src/TreeData/` folder.
 *
 * @param deps - Runtime lookup and plugin enablement.
 * @returns A request handler returning the sheet bytes or a 4xx response.
 */
export function createPobAssetHandler(deps: PobAssetHandlerDeps): (request: Request) => Promise<Response> {
  return async (request) => {
    if (!deps.isEnabled()) return textResponse(403, 'Path of Building plugin is disabled.');
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return textResponse(400, 'Bad URL.');
    }
    if (url.hostname.toLowerCase() !== POB_ASSET_HOST) {
      return textResponse(400, `Expected pob-asset://${POB_ASSET_HOST}/<runtime>/<treeVersion>/<sheet>.webp`);
    }
    let parts: string[];
    try {
      parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    } catch {
      return textResponse(400, 'Malformed URL encoding.');
    }
    if (parts.length !== 3 || !TREE_VERSION_RE.test(parts[1]) || !SHEET_FILE_RE.test(parts[2])) {
      return textResponse(400, `Expected pob-asset://${POB_ASSET_HOST}/<runtime>/<treeVersion>/<sheet>.webp`);
    }
    const [runtimeVersion, treeVersion, sheetFile] = parts;
    const runtime = deps
      .listRuntimes()
      .find((r) => r.version.toLowerCase() === runtimeVersion.toLowerCase());
    if (!runtime) return textResponse(404, 'Unknown runtime version.');

    const treeRoot = path.resolve(runtime.installPath, 'src', 'TreeData');
    const filePath = path.resolve(treeRoot, treeVersion, sheetFile);
    if (!filePath.startsWith(`${treeRoot}${path.sep}`)) return textResponse(400, 'Bad path.');
    try {
      const [realRoot, realFile] = await Promise.all([
        fs.promises.realpath(treeRoot),
        fs.promises.realpath(filePath),
      ]);
      if (!realFile.startsWith(`${realRoot}${path.sep}`)) {
        return textResponse(400, 'Bad path.');
      }
      const data = await fs.promises.readFile(realFile);
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'content-type': 'image/webp',
          'cache-control': 'public, max-age=86400',
        },
      });
    } catch {
      return textResponse(404, 'Sheet not found.');
    }
  };
}
