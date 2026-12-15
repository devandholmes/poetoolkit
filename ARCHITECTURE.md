# Architecture & Plugin Developer Guide (PoEToolkit v1.0.0)

This document explains how **PoEToolkit** is architected, wired, built, and extended. It is written for both human engineers and autonomous AI coding agents looking to understand the system or build new plugins without modifying core host internals.

---

## 1. Tech Stack & Rationale

| Layer | Technology | Why It Was Chosen |
| :--- | :--- | :--- |
| **Desktop Shell** | **Electron `^39.8.10`** + `electron-vite` | Unified TypeScript/Chromium runtime for transparent frameless overlays (`electron-overlay-window`) and native OS hooks. Electron `>=38` includes upstream PR `#47386`, fixing the Windows 10/11 frameless/transparent DWM white titlebar bug. |
| **Renderer UI** | **React 19** + **Tailwind CSS v4** + **Framer Motion** + **Lucide Icons** | Rapid component composition, dark-mode obsidian styling with minimal CSS overhead, smooth non-intrusive HUD animations, and clean icon primitives. |
| **Client State** | **Zustand `^5`** | Zero-boilerplate reactive store bridging Electron IPC initial hydration, live push events (`onPluginsChanged`, `onOverlayStatus`, `onHotkeyTriggered`), and debounced SQLite draft persistence. |
| **Validation & Schemas** | **Zod `^3`** | Single source of truth for runtime validation, default hydration, and static TypeScript inference across core settings and every plugin's isolated configuration schema. |
| **Local Database** | **Node 22 / Electron 39 built-in `node:sqlite` (`DatabaseSync`)** | Zero native C++ addon compilation (`better-sqlite3` is intentionally avoided). WAL-mode SQLite gives `<15ms` warm startups, atomic stash indexing, and TTL-guarded API caching across Windows, Linux, and macOS. |
| **Native Windows Layer** | `electron-overlay-window` + `uiohook-napi` | Window-bound transparent overlay attachment (`Path of Exile 2`) and low-level window-scoped hotkey hooks without reading process memory or injecting DLLs. |
| **Testing & Coverage** | **Vitest `^3`** + `@vitest/coverage-v8` | Fast TypeScript unit testing with enforced CI coverage thresholds (`>=90%` lines/statements/functions, `>=85%` branches) across `@poetoolkit/core` and `@poetoolkit/native-os`. |
| **Packaging & Icons** | `electron-builder` + `scripts/generate-icons.mjs` + `scripts/build-release.mjs` | Automated multi-resolution `.ico`/`.icns`/`.png` icon compilation using headless Chromium (zero external native image dependencies) and deterministic Windows/Linux/macOS standalone builds with `SHA256SUMS.txt`. |

---

## 2. Repository Layout & Strict Boundaries

```text
poetoolkit/
├── assets/                          # Master logo source (icon.svg) & 1024x1024 icon.png
├── build/                           # Compiled platform icons (icon.ico, icon.icns, icons/*.png)
├── docs/screenshots/                # Sanitized documentation screenshots
├── scripts/
│   ├── generate-icons.mjs           # SVG -> 1024px PNG, 7-layer .ico, 7-layer .icns, renderer icon
│   ├── build-release.mjs            # Cross-platform standalone packager + SHA256SUMS.txt
│   └── smoke-test.mjs               # Electron Windows runtime smoke test (SQLite + 0 console errors)
├── packages/
│   ├── core/                        # @poetoolkit/core — PURE TYPESCRIPT ONLY (0 Electron/Node imports)
│   │   └── src/
│   │       ├── version.ts           # Single source of truth: POETOOLKIT_VERSION & User-Agent
│   │       ├── plugins/             # PluginRegistry, PluginDefinition types, built-in plugin manifests
│   │       ├── item-parser/         # PoE 2 Ctrl+Alt+C / Ctrl+C item text parser & sample items
│   │       ├── market/              # GGG Trade2 client, poe.ninja sync, dynamic rate limiter, sell estimator
│   │       ├── regex/               # 250-char regex compiler, 3-step base/stat builder, vendor hub list
│   │       ├── stash/               # Public stash indexer, cross-tab regex matcher, rail row resolver
│   │       ├── codex/               # Curated offline quests/bosses/guides + live poe2wiki.net client
│   │       ├── overlay/             # Panel placement anchor presets & layout clamping math
│   │       ├── modules/             # Core AppSettings Zod schema & defaults
│   │       ├── tos/                 # GGG Terms of Service 1-action-per-input guardrails
│   │       ├── logging/             # Pure structured action logger + secret/cookie redactor
│   │       └── updater/             # Semver comparator, platform asset selector, SHA-256 parser
│   └── native-os/                   # @poetoolkit/native-os — OS-agnostic contracts + adapters
│       └── src/
│           ├── interfaces.ts        # IOverlayWindowAdapter, IInputHookAdapter, IBrowserLauncherAdapter, IPlatformPaths
│           ├── factory.ts           # createNativeOSBridge() OS router
│           ├── client-log-watcher.ts# Incremental PoE 2 Client.txt tailer (zone & NPC vendor dialogue)
│           ├── league-detector.ts   # Auto-detect active league & AccountName from Config.ini / Client.txt
│           ├── storage/             # LocalSqliteStore (WAL-mode node:sqlite)
│           ├── windows/             # Windows v1.0 implementations (overlay, uiohook, browser, paths)
│           └── stubs/               # Linux/macOS companion-mode stubs
└── apps/desktop/                    # @poetoolkit/desktop — Electron Main, Preload & React Renderer
    └── src/
        ├── main/
        │   ├── index.ts             # App bootstrap, PluginRegistry host, IPC handlers, tray, hotkeys, DWM
        │   ├── ipc-contract.ts      # Strictly typed PoeToolkitDesktopApi & IPC payload definitions
        │   ├── settings-store.ts    # Atomic SQLite + JSON settings persistence
        │   ├── updater.ts           # HTTPS-restricted GitHub release downloader & SHA-256 verifier
        │   └── debug-logger.ts      # Rolling file logger (dev-only by default, off in packaged builds)
        ├── preload/
        │   ├── index.ts             # contextBridge.exposeInMainWorld('poetoolkit', ...)
        │   └── index.d.ts           # Window global typing
        └── renderer/src/
            ├── App.tsx              # 3-mode host shell (HUD Passthrough / Interactive Cards / Companion)
            ├── store/               # Zustand store (useToolkitStore.ts)
            ├── plugins/             # Renderer Plugin Host descriptors + isolated Settings Tabs
            └── components/          # Feature panels, FloatingOverlayCard, Tabbed SettingsPanel, PluginErrorBoundary
```

### Architectural Invariants

1. **`@poetoolkit/core` is 100% Pure TypeScript**: Zero `electron`, `node:fs`, `node:sqlite`, or OS API imports. All core logic runs deterministically in Vitest on any OS.
2. **Strict OS Boundary**: `apps/desktop` never imports `packages/native-os/src/windows/*` directly — every OS capability goes through `createNativeOSBridge()` and `packages/native-os/src/interfaces.ts`.
3. **Fault Isolation**: Every plugin's configuration is schema-validated in Main via Zod, and every plugin React surface (panel, HUD widget, Settings tab) is wrapped in `<PluginErrorBoundary>`.

---

## 3. System Wiring & Data Flow

```mermaid
flowchart TB
    subgraph Game["Path of Exile 2 (Windowed Fullscreen)"]
        GWin["Game Window + Clipboard"]
        GLog["logs/Client.txt"]
    end

    subgraph NativeOS["@poetoolkit/native-os"]
        Ovl["WindowsOverlayWindowAdapter\n(electron-overlay-window + 80ms cursor watchdog)"]
        Inp["WindowsInputHookAdapter\n(uiohook-napi + ToS guardrails)"]
        LogW["IncrementalClientLogWatcher"]
        DB["LocalSqliteStore\n(node:sqlite WAL)"]
        Brw["WindowsBrowserLauncherAdapter"]
    end

    subgraph Main["Electron Main Process (apps/desktop/src/main)"]
        Reg["PluginRegistry\n(lifecycle, deps, Zod config)"]
        IPC["Typed IPC Router\n(ipc-contract.ts)"]
        Set["SettingsStore\n(SQLite + JSON mirror)"]
        Upd["DesktopUpdateManager\n(HTTPS + SHA-256)"]
    end

    subgraph Renderer["Electron Renderer (React 19 + Zustand)"]
        Preload["contextBridge Preload API"]
        Store["useToolkitStore"]
        Shell["App.tsx Host Shell\n(HUD / Floating Cards / Companion)"]
        RReg["RENDERER_PLUGINS Host"]
        Settings["Tabbed SettingsPanel\n(General + Active Plugin Tabs)"]
    end

    GWin <--> Ovl
    GWin <--> Inp
    GLog --> LogW
    Ovl & Inp & LogW & DB & Brw <--> Main
    Reg <--> Set
    Set <--> DB
    Main <--> IPC <--> Preload <--> Store
    Store --> Shell
    Shell --> RReg
    Shell --> Settings
    Settings --> RReg
```

### Runtime Plugin Toggle Sequence

```mermaid
sequenceDiagram
    participant U as User (Settings -> General)
    participant S as useToolkitStore
    participant M as Electron Main (IPC)
    participant R as PluginRegistry
    participant DB as SettingsStore (SQLite)

    U->>S: Toggle plugin switch (e.g. regex-builder -> off)
    S->>M: ipcRenderer.invoke('plugins:setEnabled', 'regex-builder', false)
    M->>R: pluginRegistry.setPluginEnabled('regex-builder', false)
    R->>R: Cascade disable dependents + invoke onDisable(ctx)
    R-->>M: Updated PluginRuntimeSnapshot[]
    M->>DB: Persist settings.plugins map atomically
    M->>M: Re-register active hotkeys & rebuild System Tray menu
    M-->>S: Return { ok, plugins, settings } + broadcast 'event:pluginsChanged'
    S->>S: Remove nav tab, Settings tab, and unmount HUD widgets cleanly
```

---

## 4. State Persistence & Local SQLite Cache

All local persistence lives inside `<userData>/poetoolkit.sqlite` managed by `LocalSqliteStore` (`packages/native-os/src/storage/sqlite-store.ts`):

| Table | Purpose | TTL / Eviction Policy |
| :--- | :--- | :--- |
| `kv_state` | Atomic JSON persistence for `app_settings` (including `plugins` enablement & configs), `ui_draft:regexDraft`, and `ui_draft:wikiSearchDraft`. | Permanent (atomic upsert); `app_settings` also mirrors to `settings.json` for easy human backup. |
| `api_cache` | Namespaced JSON cache protecting external APIs (`economy:<league>`, `trade2:items`, `trade2:stats`, `trade2:leagues`, `wiki:search:*`, `wiki:summary:*`, `updater:lastCheck`). | TTL-enforced per namespace (Economy: 15m, Trade2 static: 24h, Leagues: 6h, Wiki: 1h, Updater: 6h). |
| `stash_meta` + `stash_items` | Indexed public stash snapshot per `(account, league)` for instantaneous zero-network cross-tab regex matching. | 10-minute background freshness TTL (`autoSyncPublicStashOnStartup`). |

---

## 5. Overlay Window & DWM Lifecycle (Windows)

PoEToolkit renders in three automatic modes managed by `WindowsOverlayWindowAdapter`:

1. **Companion Mode** (PoE 2 closed): Standard frameless rounded window with full navigation bar and league selector.
2. **Click-Through HUD (`hud-passthrough`)** (PoE 2 focused): Window is `setIgnoreMouseEvents(true, { forward: true })`. Hover-interactive HUD widgets (such as `TownVendorPresetBar`) temporarily request mouse capture while passing their bounding rect to Main's **80ms OS cursor watchdog**, which automatically restores click-through if the pointer leaves the widget.
3. **Interactive Popovers (`interactive`)** (triggered by `Ctrl+D`, `Ctrl+R`, `Ctrl+K`, or `Shift+F10`): Root stays `bg-transparent`; clicking empty backdrop or pressing `Esc` returns focus immediately to PoE 2.

To prevent the Windows 10/11 DWM white non-client titlebar strip over DirectX/Vulkan games, the overlay enforces:
- Electron `>=38` (`^39.8.10`, upstream PR `#47386`)
- `transparent: true`, `frame: false`, `thickFrame: false`, `roundedCorners: false`, `backgroundMaterial: 'none'`, `minimizable: false`, `maximizable: false`, `fullscreenable: false`
- `win.removeMenu()` and `win.setTitle('')` while attached to PoE 2

---

## 6. Build, Icon Generation & Release Pipeline

- **Icons (`npm run icons`)**: `scripts/generate-icons.mjs` renders the master vector [`assets/icon.svg`](assets/icon.svg) via Electron's offscreen Chromium canvas into `assets/icon.png` (1024×1024), 7-layer Windows `build/icon.ico` (16–256px), 7-layer macOS `build/icon.icns` (16–1024px), Linux `build/icons/*.png`, and `apps/desktop/src/renderer/src/assets/icon.svg`.
- **CI Gate (`npm run ci`)**: Runs workspace builds (`@poetoolkit/core`, `@poetoolkit/native-os`), strict TypeScript checks (`apps/desktop` main + renderer), Vitest with v8 coverage enforcement (`>=90%` lines/stmts/funcs, `>=85%` branches), and `electron-vite build`.
- **Standalone Packaging (`npm run dist:win` / `dist:linux` / `dist:mac`)**: `scripts/build-release.mjs` verifies icons exist, runs CI (unless `--skip-ci`), invokes `electron-builder` with [`electron-builder.yml`](electron-builder.yml), and writes deterministic SHA-256 digests to `release/SHA256SUMS.txt`.

---

## 7. Plugin Developer Guide (Quickstart)

> For the full API reference (`PluginRegistry`, `RendererPluginDescriptor`, `useToolkitStore`, `window.poetoolkit` IPC methods, safe click-through HUD widgets, SQLite caching, custom hotkeys, and a complete end-to-end walkthrough), see **[docs/PLUGIN_API.md](docs/PLUGIN_API.md)**.

Adding a new standalone plugin requires **zero rewrites to the host shell, Settings tab bar, or persistence layer**. Follow the four steps below.

### Step 1 — Define the Core Plugin (`packages/core/src/plugins/`)

Create your plugin's Zod config schema, manifest, and optional lifecycle hooks inside `packages/core/src/plugins/my-plugin.ts`:

```ts
import { z } from 'zod';
import { POETOOLKIT_VERSION } from '../version.js';
import type { PluginDefinition } from './types.js';

export const MyPluginConfigSchema = z.object({
  refreshIntervalSec: z.number().int().min(10).max(3600).default(60),
  showCompactHudBadge: z.boolean().default(true),
});

export type MyPluginConfig = z.infer<typeof MyPluginConfigSchema>;

export const DEFAULT_MY_PLUGIN_CONFIG: MyPluginConfig = MyPluginConfigSchema.parse({});

export const MY_PLUGIN: PluginDefinition<MyPluginConfig> = {
  manifest: {
    id: 'my-plugin',
    name: 'My Custom PoE 2 Plugin',
    shortLabel: 'My Plugin',
    version: POETOOLKIT_VERSION,
    description: 'Adds a custom PoE 2 overlay utility with isolated settings.',
    author: 'your-github-handle',
    category: 'utility',
    defaultEnabled: true,
    dependencies: [], // Optional: e.g. ['price-check']
    permissions: ['overlay-hud'], // Transparently shown in Settings -> General
  },
  configSchema: MyPluginConfigSchema,
  defaultConfig: DEFAULT_MY_PLUGIN_CONFIG,
  onEnable(ctx) {
    ctx.log('info', 'enabled', { interval: ctx.getConfig().refreshIntervalSec });
  },
  onDisable(ctx) {
    ctx.log('info', 'disabled');
  },
  onConfigChange(next, prev, ctx) {
    ctx.log('debug', 'configChanged', { prev, next });
  },
};
```

Register `MY_PLUGIN` inside `BUILTIN_PLUGINS` in `packages/core/src/plugins/builtins.ts`, export it from `packages/core/src/index.ts`, and add its panel ID to `ToolModuleId` / `OverlayPanelId` in `packages/core/src/modules/manifest.ts` + `DEFAULT_PANEL_LAYOUTS` in `packages/core/src/overlay/layout.ts`.

### Step 2 — Build the Panel & Isolated Settings Tab (`apps/desktop/src/renderer/src/plugins/`)

Create `apps/desktop/src/renderer/src/plugins/my-plugin.tsx`:

```tsx
import { RotateCcw, Sparkles } from 'lucide-react';
import type { MyPluginConfig } from '@poetoolkit/core';
import { useToolkitStore } from '../store/useToolkitStore.js';
import type {
  RendererPluginDescriptor,
  RendererPluginPanelProps,
  RendererPluginSettingsProps,
} from './types.js';

function MyPluginPanel({ compactOverlay }: RendererPluginPanelProps) {
  const snapshot = useToolkitStore((s) => s.getPluginSnapshot<MyPluginConfig>('my-plugin'));
  const interval = snapshot?.config.refreshIntervalSec ?? 60;

  return (
    <div className="flex h-full flex-col gap-2 rounded-xl border border-zinc-800 bg-obsidian-900/90 p-4 text-xs text-zinc-200">
      <h3 className="font-bold text-amber-300">
        My Custom Plugin ({compactOverlay ? 'Overlay' : 'Companion'})
      </h3>
      <p className="text-zinc-400">Active refresh interval: {interval}s</p>
    </div>
  );
}

function MyPluginSettingsTab({
  snapshot,
  onUpdateConfig,
  onResetConfig,
}: RendererPluginSettingsProps<MyPluginConfig>) {
  const cfg = snapshot.config;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-2xl border border-zinc-800 bg-obsidian-900/92 p-3.5">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
            {snapshot.manifest.name}
          </h3>
          <p className="mt-1 text-[11px] text-zinc-400">{snapshot.manifest.description}</p>
        </div>
        <button
          onClick={() => void onResetConfig()}
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-obsidian-950 px-2.5 py-1 text-[11px] text-zinc-300"
        >
          <RotateCcw className="h-3 w-3" />
          Reset Plugin Defaults
        </button>
      </div>

      <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800 bg-obsidian-900/90 px-3.5 py-2.5 text-xs text-zinc-200">
        <span>Show Compact HUD Badge</span>
        <input
          type="checkbox"
          checked={cfg.showCompactHudBadge}
          onChange={(e) => void onUpdateConfig({ showCompactHudBadge: e.target.checked })}
          className="h-4 w-4 accent-amber-500"
        />
      </label>
    </div>
  );
}

export const myRendererPlugin: RendererPluginDescriptor<MyPluginConfig> = {
  id: 'my-plugin',
  panelId: 'my-plugin',
  tabLabel: 'My Plugin',
  overlayTitle: 'My Custom Plugin',
  icon: Sparkles,
  PanelComponent: MyPluginPanel,
  SettingsTabComponent: MyPluginSettingsTab,
  // Optional: HudWidgetComponent, OverlayBackdropWidgetComponent
};
```

### Step 3 — Register in the Renderer Plugin Host

Append `myRendererPlugin` to `RENDERER_PLUGINS` in `apps/desktop/src/renderer/src/plugins/index.ts`.

Immediately, without touching `App.tsx` or `SettingsPanel.tsx`, your plugin automatically receives:
- A card and live Enable/Disable toggle in **Settings → General & Plugins**
- A dynamic dedicated **Settings tab** that appears only while the plugin is enabled
- Atomic SQLite persistence and Zod validation for its config
- A navigation tab in Companion Mode and a draggable/resizable `FloatingOverlayCard` in-game
- React `<PluginErrorBoundary>` fault isolation

### Step 4 — Write Unit Tests & Verify

Add unit tests in `packages/core/src/plugins/` covering your Zod schema, defaults, and lifecycle hooks, then run:

```powershell
npm run ci
npm run smoke
```
