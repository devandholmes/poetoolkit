# Architecture and design

How PoEToolkit is put together, how a plugin moves through its lifecycle, and how the built-in
plugins talk to the host. Read this before changing anything outside a single plugin.

## The three packages

PoEToolkit is an npm-workspaces TypeScript monorepo with three packages and one strict
dependency direction: `desktop → native-os → core`.

| Package | Path | Owns | May import |
| :--- | :--- | :--- | :--- |
| `@poetoolkit/core` | `packages/core` | Domain logic (item parser, market, regex, stash, codex, updater), the plugin system ({js:obj}`PluginRegistry`), settings schemas, ToS guardrails, the structured logger. | `zod` only. **No** `electron`, `node:*`, or OS modules. |
| `@poetoolkit/native-os` | `packages/native-os` | OS-agnostic contracts ({js:obj}`INativeOSBridge`), Windows adapters, Linux/macOS stubs, the `Client.txt` watcher, the `node:sqlite` store. | `core`, `node:*`, optional native addons. |
| `@poetoolkit/desktop` | `apps/desktop` | Electron Main (bootstrap, IPC, tray, hotkeys), the preload bridge, and the React renderer that hosts plugin UIs. | `core`, `native-os` (only through {js:obj}`createNativeOSBridge`). |

Three invariants follow from this layout, and code review enforces them:

1. **`@poetoolkit/core` is pure TypeScript.** It runs unchanged in Vitest, the Main process,
   and the renderer bundle, which is what keeps it at ≥90% test coverage.
2. **The OS boundary is an interface.** `apps/desktop` never imports
   `packages/native-os/src/windows/*`; every OS capability is declared in
   `packages/native-os/src/interfaces.ts` first, implemented for Windows, and stubbed for other
   platforms.
3. **Plugins are fault-isolated.** Plugin config is validated by its own Zod schema in Main,
   lifecycle-hook failures are recorded rather than thrown, and every plugin React surface is
   wrapped in `<PluginErrorBoundary>`.

## Tech stack

| Layer | Technology | Why |
| :--- | :--- | :--- |
| Desktop shell | Electron `^39` + `electron-vite` | Transparent frameless overlays bound to the game window. Electron ≥38 includes the fix for the Windows frameless/transparent DWM title-bar strip. |
| Renderer | React 19, Tailwind CSS v4, Framer Motion, Lucide | Fast composition of dark, non-intrusive HUD and card UIs. |
| Client state | Zustand 5 ({js:obj}`useToolkitStore`) | One store hydrated over IPC and kept live by push events. |
| Validation | Zod 3 | One schema gives runtime validation, defaults, and the TypeScript type of every setting and plugin config. |
| Storage | `node:sqlite` (`DatabaseSync`), WAL mode | No native addon to compile; settings, drafts, API caches, and stash snapshots in one file. |
| Windows native | `electron-overlay-window`, `uiohook-napi` | Window-bound overlay and low-level hotkeys without reading game memory or injecting DLLs. |
| Tests | Vitest 3 + v8 coverage | ≥90% lines/statements/functions and ≥85% branches across `core` and `native-os`. |
| Docs | TypeDoc → Sphinx (Furo, MyST) | TSDoc comments in the source are the API reference; see {doc}`../contributing/documentation`. |

## Repository layout

```text
poetoolkit/
├── packages/
│   ├── core/src/
│   │   ├── plugins/       # types, define, registry, errors, hotkeys, builtins (+ wiring tests)
│   │   ├── modules/       # AppSettings Zod schema, hotkey and module IDs
│   │   ├── overlay/       # Panel anchors, default layouts, size limits, layout engine
│   │   ├── item-parser/   # Ctrl+C / Ctrl+Alt+C tooltip parser and samples
│   │   ├── market/        # Trade2 client, poe.ninja, rate limiter, sell estimator, URLs
│   │   ├── regex/         # 250-char search compiler, item/stat builder, vendor hubs
│   │   ├── stash/         # Public stash indexer and Stash Rail row mapping
│   │   ├── codex/         # Offline codex and poe2wiki.net client
│   │   ├── tos/           # GGG Terms of Service guardrails
│   │   ├── logging/       # Structured, secret-redacting logger
│   │   ├── updater/       # GitHub Releases checks and SHA-256 parsing
│   │   └── version.ts     # POETOOLKIT_VERSION, repo slug, User-Agent
│   └── native-os/src/
│       ├── interfaces.ts  # Every OS contract
│       ├── factory.ts     # createNativeOSBridge()
│       ├── windows/       # Windows adapters (overlay, input, browser, paths)
│       ├── stubs/         # Linux/macOS companion-mode adapters
│       ├── storage/       # LocalSqliteStore
│       ├── client-log-watcher.ts
│       └── league-detector.ts
├── apps/desktop/src/
│   ├── main/
│   │   ├── index.ts       # App lifecycle: whenReady → bootstrap, shutdown cleanup
│   │   ├── bootstrap.ts   # Startup order; builds the MainContext
│   │   ├── context.ts     # MainContext: the explicit host context every module receives
│   │   ├── ipc/           # handle-ipc.ts + one register…Handlers(ctx) per channel area
│   │   ├── services/      # Economy, leagues, stash, account detection, startup tasks
│   │   ├── hotkeys.ts     # Manifest-derived hotkey registration and dispatch
│   │   ├── tray.ts        # Tray icon; plugin entries generated from manifests
│   │   ├── bridge-events.ts   # Overlay status and Client.txt events → renderer
│   │   ├── window.ts      # Hardened overlay BrowserWindow
│   │   ├── settings-migrations.ts # One-time AppSettings migrations (appliedMigrations)
│   │   ├── testing/       # electron mock + fake MainContext for *.test.ts
│   │   ├── diagnostics.ts # Smoke test and screenshot capture runs
│   │   └── ipc-contract.ts, settings-store.ts, updater.ts, debug-logger.ts
│   ├── preload/           # contextBridge → window.poetoolkit
│   └── renderer/src/
│       ├── App.tsx        # HUD / interactive / companion host shell
│       ├── plugins/       # RendererPluginDescriptor per plugin + RENDERER_PLUGINS
│       ├── components/    # Feature panels, SettingsPanel, FloatingOverlayCard, PluginErrorBoundary
│       └── store/         # useToolkitStore (Zustand)
├── docs/                  # This site (Sphinx + MyST), tested examples, tsapi extension
├── scripts/               # icons, release packaging, smoke test, docs API extractor
└── .github/workflows/     # ci.yml, release.yml, docs.yml
```

## The plugin model

A plugin is two declarations that share one ID:

- a **core definition** ({js:obj}`PluginDefinition`, created with {js:obj}`definePlugin`) in
  `@poetoolkit/core`: a {js:obj}`PluginManifest`, a Zod `configSchema` with its
  `defaultConfig`, and optional lifecycle hooks. It runs in the Main process.
- a **renderer descriptor** ({js:obj}`RendererPluginDescriptor`, created with
  {js:obj}`defineRendererPlugin`): the React panel, an isolated Settings tab, and optional HUD
  widgets. It runs in the renderer.

The host derives everything else from those two declarations: the Settings card and toggle, the
dynamic Settings tab, persistence, the navigation tab and floating card, hotkey registration
(from `manifest.hotkeyAction`), the Settings → Hotkeys and Panel Layouts rows, and error isolation.

### Lifecycle

The {js:obj}`PluginRegistry` in Main owns every plugin and moves it through
{js:obj}`PluginLifecycleStatus`:

```mermaid
stateDiagram-v2
    [*] --> registered: register(def)
    registered --> initialized: initializeAll() runs onInit
    registered --> error: onInit throws (HOOK_FAILED)
    initialized --> enabled: wanted and dependencies enabled, onEnable
    initialized --> disabled: not wanted, or dependency missing
    enabled --> disabled: setEnabled(id, false), onDisable (cascades to dependents)
    disabled --> enabled: setEnabled(id, true), onEnable
    enabled --> enabled: updatePluginConfig(), onConfigChange
    enabled --> error: hook throws (HOOK_FAILED)
    error --> enabled: setEnabled(id, true) succeeds
    enabled --> [*]: disposeAll(), onDisable then onDispose
    disabled --> [*]: disposeAll(), onDispose
```

Rules the registry guarantees, in order of importance:

1. **Hooks never crash the host.** A throwing hook is caught; the plugin goes to `error` with
   `lastErrorCode: 'HOOK_FAILED'` and every other plugin keeps running.
2. **Dependencies are ordered.** `initializeAll` and `disposeAll` walk plugins in topological
   order (reverse for dispose). Cycles are rejected with `CIRCULAR_DEPENDENCY`.
3. **Disabling cascades.** Disabling a plugin first disables every enabled plugin that lists it
   in `dependencies`; enabling requires every dependency to be enabled (`MISSING_DEPENDENCIES`).
4. **Config is always valid.** Persisted configs are re-validated on boot (falling back to
   defaults with `INVALID_SAVED_CONFIG`); patches are merged then validated, and invalid patches
   are rejected with `INVALID_CONFIG` while the previous config stays in place.

Every rejection is a {js:obj}`PluginRegistryError` with a stable code; see
{doc}`../reference/errors`.

## Execution lifecycle

### The Main process

`apps/desktop/src/main/index.ts` only wires the Electron app lifecycle: it calls `bootstrap()`
once Electron is ready and releases the long-lived resources on `window-all-closed` and
`will-quit`. Everything else is split into modules that never keep module-level mutable state.
Instead, `bootstrap.ts` builds one {js:obj}`MainContext` (the plugin registry, settings store,
`LocalSqliteStore`, native bridge, network {js:obj}`MainServices`, dev logger, mutable
{js:obj}`MainRuntimeState`, and a main-window getter) and passes it to each module:

| Module | Receives `ctx` to |
| :--- | :--- |
| `ipc/<area>.ts` | Register one channel area with `register<Area>Handlers(ctx)`, each handler through {js:obj}`HandleIpc` from {js:obj}`createHandleIpc`. Areas: `app`, `plugins`, `settings` (with `leagues:*`), `storage`, `updater`, `system` (with `actions:*`), `overlay`, `market`, `regex`, `stash`, `codex` (with `wiki:*`). |
| `services/*.ts` | Share economy, league, stash, and account logic between IPC handlers, hotkeys, and startup tasks. |
| `hotkeys.ts` | Register hotkeys with {js:obj}`resolveHotkeyBindings` and dispatch actions. |
| `tray.ts` | Build the tray menu: host entries plus one entry per hotkey-owning plugin, labelled `manifest.trayLabel`. |
| `bridge-events.ts` | Forward overlay status and `Client.txt` events to the renderer and react to them. |

Plugin toggles and hotkey changes reach the hotkey and tray modules through
`ctx.registerHotkeys()` and `ctx.refreshTrayMenu()`, so the IPC handlers do not import them.

The generic plugin IPC handlers name no plugin. Plugin reactions to `Client.txt` events are
declared in `manifest.autoOpenTriggers` and resolved with {js:obj}`findAutoOpenTrigger`. The
`regex-builder` toggles live only in its plugin config; the deprecated `settings.vendorAutomation`
and `stashSearch` toggle fields are read once by `settings-migrations.ts` and never again.
Main-process modules are unit-tested with the fakes in `main/testing/`.

### Startup

`apps/desktop/src/main/bootstrap.ts` boots in this order:

1. Create the dev logger (on in development, off in packaged builds) and, when packaged, the
   Content-Security-Policy header hook.
2. {js:obj}`createNativeOSBridge` for the current OS.
3. Open {js:obj}`LocalSqliteStore` (`<userData>/poetoolkit.sqlite`, WAL), prune expired API
   cache rows, and load settings (SQLite `kv_state` with a `settings.json` mirror).
4. {js:obj}`createDefaultPluginRegistry`, then {js:obj}`PluginRegistry.initializeAll` with
   `settings.plugins` (after the one-time `settings-migrations.ts`); persist
   the result with {js:obj}`PluginRegistry.exportPersistedStates` and forward every
   {js:obj}`PluginRegistry.onChange` to the renderer as `event:pluginsChanged`.
5. Construct the network services (poe.ninja, Trade2, public stash, wiki, updater) on Electron
   `net.fetch`, assemble the {js:obj}`MainContext`, and hydrate the services from SQLite caches.
6. Register IPC handlers, create the window and tray, subscribe to overlay status and
   `Client.txt` events.
7. Attach the overlay to the `Path of Exile 2` window, start the input adapter, and register
   hotkeys with {js:obj}`resolveHotkeyBindings`.
8. Start tailing `Client.txt`, then run background startup tasks (league detection, account
   detection or stale-stash sync, expired Trade2 registries, the throttled update check). The
   smoke test and screenshot capture runs (`diagnostics.ts`) replace this step and exit when done.

The renderer calls {js:obj}`ToolkitState.initialize <ToolkitState>`, which fetches
{js:obj}`InitialAppState` over `app:getInitialState` and subscribes to every `on*` event of
{js:obj}`PoeToolkitDesktopApi`.

### Runtime plugin toggle

```mermaid
sequenceDiagram
    participant U as User (Settings → General)
    participant S as useToolkitStore
    participant M as Electron Main (IPC)
    participant R as PluginRegistry
    participant DB as Settings (SQLite)

    U->>S: toggle regex-builder off
    S->>M: invoke('plugins:setEnabled', 'regex-builder', false)
    M->>R: setEnabled('regex-builder', false)
    R->>R: cascade-disable dependents, run onDisable
    R-->>M: snapshot (and onChange → event:pluginsChanged)
    M->>DB: persist settings.plugins
    M->>M: re-register hotkeys, rebuild tray menu
    M-->>S: { ok, plugins, settings }
    S->>S: drop nav tab, Settings tab, HUD widgets
```

### Hotkey to panel

1. The input adapter (or a tray menu entry) fires a logical action from {js:obj}`HotkeyAction`;
   `hotkeys.ts` handles both.
2. Main looks up the owning plugin with {js:obj}`findPluginByHotkeyAction`. If it is disabled,
   Main sends a toast instead.
3. Built-in special cases run (price check copies the hovered item and parses it); any other
   plugin action opens the panel whose module ID is the plugin ID.
4. Main sends `event:hotkeyTriggered` ({js:obj}`HotkeyTriggeredEvent`) and switches the overlay
   to `interactive` when the game is attached, or to `companion` otherwise.

### Config change

`SettingsTabComponent` calls `onUpdateConfig(patch)` → store → `plugins:updateConfig` → the
registry merges and validates the patch, calls `onConfigChange`, and emits a new snapshot → Main
persists `settings.plugins` → every subscribed component re-renders from the new snapshot.

## Overlay modes

{js:obj}`OverlayMode` has four values, managed by the overlay adapter:

| Mode | When | Behaviour |
| :--- | :--- | :--- |
| `companion` | Game not running | Normal frameless window with navigation and league picker. |
| `hud-passthrough` | Game focused | Click-through; only HUD widgets render. Hover-interactive widgets temporarily capture the mouse and hand their bounds to Main's 80 ms cursor watchdog, which restores click-through when the cursor leaves. |
| `interactive` | After a plugin hotkey | Floating cards accept input; the root stays transparent and clicking the backdrop or pressing `Esc` returns focus to the game. |
| `hidden` | Toggled off | Not shown. |

To avoid the Windows DWM white title strip over DirectX/Vulkan games, the overlay window keeps
`transparent: true`, `frame: false`, `thickFrame: false`, `roundedCorners: false`,
`backgroundMaterial: 'none'`, removes its menu, and clears its title while attached. Never call
`setFocusable(false)` globally in HUD mode.

## Persistence

Everything lives in `<userData>/poetoolkit.sqlite`, managed by {js:obj}`LocalSqliteStore`:

| Table | Contents | Lifetime |
| :--- | :--- | :--- |
| `kv_state` | `app_settings` (including `plugins`), UI drafts, plugin state keys (`plugin:<id>:...`) | Permanent; settings mirrored to `settings.json` |
| `api_cache` | poe.ninja, Trade2 static data, leagues, wiki, updater checks | TTL per namespace (15 min to 24 h) |
| `stash_sync_meta` + `stash_items` | Indexed public stash per account and league | 10 min freshness for background sync |

## Build, release, and docs pipelines

- `npm run ci` — builds `core` and `native-os`, type-checks the desktop app, runs Vitest with
  coverage thresholds, and bundles the app with `electron-vite`.
- `npm run smoke` — launches the built Electron app headlessly on Windows and checks SQLite,
  native addons, plugin bootstrapping, and zero renderer errors.
- `npm run dist:*` — packages installers with `electron-builder` and writes `SHA256SUMS.txt`.
- `npm run docs` — extracts the TypeScript API with TypeDoc and builds this site with Sphinx in
  strict mode (`-W`). `.github/workflows/docs.yml` runs it on every push and pull request and
  deploys `main` to GitHub Pages.
