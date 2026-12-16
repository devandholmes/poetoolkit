# Path of Building upkeep

The `pob` plugin stays current with Path of Exile 2 patches without app releases: everything it
needs comes from upstream [PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2)
releases, one source with one version.

| What | Where it comes from |
| :--- | :--- |
| Calculation engine and build math | `src/**/*.lua` and `runtime/lua/` of the release |
| Passive tree nodes, positions, connections | `src/TreeData/<tree>/tree.lua` (read by upstream `PassiveTree.lua`) |
| Node icons, frames, ascendancy portraits | `src/TreeData/<tree>/*.webp`, located through `spriteCoords` in `tree.lua` |

## The normal path (no work)

1. **In the app**, the updater checks GitHub Releases, downloads the release, verifies every file
   against upstream `manifest.xml`, runs a headless smoke calculation, and activates it. Tree data
   and artwork update together with the math, so they can never disagree.
2. **In CI**, `.github/workflows/pob-upstream-sync.yml` runs daily. When upstream publishes a new
   release it re-pins `resources/pob-fallback.lock.json`, builds the snapshot from it, runs
   `scripts/pob-runtime-report.mjs`, and opens a pull request whose body is the report. A clean
   report (`ok`) only needs a merge.

## The bundled offline snapshot

Installers ship a snapshot of one upstream release so PoB works offline on first launch. It is a
**generated build artifact, never committed** (a snapshot is 5–13 MB and git cannot delta most
of it, so committing one per upstream release would bloat every clone). The repository commits
only `resources/pob-fallback.lock.json`: the pinned tag and the SHA-256 of the snapshot's file
set.

- `npm run pob:bundle` builds `resources/pob-fallback.zip` from the lock (a no-op when it is
  current) and fails if the downloaded content no longer matches the pinned hash. Run it once for
  local `npm run dev` sessions that need the offline runtime; release builds
  (`scripts/build-release.mjs`) run it before packaging.
- `node scripts/sync-pob-fallback.mjs --latest` (or `--tag vX.Y.Z`) re-pins the lock. Re-pin the
  same tag after changing the runtime file allowlist on purpose.
- Builds of the same lock are byte-identical, so an app update only re-extracts the bundled
  runtime when its content actually changed.

## When something needs attention

A pull request labelled `pob-upkeep:needs-agent`, or Settings → Path of Building showing tree
artwork as `degraded` / `unsupported`, means upstream changed something the bridge does not
understand yet. Art problems never block an update: affected nodes are drawn as plain shapes.

Get the full report, with sample keys and fix hints:

- **Settings → Path of Building → Copy artwork report** (paste it to an agent with this page);
- the dev log line `[POB] assets:report`;
- `npm run pob:report -- --out report.json --md report.md` after `npm run build` and
  `npm run pob:bundle` (add `--zip <path>` to check another snapshot, e.g. one made with
  `node scripts/sync-pob-fallback.mjs --tag vX.Y.Z --out <path> --lock <scratch lock path>`).

After any fix, re-run the report script until the latest tree is `ok`, then run `npm run ci`.

### Issue codes

Each issue in the report has a stable `code`, a `severity`, affected `samples`, and a `fixHint`.

**`BRIDGE_FIELD_MISSING`** — the tree export did not produce `art` or `nodeOverlay`. Upstream
renamed or moved a table that `__poetoolkit_export_tree` reads. Compare
`apps/desktop/src/main/pob/lua-transpiler.ts` (`POB_LUA_BRIDGE_SCRIPT`) with upstream
`src/Classes/PassiveTree.lua` (look for `spriteCoords`, `nodeOverlay`, `ascendNameMap`).

**`UNSUPPORTED_ART_FORMAT`** — `info` for trees before 1.0 (DDS textures; expected, no action).
As an `error` on a new tree it means upstream changed its artwork format: find how the new
`tree.lua` describes sheets, export that in the bridge, extend `isPobTreeArtPath` in
`packages/core/src/pob/runtime-files.ts` if the files have a new extension, and teach
`packages/core/src/pob/tree-art.ts` to read it.

**`MISSING_SHEET_FILE`** — `spriteCoords` names a sheet that was not extracted. Upstream added or
renamed a sheet file: update `isPobTreeArtPath`, then re-pin with
`node scripts/sync-pob-fallback.mjs --tag <current tag>`.

**`UNRESOLVED_NODE_ICON` / `UNRESOLVED_NODE_FRAME`** — node icon or frame keys do not match any
sprite. Check how upstream now sets `node.icon` and `node.overlay` (`PassiveTree.lua`,
`ProcessNode` / `GetNodeTargetSize`) and the `icon`, `frame`, `iconSize`, and `frameSize` fields the
bridge exports.

**`UNRESOLVED_ASCENDANCY_ART` / `MISSING_ASCENDANCY_ART`** — a portrait key does not resolve, or
an ascendancy (often a new one) has no `background`. Check `classes[].ascendancies[].background`
in `tree.lua` and the `ascendancyBackgrounds` export.

**`UNKNOWN_NODE_FLAG`** — upstream nodes carry an `is*` flag the bridge does not classify (a new
node type). Decide what it means from upstream `PassiveTree.lua`, handle it in the bridge's kind
detection and, if it affects allocation, in `packages/core/src/pob/tree-graph.ts`
(`findShortestPathToNode`); then add it to `POB_KNOWN_NODE_FLAGS` in `tree-art.ts`.

### When the smoke calculation fails

The report's smoke line (and the in-app updater) fails when upstream Lua no longer runs in the
headless engine. Usual causes:

- **New Lua syntax** (Pluto/LuaJIT extensions): extend `transpilePobLua` in
  `apps/desktop/src/main/pob/lua-transpiler.ts` and add a case to `lua-transpiler.test.ts`.
- **A new SimpleGraphic host call** at boot: add a stub to `POB_LUA_COMPAT_PRELUDE`.
- **Renamed build internals** read by `extractSummary` or the bridge functions.
- **Missing files**: `manifest.xml verification failed (… missing …)` means upstream moved runtime
  files outside the allowlist in `packages/core/src/pob/runtime-files.ts`.

Until a fix ships, users keep the last verified runtime: the updater never activates a release that
fails verification, remembers it as rejected (Settings shows the reason; automatic installs skip it,
a manual install retries it), and if an active runtime later fails to boot it switches back to the
last verified one by itself.

## Pinning

Activating a version from Settings → Path of Building pins it (`pinnedRuntimeVersion`): automatic
installs and newer bundled snapshots do not switch away from it until **Unpin** is pressed or a
release is installed manually.
