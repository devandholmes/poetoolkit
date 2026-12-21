# AGENTS.md — Guide for AI Coding Agents and Contributors

Concise, high-signal rules for AI agents (and humans) changing **PoEToolkit**. The full developer
documentation lives at **<https://edwardyliu.github.io/poetoolkit/>** (source: [`docs/`](docs/));
start with the [architecture](docs/guide/architecture.md) and the
[plugin development guide](docs/guide/plugin-development.md).

---

## 1. Repository Map

PoEToolkit is a TypeScript npm-workspaces monorepo. Dependencies point one way:
`apps/desktop → packages/native-os → packages/core`.

| Path | Package | What lives there | Hard rule |
| :--- | :--- | :--- | :--- |
| `packages/core/src/plugins/` | `@poetoolkit/core` | Plugin contracts (`types.ts`), `definePlugin` (`define.ts`), `PluginRegistry` (`registry.ts`), coded errors (`errors.ts`), hotkey derivation (`hotkeys.ts`), built-in plugins (`builtins.ts`) + wiring tests | Pure TypeScript |
| `packages/core/src/modules/manifest.ts` | `@poetoolkit/core` | `AppSettingsSchema`, `HotkeyConfigSchema` (source of truth for hotkey actions), `ToolModuleId` | Pure TypeScript |
| `packages/core/src/overlay/layout.ts` | `@poetoolkit/core` | `OverlayPanelId`, `DEFAULT_PANEL_LAYOUTS`, `PANEL_SIZE_LIMITS`, `computePanelRect` | Pure TypeScript |
| `packages/core/src/*` (other) | `@poetoolkit/core` | Item parser, market (Trade2, poe.ninja, rate limiter, estimator), regex, stash, codex, ToS guardrails, logger, updater, `version.ts` | **Zero** `electron` / `node:*` / OS imports |
| `packages/native-os/src/` | `@poetoolkit/native-os` | OS contracts (`interfaces.ts`), `createNativeOSBridge` (`factory.ts`), Windows adapters (`windows/`), Linux/macOS stubs (`stubs/`), `Client.txt` watcher, `LocalSqliteStore` (`storage/`) | New OS capabilities are declared in `interfaces.ts` first |
| `apps/desktop/src/main/` | `@poetoolkit/desktop` | App lifecycle (`index.ts`) and startup order (`bootstrap.ts`); the explicit host context every module receives (`context.ts`: `MainContext`); IPC handlers, one `register…Handlers(ctx)` per channel area (`ipc/`); economy, league, stash, account, and startup services (`services/`); hotkeys (`hotkeys.ts`), tray (`tray.ts`), native-bridge events (`bridge-events.ts`), window (`window.ts`), one-time settings migrations (`settings-migrations.ts`), unit-test fakes (`testing/`), smoke/capture runs (`diagnostics.ts`); the typed IPC contract (`ipc-contract.ts`); updater; settings store | Never import `native-os/src/windows/*`; use `createNativeOSBridge()`. No module-level mutable state: pass `MainContext` |
| `apps/desktop/src/preload/` | `@poetoolkit/desktop` | `contextBridge` → `window.poetoolkit` | Keep context isolation |
| `apps/desktop/src/renderer/src/plugins/` | `@poetoolkit/desktop` | `RendererPluginDescriptor` per plugin, `defineRendererPlugin`, `RENDERER_PLUGINS` | Every surface inside `<PluginErrorBoundary>` |
| `apps/desktop/src/renderer/src/store/` | `@poetoolkit/desktop` | `useToolkitStore` (Zustand), `ToolkitState` | — |
| `docs/` | — | Sphinx + Furo site (MyST Markdown), tested tutorial code (`docs/examples/`), the `tsapi` extension (`docs/_ext/`) | Build must pass with `-W` |
| `scripts/` | — | Icons, release packaging, smoke test, `docs/extract-api.mjs` (TypeDoc → API model) | — |
| `.github/workflows/` | — | `ci.yml`, `release.yml`, `docs.yml` (build + GitHub Pages deploy) | — |

---

## 2. Hard Invariants (Do Not Break)

1. **GGG Terms of Service**
   - NEVER add memory reading (`ReadProcessMemory`, process handles), DLL injection, packet
     inspection, pixel/OCR bots, or multi-action macros.
   - Every chat/text dispatch MUST pass `validateSingleActionChatCommand()`
     (`packages/core/src/tos/guardrails.ts`): one user input → at most one server action.
   - NEVER bypass Cloudflare/CAPTCHA; surface `requiresBrowserAuth: true` and open the visible
     login window (`actions:openTradeLoginWindow`).
2. **Plugin boundaries and fault isolation**
   - Every user-facing feature is a plugin: a core `PluginDefinition` (via `definePlugin`) in
     `BUILTIN_PLUGINS` plus a renderer descriptor (via `defineRendererPlugin`) in
     `RENDERER_PLUGINS`, sharing one ID.
   - Lifecycle-hook failures are recorded (`lastErrorCode: 'HOOK_FAILED'`), never thrown to the
     host. Caller mistakes throw `PluginRegistryError` with a stable `code`; branch on `code`
     (`isPluginRegistryError`), never on message text. Add new codes to `PLUGIN_ERROR_CODES`.
   - Disabling a plugin must immediately unregister its hotkey, hide its nav/Settings tabs,
     unmount its HUD widgets, and persist cleanly without affecting other plugins.
   - Do not hard-code plugin IDs or hotkey ownership in the host: derive them from manifests
     (`resolveHotkeyBindings`, `findPluginByHotkeyAction`, `getBuiltinPluginManifest`).
3. **OS independence**: declare in `packages/native-os/src/interfaces.ts`, implement in
   `src/windows/`, stub in `src/stubs/future-platforms.ts`, wire in `src/factory.ts`.
4. **Electron, Windows DWM, and security hardening**
   - Stay on Electron `>=38` (currently `^45.8.1`).
   - Keep `thickFrame: false`, `roundedCorners: false`, `backgroundMaterial: 'none'`,
     `minimizable: false`, `maximizable: false`, `fullscreenable: false`,
     `autoHideMenuBar: true`, `win.removeMenu()`, and `win.setTitle('')` while attached.
   - Keep `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, the packaged
     CSP, `setWindowOpenHandler` / `will-navigate` guards, and HTTPS + GitHub host + SHA-256
     validation in `apps/desktop/src/main/updater.ts`.
   - NEVER call `win.setFocusable(false)` globally in HUD mode; keep the 80 ms OS-cursor watchdog
     in `WindowsOverlayWindowAdapter.setMousePassthrough()` and the global `mousemove` bounds
     tracking + post-click cooldown in `TownVendorPresetBar`.
   - In `WindowsOverlayWindowAdapter`: no `win.setBounds()` inside `moveresize`, no hide on game
     `blur` while `mode === 'interactive'`, and `setMousePassthrough()` guarded to
     `mode === 'hud-passthrough'`.
   - In `App.tsx`: while attached and `interactive`, the root stays `bg-transparent` and clicking
     the backdrop calls `dismissOverlayToGame()`.
5. **SQLite**: built-in `node:sqlite` (`DatabaseSync`) only — never `better-sqlite3`. External API
   data goes through TTL caches (`getCachedApi` / `setCachedApi`); plugin state keys are
   namespaced `plugin:<id>:...`.
6. **Input capture**: no 0 ms `keyTap` for `Ctrl+Alt+C`; keep frame-spaced `keyToggle` (≥20 ms),
   clipboard polling, repeat-key filtering, and clipboard restoration in `finally`.
7. **Logging and privacy**: structured logs (`[APP]`, `[OVERLAY]`, `[INPUT]`, `[IPC]`,
   `[PLUGIN]`, `[UI]`, `[MARKET]`, `[STASH]`, `[SQLITE]`, `[UPDATER]`, `[GAMELOG]`) are on in
   `npm run dev`, off in packaged builds unless `POETOOLKIT_DEBUG=1` / `--debug`. Never log or
   commit cookies, `POESESSID`, tokens, account names, stash tab names, or local paths.
8. **Branding, version, coverage**: display name **`PoEToolkit`** (lowercase `poetoolkit` only in
   code, packages, paths, URLs). Keep `POETOOLKIT_VERSION` equal to every workspace
   `package.json` version. Keep ≥90% lines/statements/functions and ≥85% branches across `core`
   and `native-os`.
9. **Documentation**: every exported symbol, method, and plugin-contract property has a TSDoc
   comment (summary first; `@param`, `@returns`, `@throws` with error code, `@example` where
   useful). The docs build fails otherwise. Every Zod schema field has a `/** ... */` comment.

---

## Community routes

Keep route files data-only. The contracts live in `packages/core/src/addons/`. The trusted handler in `apps/desktop/src/main/ipc/addons.ts` owns file access, grants and persistence. Run `npm run routes:kit` and check both examples after schema changes.

## 3. Conventions

- **Plugins**: create with `definePlugin({...})`; derive defaults with `Schema.parse({})`; give
  every schema field a `.default()`; keep domain logic in pure functions next to the definition.
- **IDs**: `BuiltinPluginId` (in `plugins/types.ts`) is the single source of built-in plugin
  identity. `OverlayPanelId` and `ToolModuleId` derive from it, and `HotkeyAction` derives from
  `HotkeyConfigSchema`'s keys. Extend the source, then follow the compiler errors.
- **Tests**: Vitest, colocated `*.test.ts`. Test plugins through `PluginRegistry`. Assert on error
  codes. `plugins/builtins.test.ts` enforces wiring invariants — do not weaken it. Main-process
  tests mock `electron` with `main/testing/electron-mock.ts` and build a `MainContext` with
  `createTestContext()` (`main/testing/fake-context.ts`); they are not part of the coverage gate.
- **IPC**: channel names `<area>:<verb>`; Main→renderer events `event:<name>` (send with
  `sendToRenderer(ctx, …)`). Add the method to `PoeToolkitDesktopApi` with a TSDoc line naming the
  channel, the handler via `handleIpc` (from `createHandleIpc(ctx)`, validate every argument) in
  the area's `main/ipc/<area>.ts` module (a new area gets a `register<Area>Handlers(ctx)` called
  from `main/ipc/index.ts`), and the bridge in `preload/index.ts`.
- **Docs**: guides are Markdown in `docs/guide/`; tutorial code lives in `docs/examples/` (type-checked
  and tested) and is included with `literalinclude`. Each new source file in an API entry point
  needs a `{tsapi}` block on a reference page (the build warns otherwise).

---

## 4. How to Add a Plugin (checklist)

Full walkthrough: [docs/guide/plugin-development.md](docs/guide/plugin-development.md).

1. `packages/core/src/plugins/<id>.ts`: Zod `configSchema`, defaults, pure logic,
   `definePlugin({ manifest, configSchema, defaultConfig, ...hooks })`.
2. Add `<id>` to `BuiltinPluginId` → add the entries the compiler asks for in
   `DEFAULT_PANEL_LAYOUTS` and `PANEL_SIZE_LIMITS`.
3. Append to `BUILTIN_PLUGINS`; `export * from './plugins/<id>.js'` in `packages/core/src/index.ts`.
4. `packages/core/src/plugins/<id>.test.ts`: tests through `PluginRegistry`.
5. `apps/desktop/src/renderer/src/plugins/<id>-plugin.tsx`: `defineRendererPlugin({...})` with
   `PanelComponent`, `SettingsTabComponent`, optional `HudWidgetComponent` (root
   `pointer-events-none` unless it follows the hover-capture contract); append to
   `RENDERER_PLUGINS`.
6. Optional hotkey: add a defaulted key to `HotkeyConfigSchema`, set `hotkeyAction` +
   `defaultHotkey` (and optionally `trayLabel`) in the manifest (Main, the tray menu, and Settings
   pick it up automatically).
7. Optional Main/OS work: see [docs/guide/extending-the-host.md](docs/guide/extending-the-host.md).

---

### Path of Building (`pob`) upkeep

PoE 2 patches reach the `pob` plugin through upstream PathOfBuilding-PoE2 releases (math, tree,
and artwork from one archive). A PR labelled `pob-upkeep:needs-agent`, a `[POB] assets:report`
warning, or a pasted "artwork report" lists stable issue codes; follow
[docs/guide/pob-upkeep.md](docs/guide/pob-upkeep.md) and verify with
`node scripts/pob-runtime-report.mjs` after `npm run build`.

## 5. Essential Commands

```powershell
npm install
npm run ci            # typecheck + tests with coverage gate + production build
npm run test:coverage
npm run typecheck
npm run smoke         # Windows: headless Electron runtime check (SQLite + 0 renderer errors)
npm run docs          # TypeDoc API extraction + strict Sphinx build (needs docs/requirements.txt)
npm run dist:check    # release plan dry run
npm run dev           # Electron + Vite HMR (dev action logs on)
npm run icons         # regenerate platform icons from assets/icon.svg
npm run pob:bundle    # build the bundled PoB runtime from resources/pob-fallback.lock.json (generated, not committed)
```

Before opening a PR: `npm run ci`, `npm run docs`, and on Windows `npm run smoke`.
