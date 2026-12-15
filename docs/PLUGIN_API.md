# PoEToolkit Plugin & Feature Developer API Guide

This document is the complete API reference and step-by-step authoring guide for building new plugins and features on top of **PoEToolkit (v1.0.0)**.

PoEToolkit is designed as an **extensible overlay companion platform**: the host handles transparent click-through rendering, window-scoped hotkeys, `Client.txt` log streaming, local WAL-mode SQLite persistence, GGG Terms of Service guardrails, and auto-updates so plugin authors can focus purely on their feature.

---

## Table of Contents

1. [Plugin Architecture Overview](#1-plugin-architecture-overview)
2. [Core Plugin API (`@poetoolkit/core`)](#2-core-plugin-api-poetoolkitcore)
3. [Renderer Plugin Host API (`@poetoolkit/desktop`)](#3-renderer-plugin-host-api-poetoolkitdesktop)
4. [Renderer Store & Preload IPC API (`useToolkitStore` & `window.poetoolkit`)](#4-renderer-store--preload-ipc-api-usetoolkitstore--windowpoetoolkit)
5. [Building Safe In-Game HUD Widgets (Click-Through Guide)](#5-building-safe-in-game-hud-widgets-click-through-guide)
6. [Extending Main Process: Custom IPC, Hotkeys, SQLite & Native OS](#6-extending-main-process-custom-ipc-hotkeys-sqlite--native-os)
7. [End-to-End Walkthrough: Creating a Complete Plugin (`session-tracker`)](#7-end-to-end-walkthrough-creating-a-complete-plugin-session-tracker)
8. [Reusable Core Utilities (`@poetoolkit/core`)](#8-reusable-core-utilities-poetoolkitcore)
9. [Security, GGG Terms of Service & Testing Requirements](#9-security-ggg-terms-of-service--testing-requirements)

---

## 1. Plugin Architecture Overview

Every PoEToolkit feature is split cleanly across two (optionally three) decoupled layers:

| Layer | Package / Directory | Responsibility | Runtime Constraint |
| :--- | :--- | :--- | :--- |
| **1. Core Definition & Logic** | `packages/core/src/plugins/` | `PluginManifest`, Zod `configSchema`, `defaultConfig`, lifecycle hooks, and pure domain logic. | **Pure TypeScript ONLY.** Zero imports from `electron`, `node:fs`, `node:sqlite`, or OS modules. |
| **2. Renderer Descriptor & UI** | `apps/desktop/src/renderer/src/plugins/` | `RendererPluginDescriptor`: main panel component, isolated Settings tab component, and optional in-game HUD widgets. | React 19 + Tailwind CSS v4 + Zustand (`useToolkitStore`) + `window.poetoolkit`. |
| **3. Optional Main IPC / Native** | `apps/desktop/src/main/` & `packages/native-os/` | Custom backend HTTP fetches, SQLite caches, file pickers, or OS-level integrations. | Must validate inputs, honor SQLite TTLs, and keep OS code behind `packages/native-os/src/interfaces.ts`. |

### What the Host Provides Automatically

Once you register a core `PluginDefinition` and a `RendererPluginDescriptor`, the host automatically wires:

- **Master Toggle Card** in **Settings → General & Plugins** with name, version, description, category, permission badges, bound hotkey, live Enable/Disable switch, and a **Configure →** button.
- **Dynamic Settings Tab** in the Settings tab bar that appears only while your plugin is enabled and disappears immediately when disabled.
- **Atomic SQLite Persistence & Validation** for your plugin's `enabled` state and isolated `config` object (validated through your Zod schema on every boot and mutation).
- **Companion Navigation Tab & Draggable In-Game Overlay Card** (`FloatingOverlayCard`) with memorized anchor presets (`Right of Cursor`, `Left of Inventory`, `Right of Stash`, `Center`, `Custom`) and resize bounds.
- **React Fault Isolation**: Every mounted plugin panel, HUD widget, and Settings tab is wrapped in `<PluginErrorBoundary>`, ensuring a crash inside one plugin cannot bring down the host or other plugins.

### Plugin Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> registered: registry.register(def)
    registered --> initialized: initializeAll() -> onInit(ctx)
    registered --> error: onInit throws (isolated)
    initialized --> enabled: wantEnabled && deps met -> onEnable(ctx)
    initialized --> disabled: !wantEnabled || deps missing
    enabled --> disabled: setEnabled(id, false) -> onDisable(ctx)
    disabled --> enabled: setEnabled(id, true) -> onEnable(ctx)
    enabled --> enabled: updatePluginConfig() -> onConfigChange(next, prev, ctx)
    enabled --> error: hook throws (auto-disabled, recorded in lastError)
    error --> enabled: setEnabled(id, true) retry succeeds
    enabled --> [*]: disposeAll() -> onDisable -> onDispose
    disabled --> [*]: disposeAll() -> onDispose
```

---

## 2. Core Plugin API (`@poetoolkit/core`)

All core plugin types and registry classes are exported from `@poetoolkit/core` (source: [`packages/core/src/plugins/types.ts`](../packages/core/src/plugins/types.ts) and [`packages/core/src/plugins/registry.ts`](../packages/core/src/plugins/registry.ts)).

### 2.1 `PluginManifest`

```ts
export type PluginCategory = 'market' | 'search' | 'knowledge' | 'utility';

export type PluginPermission =
  | 'clipboard'
  | 'trade-api'
  | 'wiki-api'
  | 'game-log'
  | 'overlay-hud';

export type PluginHotkeyAction = 'priceCheck' | 'regexBuilder' | 'itemLookup';

export interface PluginManifest {
  /** Stable kebab-case ID matching /^[a-z0-9][a-z0-9-]{1,48}$/ (e.g. 'session-tracker'). */
  id: string;
  /** Human-readable display name shown in Settings and error boundaries. */
  name: string;
  /** Concise label used in navigation tabs. */
  shortLabel: string;
  /** Semver string (built-in plugins share POETOOLKIT_VERSION). */
  version: string;
  /** One-sentence summary displayed on the plugin card in Settings -> General & Plugins. */
  description: string;
  /** Author or organization name. */
  author: string;
  /** Logical grouping badge displayed in Settings. */
  category: PluginCategory;
  /** Initial enablement state on fresh installs. */
  defaultEnabled: boolean;
  /** Optional hotkey action owned by this plugin (auto-unregistered when disabled). */
  hotkeyAction?: PluginHotkeyAction;
  /** Optional default accelerator badge displayed on the plugin card. */
  defaultHotkey?: string;
  /** Optional IDs of other plugins that must be enabled before this plugin can activate. */
  dependencies?: string[];
  /** Explicit runtime capabilities requested by this plugin (displayed transparently to users). */
  permissions?: PluginPermission[];
}
```

### 2.2 `PluginDefinition<TConfig>` & Lifecycle Hooks

```ts
export interface PluginHostContext<TConfig = Record<string, unknown>> {
  readonly pluginId: string;
  /** Returns the plugin's current Zod-validated configuration object. */
  getConfig(): TConfig;
  /** Checks whether another plugin (e.g. a soft dependency) is currently enabled. */
  isPluginEnabled(pluginId: string): boolean;
  /** Emits a structured dev-mode log entry scoped as `plugin:<pluginId>:<event>`. */
  log(level: DebugLogLevel, event: string, meta?: Record<string, unknown>): void;
}

export interface PluginDefinition<TConfig = Record<string, unknown>> {
  manifest: PluginManifest;
  /** Zod schema validating, coercing, and applying defaults to this plugin's config. */
  configSchema: z.ZodType<TConfig, z.ZodTypeDef, unknown>;
  /** Default configuration object matching `configSchema` (validated at registration time). */
  defaultConfig: TConfig;

  /** Called once during host bootstrap in topological dependency order. */
  onInit?(ctx: PluginHostContext<TConfig>): void | Promise<void>;
  /** Called every time the plugin transitions into the enabled state. */
  onEnable?(ctx: PluginHostContext<TConfig>): void | Promise<void>;
  /** Called every time the plugin transitions into the disabled state (or before dispose). */
  onDisable?(ctx: PluginHostContext<TConfig>): void | Promise<void>;
  /** Called after `updatePluginConfig` or `resetPluginConfig` validates a new config. */
  onConfigChange?(
    nextConfig: TConfig,
    prevConfig: TConfig,
    ctx: PluginHostContext<TConfig>,
  ): void | Promise<void>;
  /** Called during graceful host shutdown in reverse dependency order. */
  onDispose?(ctx: PluginHostContext<TConfig>): void | Promise<void>;
}
```

### 2.3 `PluginRuntimeSnapshot<TConfig>`

Immutable state snapshot broadcast from Electron Main to the Renderer over IPC:

```ts
export type PluginLifecycleStatus =
  | 'registered'
  | 'initialized'
  | 'enabled'
  | 'disabled'
  | 'error';

export interface PluginRuntimeSnapshot<TConfig = Record<string, unknown>> {
  manifest: PluginManifest;
  status: PluginLifecycleStatus;
  enabled: boolean;
  config: TConfig;
  /** Set if a lifecycle hook failed or a dependency is missing; cleared on recovery. */
  lastError?: string;
  /** IDs of installed plugins that declare this plugin in `dependencies`. */
  dependentIds: string[];
  /** Dependency IDs currently missing or disabled. */
  missingDependencies: string[];
}
```

### 2.4 `PluginRegistry` Reference

`PluginRegistry` lives in [`packages/core/src/plugins/registry.ts`](../packages/core/src/plugins/registry.ts) and is instantiated in Electron Main via `createDefaultPluginRegistry(logger)`.

| Method | Signature | Behavior |
| :--- | :--- | :--- |
| `register` | `register<TConfig>(def: PluginDefinition<TConfig>): this` | Validates ID regex, prevents duplicates, validates `defaultConfig` against `configSchema`. |
| `initializeAll` | `initializeAll(persisted?): Promise<PluginRuntimeSnapshot[]>` | Topologically sorts dependencies (throws on cycles), hydrates persisted configs (falling back to defaults if schema fails), runs `onInit`, and activates enabled plugins. |
| `setEnabled` | `setEnabled(id: string, enabled: boolean): Promise<PluginRuntimeSnapshot>` | Enabling enforces all `dependencies` are enabled. Disabling **cascade-disables** any active dependents first. |
| `updatePluginConfig` | `updatePluginConfig<T>(id, patch): Promise<PluginRuntimeSnapshot<T>>` | Merges `patch` with current config, validates strictly with `configSchema.safeParse()`, persists in memory, invokes `onConfigChange`, and emits updated snapshots. |
| `resetPluginConfig` | `resetPluginConfig<T>(id): Promise<PluginRuntimeSnapshot<T>>` | Resets the plugin back to `defaultConfig` and triggers `onConfigChange`. |
| `disposeAll` | `disposeAll(): Promise<void>` | Runs `onDisable` (for active plugins) and `onDispose` in reverse topological order. |
| `isEnabled` | `isEnabled(id: string): boolean` | Fast synchronous enablement check used by Main hotkey/log handlers. |
| `getConfig` | `getConfig<T>(id: string): T \| null` | Synchronous access to a plugin's validated config object. |
| `getSnapshot` / `listSnapshots` | `getSnapshot(id)` / `listSnapshots()` | Returns cloned `PluginRuntimeSnapshot` objects safe for IPC serialization. |
| `exportPersistedStates` | `exportPersistedStates(): Record<string, PluginPersistedState>` | Produces `{ [id]: { enabled, config } }` for atomic SQLite storage in `settings.plugins`. |
| `onChange` | `onChange(listener): () => void` | Subscribes to registry updates; returns an unsubscribe function. |

---

## 3. Renderer Plugin Host API (`@poetoolkit/desktop`)

Renderer UI descriptors live in [`apps/desktop/src/renderer/src/plugins/`](../apps/desktop/src/renderer/src/plugins/).

### 3.1 `RendererPluginDescriptor<TConfig>`

```ts
import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { OverlayPanelId, PluginRuntimeSnapshot, ToolModuleId } from '@poetoolkit/core';

export interface RendererPluginPanelProps {
  /**
   * True when mounted inside a compact FloatingOverlayCard directly over Path of Exile 2;
   * false/undefined when mounted in the full Companion window.
   */
  compactOverlay?: boolean;
}

export interface RendererPluginSettingsProps<TConfig = Record<string, unknown>> {
  /** Live runtime snapshot including `manifest`, `enabled`, `config`, and `lastError`. */
  snapshot: PluginRuntimeSnapshot<TConfig>;
  /** Validates `patch` via Main's PluginRegistry Zod schema and persists atomically to SQLite. */
  onUpdateConfig: (patch: Partial<TConfig>) => Promise<void>;
  /** Resets this plugin's config back to `defaultConfig`. */
  onResetConfig: () => Promise<void>;
}

export interface RendererPluginDescriptor<TConfig = Record<string, unknown>> {
  /** Must match the core `PluginManifest.id` registered in `PluginRegistry`. */
  id: Exclude<ToolModuleId, 'settings'>;
  /** Panel layout key for memorized overlay position/size in `DEFAULT_PANEL_LAYOUTS`. */
  panelId: Exclude<OverlayPanelId, 'settings'>;
  /** Short navigation label shown in Companion Mode & Settings tabs. */
  tabLabel: string;
  /** Header title shown on the draggable FloatingOverlayCard over PoE 2. */
  overlayTitle: string;
  /** Lucide icon shown in nav tabs, Settings tabs, and Installed Plugins cards. */
  icon: LucideIcon;
  /** Primary feature UI component. */
  PanelComponent: ComponentType<RendererPluginPanelProps>;
  /** Dedicated Settings tab rendered only while this plugin is enabled. */
  SettingsTabComponent: ComponentType<RendererPluginSettingsProps<TConfig>>;
  /**
   * Optional click-through HUD widget rendered ONLY in `hud-passthrough` mode while enabled
   * (example: `TownVendorPresetBar`).
   */
  HudWidgetComponent?: ComponentType;
  /**
   * Optional backdrop overlay rendered across HUD, Interactive, and Companion modes while enabled
   * (example: `StashRailIndicators`).
   */
  OverlayBackdropWidgetComponent?: ComponentType;
}
```

### 3.2 Registering in `RENDERER_PLUGINS`

In [`apps/desktop/src/renderer/src/plugins/index.ts`](../apps/desktop/src/renderer/src/plugins/index.ts):

```ts
export const RENDERER_PLUGINS: ReadonlyArray<RendererPluginDescriptor<any>> = [
  priceCheckRendererPlugin,
  regexSearchRendererPlugin,
  wikiLookupRendererPlugin,
  // Add your descriptor here:
  sessionTrackerRendererPlugin,
];
```

`App.tsx` and `SettingsPanel.tsx` iterate dynamically over `RENDERER_PLUGINS` filtered by live `plugins` state — **you never need to edit `App.tsx` or `SettingsPanel.tsx` to add navigation tabs, floating cards, HUD mounts, or Settings tabs** (unless you also add a new global hotkey row to `HOTKEY_ROWS` / `PANEL_LAYOUT_ROWS`).

---

## 4. Renderer Store & Preload IPC API (`useToolkitStore` & `window.poetoolkit`)

### 4.1 Zustand Store (`useToolkitStore`)

Import from `../store/useToolkitStore.js`. Key reactive state and actions available to every plugin component:

| Member | Type / Signature | Purpose |
| :--- | :--- | :--- |
| `plugins` | `PluginRuntimeSnapshot[]` | Live list of all registered plugins and their current configs. |
| `getPluginSnapshot<T>(id)` | `(id: string) => PluginRuntimeSnapshot<T> \| undefined` | Reads a typed plugin snapshot & validated config. |
| `isPluginEnabled(id)` | `(id: string) => boolean` | Checks if another plugin is active. |
| `setPluginEnabled(id, enabled)` | `(id: string, enabled: boolean) => Promise<void>` | Enables/disables a plugin via IPC and syncs SQLite + hotkeys. |
| `updatePluginConfig(id, patch)` | `(id: string, patch: Record<string, unknown>) => Promise<void>` | Updates a plugin's isolated config via IPC + Zod validation. |
| `resetPluginConfig(id)` | `(id: string) => Promise<void>` | Resets a plugin's config to defaults. |
| `settings` | `AppSettings` | Core host settings (`league`, `hotkeys`, `overlayOpacity`, `panelLayouts`, `preferredBrowserId`, etc.). |
| `overlayStatus` | `OverlayStatus` | Live overlay mode (`hidden` / `hud-passthrough` / `interactive` / `companion`), `gameAttached`, `gameFocused`, `bounds`. |
| `currentZone` | `string \| null` | Latest Path of Exile 2 zone parsed from `Client.txt`. |
| `economy` | `EconomySnapshot` | Latest `poe.ninja` league exchange snapshot (`divineToExalted`, `entriesCount`, `source`). |
| `parsedItemResult` | `ParsedItemResponse \| null` | Most recently captured or pasted PoE 2 item + instant estimate + external links. |
| `stashSnapshot` | `StashSyncSnapshot \| null` | Cached local SQLite public/imported stash items & tabs. |
| `showToast(msg, tone?)` | `(message: string, tone?: 'info' \| 'success' \| 'warn') => void` | Displays a non-intrusive toast in both HUD and Companion modes. |
| `dismissOverlayToGame()` | `() => Promise<void>` | Returns focus cleanly to Path of Exile 2 (`hud-passthrough`). |

### 4.2 Preload IPC Bridge (`window.poetoolkit`)

Exposed safely via `contextBridge.exposeInMainWorld('poetoolkit', api)` (typed in [`apps/desktop/src/main/ipc-contract.ts`](../apps/desktop/src/main/ipc-contract.ts)).

#### Plugin Host Methods
- `window.poetoolkit.listPlugins(): Promise<PluginRuntimeSnapshot[]>`
- `window.poetoolkit.setPluginEnabled(pluginId, enabled): Promise<PluginMutationResult>`
- `window.poetoolkit.updatePluginConfig(pluginId, patch): Promise<PluginMutationResult>`
- `window.poetoolkit.resetPluginConfig(pluginId): Promise<PluginMutationResult>`
- `window.poetoolkit.onPluginsChanged(cb): () => void`

#### Overlay, Window & Layout Methods
- `window.poetoolkit.setOverlayMode(mode: OverlayMode): Promise<OverlayStatus>`
- `window.poetoolkit.setOverlayMousePassthrough(ignore, forward?, interactiveRect?): Promise<void>`
- `window.poetoolkit.focusGame(): Promise<void>`
- `window.poetoolkit.updatePanelLayout(panelId, patch): Promise<AppSettings>`
- `window.poetoolkit.onOverlayStatus(cb): () => void`

#### Real-Time Game Events (`Client.txt` & Hotkeys)
- `window.poetoolkit.onGameLogEvent(cb: (event: GameLogEvent) => void): () => void`
  - `{ type: 'zone-entered', zoneName: string, timestamp: string }`
  - `{ type: 'vendor-interaction', npcName: string, timestamp: string }`
  - `{ type: 'whisper', direction: 'from' | 'to', player: string, message: string, timestamp: string }`
  - `{ type: 'log-attached', path: string }` / `{ type: 'log-error', message: string }`
- `window.poetoolkit.onHotkeyTriggered(cb: (event: HotkeyTriggeredEvent) => void): () => void`
- `window.poetoolkit.onLeagueSync(cb: (payload: LeagueSyncPayload) => void): () => void`

#### Market, Item Parsing, Stash & Wiki Services
- `window.poetoolkit.parseItemText(rawText): Promise<ParsedItemResponse>`
- `window.poetoolkit.captureClipboardItem(): Promise<ParsedItemResponse>`
- `window.poetoolkit.searchTrade2(req): Promise<TradeSearchWithEstimateResult>`
- `window.poetoolkit.refreshEconomy(league?): Promise<EconomySnapshot>`
- `window.poetoolkit.getRateLimit(): Promise<RateLimitSnapshot>`
- `window.poetoolkit.searchBaseItems(query): Promise<PoE2BaseItemEntry[]>`
- `window.poetoolkit.sendRegexToGame(regex): Promise<{ ok: boolean; error?: string }>`
- `window.poetoolkit.syncPublicStash(accountName?, force?): Promise<StashSyncSnapshot>`
- `window.poetoolkit.onStashSynced(cb): () => void`
- `window.poetoolkit.searchCodex(query, category?): Promise<CodexSearchResult[]>`
- `window.poetoolkit.searchWiki(query): Promise<WikiSearchHit[]>`
- `window.poetoolkit.fetchWikiSummary(title): Promise<WikiArticleSummary | null>`

#### System, Clipboard & Dev Logging
- `window.poetoolkit.openExternalUrl(url): Promise<BrowserOpenResult>` *(opens in user's chosen browser; blocks non-HTTP(S) schemes)*
- `window.poetoolkit.copyText(text): Promise<void>`
- `window.poetoolkit.openTradeLoginWindow(): Promise<void>`
- `window.poetoolkit.getDatabaseStats(): Promise<LocalDatabaseStats>`
- `window.poetoolkit.logDebugAction(scope, event, meta?, level?): void` *(dev-only structured log sink; secrets auto-redacted)*

---

## 5. Building Safe In-Game HUD Widgets (Click-Through Guide)

HUD widgets (`HudWidgetComponent` and `OverlayBackdropWidgetComponent`) render directly over live gameplay while the overlay is in `hud-passthrough` mode.

### Pure Read-Only HUD Widgets (Recommended Default)

Wrap your HUD widget root in `pointer-events-none` so all mouse clicks pass straight through to Path of Exile 2:

```tsx
export function SessionTimerHudWidget() {
  return (
    <div className="pointer-events-none fixed top-11 right-4 rounded-xl border border-amber-500/30 bg-obsidian-950/75 px-3 py-1.5 text-xs text-zinc-200 backdrop-blur-sm">
      Zone Timer: 02:14
    </div>
  );
}
```

### Hover-Clickable HUD Widgets (Advanced)

If your HUD widget needs clickable buttons while in `hud-passthrough` mode (like `TownVendorPresetBar`), you **MUST** follow the self-healing hit-test contract so the game can never lose mouse input:

1. **Never** rely solely on DOM `onMouseEnter`/`onMouseLeave` (fast mouse flicks out of the overlay can miss `mouseleave`).
2. Listen to global `window` `mousemove`, compare `(clientX, clientY)` against `widgetRef.current.getBoundingClientRect()`, and call:
   ```ts
   // When cursor enters your widget: pass the widget's bounding rect to Main's 80ms OS cursor watchdog!
   window.poetoolkit.setOverlayMousePassthrough(false, true, {
     x: Math.round(r.left),
     y: Math.round(r.top),
     width: Math.round(r.width),
     height: Math.round(r.height),
   });

   // When cursor leaves your widget (or right after a click):
   window.poetoolkit.setOverlayMousePassthrough(true, true);
   ```
3. Always restore passthrough in your `useEffect` cleanup (`return () => void window.poetoolkit.setOverlayMousePassthrough(true, true)`).
4. See [`apps/desktop/src/renderer/src/components/TownVendorPresetBar.tsx`](../apps/desktop/src/renderer/src/components/TownVendorPresetBar.tsx) for the complete reference implementation with post-click cooldown.

---

## 6. Extending Main Process: Custom IPC, Hotkeys, SQLite & Native OS

Most plugins work purely with `@poetoolkit/core` + existing `window.poetoolkit` APIs. When a plugin needs new backend capabilities:

### 6.1 Adding a Typed IPC Channel (3-File Pattern)

1. **Contract** (`apps/desktop/src/main/ipc-contract.ts`): Add the method signature to `PoeToolkitDesktopApi`.
2. **Main Handler** (`apps/desktop/src/main/index.ts`): Register using `handleIpc('myPlugin:doWork', async (_ev, arg) => { ... })`. Always validate IPC payloads before acting!
3. **Preload Bridge** (`apps/desktop/src/preload/index.ts`): Expose `doWork: (arg) => ipcRenderer.invoke('myPlugin:doWork', arg)` on `api`.

### 6.2 Persisting Data & Caching External APIs in SQLite (`LocalSqliteStore`)

Never create separate JSON files or native C++ database addons (`better-sqlite3` is forbidden). Use `localDb` inside `apps/desktop/src/main/index.ts`:

```ts
// 1. Permanent key-value JSON state (namespace keys with your plugin ID!)
localDb.setJson('plugin:session-tracker:history', sessions);
const saved = localDb.getJson<SessionEntry[]>('plugin:session-tracker:history');

// 2. TTL-guarded external API cache (auto-evicts expired entries & protects external rate limits)
const cacheKey = `my-plugin:lookup:${query.toLowerCase()}`;
const cached = localDb.getCachedApi<MyPayload>(cacheKey);
if (cached) return cached;

const fresh = await fetchExternalData(query);
localDb.setCachedApi(cacheKey, 'my-plugin', fresh, 15 * 60_000); // 15-minute TTL
```

### 6.3 Adding a Dedicated Rebindable Global Hotkey

To give your plugin its own rebindable hotkey (automatically unregistered when your plugin is disabled):

1. Add the action name to `PluginHotkeyAction` in `packages/core/src/plugins/types.ts` and `LogicalHotkeyAction` in `packages/native-os/src/interfaces.ts`.
2. Add the default keybinding to `HotkeyConfigSchema` in `packages/core/src/modules/manifest.ts` (e.g. `sessionTracker: z.string().min(1).default('Ctrl+Shift+T')`).
3. Add `hotkeyAction: 'sessionTracker'` and `defaultHotkey: 'Ctrl+Shift+T'` to your `PluginManifest`.
4. Wire the binding inside `registerHotkeys()` and `handleHotkeyAction()` in `apps/desktop/src/main/index.ts` (guarded by `isEnabled('session-tracker')`).
5. Add a row to `HOTKEY_ROWS` in `apps/desktop/src/renderer/src/components/SettingsPanel.tsx`.

### 6.4 Adding a New OS-Level Capability

Never import `packages/native-os/src/windows/*` from `apps/desktop`. Always:
1. Declare the OS-agnostic interface in `packages/native-os/src/interfaces.ts`.
2. Implement it for Windows in `packages/native-os/src/windows/`.
3. Stub it cleanly for Linux/macOS in `packages/native-os/src/stubs/future-platforms.ts` and wire it in `packages/native-os/src/factory.ts`.

---

## 7. End-to-End Walkthrough: Creating a Complete Plugin (`session-tracker`)

Below is a complete, working blueprint for a **Session & Zone Timer** plugin that listens to PoE 2 `Client.txt` zone transitions, displays a live click-through HUD timer badge, provides a Companion/Overlay history panel, and exposes an isolated Settings tab.

### Step 1 — Create Core Plugin Definition & Pure Domain Logic

Create `packages/core/src/plugins/session-tracker.ts`:

```ts
import { z } from 'zod';
import { POETOOLKIT_VERSION } from '../version.js';
import type { PluginDefinition } from './types.js';

export const SessionTrackerConfigSchema = z.object({
  /** Show the live zone timer badge in click-through HUD mode */
  showHudTimer: z.boolean().default(true),
  /** Ignore town/hideout transitions when counting combat maps */
  ignoreHubZones: z.boolean().default(true),
  /** Maximum recent zone runs kept in memory */
  maxHistoryEntries: z.number().int().min(5).max(200).default(50),
});

export type SessionTrackerConfig = z.infer<typeof SessionTrackerConfigSchema>;

export const DEFAULT_SESSION_TRACKER_CONFIG: SessionTrackerConfig =
  SessionTrackerConfigSchema.parse({});

export function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const SESSION_TRACKER_PLUGIN: PluginDefinition<SessionTrackerConfig> = {
  manifest: {
    id: 'session-tracker',
    name: 'Session & Zone Timer',
    shortLabel: 'Session',
    version: POETOOLKIT_VERSION,
    description:
      'Tracks Path of Exile 2 map/zone run durations from Client.txt with a minimal click-through HUD timer.',
    author: 'your-github-handle',
    category: 'utility',
    defaultEnabled: true,
    permissions: ['game-log', 'overlay-hud'],
  },
  configSchema: SessionTrackerConfigSchema,
  defaultConfig: DEFAULT_SESSION_TRACKER_CONFIG,
  onEnable(ctx) {
    ctx.log('info', 'activated', { showHudTimer: ctx.getConfig().showHudTimer });
  },
  onDisable(ctx) {
    ctx.log('info', 'deactivated');
  },
};
```

### Step 2 — Register Core IDs, Layouts & Built-In List

1. **`packages/core/src/modules/manifest.ts`**: Add `'session-tracker'` to `ToolModuleId`.
2. **`packages/core/src/overlay/layout.ts`**: Add `'session-tracker'` to `OverlayPanelId`, `DEFAULT_PANEL_LAYOUTS`, and `PANEL_SIZE_LIMITS`.
3. **`packages/core/src/plugins/builtins.ts`**: Add `SESSION_TRACKER_PLUGIN` to `BUILTIN_PLUGINS` and add `'session-tracker'` to `BuiltinPluginId` in `types.ts`.
4. **`packages/core/src/index.ts`**: Add `export * from './plugins/session-tracker.js';`.
5. **`apps/desktop/src/renderer/src/components/SettingsPanel.tsx`**: Add `{ id: 'session-tracker', label: 'Session & Zone Timer', pluginId: 'session-tracker' }` to `PANEL_LAYOUT_ROWS`.

### Step 3 — Build the Renderer Plugin (`PanelComponent`, `HudWidgetComponent`, `SettingsTabComponent`)

Create `apps/desktop/src/renderer/src/plugins/session-tracker-plugin.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { RotateCcw, Timer } from 'lucide-react';
import {
  DEFAULT_SESSION_TRACKER_CONFIG,
  formatDurationMs,
  isPoE2VendorHubZone,
  type SessionTrackerConfig,
} from '@poetoolkit/core';
import { useToolkitStore } from '../store/useToolkitStore.js';
import type {
  RendererPluginDescriptor,
  RendererPluginPanelProps,
  RendererPluginSettingsProps,
} from './types.js';

interface ZoneRun {
  zoneName: string;
  startedAtMs: number;
  durationMs: number;
}

function useSessionTrackerConfig(): SessionTrackerConfig {
  const plugins = useToolkitStore((s) => s.plugins);
  const snap = plugins.find((p) => p.manifest.id === 'session-tracker');
  return (snap?.config as SessionTrackerConfig | undefined) ?? DEFAULT_SESSION_TRACKER_CONFIG;
}

/** Lightweight click-through HUD pill rendered over PoE 2 while plugin is enabled. */
function SessionTimerHudWidget() {
  const cfg = useSessionTrackerConfig();
  const currentZone = useToolkitStore((s) => s.currentZone);
  const [enteredAtMs, setEnteredAtMs] = useState<number>(() => Date.now());
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    setEnteredAtMs(Date.now());
    setElapsedMs(0);
  }, [currentZone]);

  useEffect(() => {
    const id = setInterval(() => setElapsedMs(Date.now() - enteredAtMs), 1000);
    return () => clearInterval(id);
  }, [enteredAtMs]);

  if (!cfg.showHudTimer || !currentZone) return null;
  if (cfg.ignoreHubZones && isPoE2VendorHubZone(currentZone)) return null;

  return (
    <div className="pointer-events-none fixed top-11 right-4 inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-obsidian-950/75 px-3 py-1 font-mono text-[11px] text-amber-200 shadow-md backdrop-blur-sm">
      <Timer className="h-3 w-3 text-amber-400" />
      <span>{currentZone}</span>
      <span className="text-zinc-400">·</span>
      <span className="font-bold text-zinc-100">{formatDurationMs(elapsedMs)}</span>
    </div>
  );
}

/** Main panel shown in Companion Mode and inside the in-game FloatingOverlayCard. */
function SessionTrackerPanel({ compactOverlay }: RendererPluginPanelProps) {
  const cfg = useSessionTrackerConfig();
  const currentZone = useToolkitStore((s) => s.currentZone);
  const [runs, setRuns] = useState<ZoneRun[]>([]);

  useEffect(() => {
    let activeZone = currentZone;
    let enteredAt = Date.now();
    return window.poetoolkit.onGameLogEvent((ev) => {
      if (ev.type !== 'zone-entered') return;
      const now = Date.now();
      if (activeZone && (!cfg.ignoreHubZones || !isPoE2VendorHubZone(activeZone))) {
        const finished: ZoneRun = {
          zoneName: activeZone,
          startedAtMs: enteredAt,
          durationMs: now - enteredAt,
        };
        setRuns((prev) => [finished, ...prev].slice(0, cfg.maxHistoryEntries));
      }
      activeZone = ev.zoneName;
      enteredAt = now;
    });
  }, [cfg.ignoreHubZones, cfg.maxHistoryEntries, currentZone]);

  return (
    <div className="flex h-full flex-col gap-2.5 overflow-hidden text-xs">
      <div className="flex items-center justify-between rounded-xl border border-zinc-800 bg-obsidian-900/90 px-3 py-2">
        <span className="font-semibold text-zinc-200">
          Current Zone: <strong className="text-amber-300">{currentZone ?? 'None'}</strong>
        </span>
        <span className="font-mono text-[10px] text-zinc-400">
          {compactOverlay ? 'Overlay' : 'Companion'} · {runs.length} runs logged
        </span>
      </div>

      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto rounded-xl border border-zinc-800 bg-obsidian-900/80 p-2.5">
        {runs.length === 0 ? (
          <div className="py-8 text-center text-zinc-500">
            Enter zones in Path of Exile 2 to start recording run durations automatically.
          </div>
        ) : (
          runs.map((run) => (
            <div
              key={`${run.zoneName}-${run.startedAtMs}`}
              className="flex items-center justify-between rounded-lg border border-zinc-800/80 bg-obsidian-950/70 px-3 py-1.5"
            >
              <span className="font-medium text-zinc-200">{run.zoneName}</span>
              <span className="font-mono text-amber-300">{formatDurationMs(run.durationMs)}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/** Isolated Settings tab rendered automatically while `session-tracker` is enabled. */
function SessionTrackerSettingsTab({
  snapshot,
  onUpdateConfig,
  onResetConfig,
}: RendererPluginSettingsProps<SessionTrackerConfig>) {
  const cfg = snapshot.config;

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3 rounded-2xl border border-amber-500/25 bg-obsidian-900/92 p-3.5">
        <div>
          <div className="flex items-center gap-2">
            <Timer className="h-4 w-4 text-amber-400" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
              {snapshot.manifest.name}
            </h3>
            <span className="rounded bg-obsidian-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 ring-1 ring-zinc-800">
              v{snapshot.manifest.version}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-zinc-400">{snapshot.manifest.description}</p>
        </div>
        <button
          onClick={() => void onResetConfig()}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-700 bg-obsidian-950 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-amber-500/50 hover:text-amber-200"
        >
          <RotateCcw className="h-3 w-3" />
          Reset Plugin Defaults
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2 rounded-2xl border border-zinc-800 bg-obsidian-900/92 p-3.5 md:grid-cols-2">
        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
          <span>Show Click-Through HUD Zone Timer</span>
          <input
            type="checkbox"
            checked={cfg.showHudTimer}
            onChange={(e) => void onUpdateConfig({ showHudTimer: e.target.checked })}
            className="h-4 w-4 accent-amber-500"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-obsidian-950/60 px-3 py-2 text-xs text-zinc-200">
          <span>Ignore Towns &amp; Hideouts</span>
          <input
            type="checkbox"
            checked={cfg.ignoreHubZones}
            onChange={(e) => void onUpdateConfig({ ignoreHubZones: e.target.checked })}
            className="h-4 w-4 accent-amber-500"
          />
        </label>
      </div>
    </div>
  );
}

export const sessionTrackerRendererPlugin: RendererPluginDescriptor<SessionTrackerConfig> = {
  id: 'session-tracker',
  panelId: 'session-tracker',
  tabLabel: 'Session',
  overlayTitle: 'Session & Zone Timer',
  icon: Timer,
  PanelComponent: SessionTrackerPanel,
  SettingsTabComponent: SessionTrackerSettingsTab,
  HudWidgetComponent: SessionTimerHudWidget,
};
```

### Step 4 — Register in `RENDERER_PLUGINS` & Write Unit Tests

1. Append `sessionTrackerRendererPlugin` to `RENDERER_PLUGINS` in [`apps/desktop/src/renderer/src/plugins/index.ts`](../apps/desktop/src/renderer/src/plugins/index.ts).
2. Add Vitest unit tests in `packages/core/src/plugins/session-tracker.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { PluginRegistry } from './registry.js';
import { formatDurationMs, SESSION_TRACKER_PLUGIN } from './session-tracker.js';

describe('SESSION_TRACKER_PLUGIN', () => {
  it('registers, validates isolated config, and formats durations cleanly', async () => {
    const registry = new PluginRegistry().register(SESSION_TRACKER_PLUGIN);
    await registry.initializeAll();

    expect(registry.isEnabled('session-tracker')).toBe(true);
    expect(formatDurationMs(134_000)).toBe('02:14');

    const updated = await registry.updatePluginConfig('session-tracker', {
      maxHistoryEntries: 25,
    });
    expect(updated.config.maxHistoryEntries).toBe(25);

    await expect(
      registry.updatePluginConfig('session-tracker', { maxHistoryEntries: 1 }),
    ).rejects.toThrow('Invalid configuration');
  });
});
```

---

## 8. Reusable Core Utilities (`@poetoolkit/core`)

Before writing new parsing, networking, or regex logic, reuse these battle-tested, 97%-covered exports from `@poetoolkit/core`:

| Utility | Import From `@poetoolkit/core` | What It Does |
| :--- | :--- | :--- |
| **PoE 2 Item Parser** | `parsePoE2Item(rawText)` | Parses `Ctrl+Alt+C` (advanced) and `Ctrl+C` (standard) tooltips into structured rarity, base type, iLvl, weapon DPS, waystone tier, Prefix/Suffix tier mods, and corrupted flags. |
| **Dynamic GGG Rate Limiter** | `GggDynamicRateLimiter` | Parses GGG `X-Rate-Limit-*` response headers and queues requests automatically without tripping 429 bans. |
| **Sell Price Estimator** | `estimateItemSellPrice(...)` | Combines `poe.ninja` prices, affix tier grading, and outlier-trimmed Trade2 listings. |
| **External Link Builders** | `buildLinksForItem(...)`, `buildGuideHubLinks(...)` | Builds canonical URLs for Trade2, PoE2DB, PoE2 Wiki, Maxroll, Mobalytics, and Craft of Exile 2. |
| **PoE 2 Regex Compiler** | `compilePoE2Regex(...)`, `testPoE2RegexMatch(...)` | Compiles and evaluates PoE 2's 250-char search expressions locally. |
| **Town / Hub Zone Matcher** | `isPoE2VendorHubZone(zoneName)` | Detects PoE 2 towns and hideouts (e.g. Clearfell Encampment, Ardura Caravan, Ziggurat Refuge, Hideout). |
| **Overlay Layout Engine** | `computePanelRect(...)`, `OVERLAY_ANCHOR_OPTIONS` | Computes viewport-clamped floating card rects relative to cursor, Stash, Inventory, or saved custom bounds. |
| **ToS Command Validator** | `validateSingleActionChatCommand(cmd)` | Enforces strict single-action, <=250-char, no-newline GGG ToS rules before dispatching text. |
| **Log Sanitizer** | `DebugLogger`, `sanitizeLogMeta(...)` | Structured dev logger that automatically redacts cookies, `POESESSID`, tokens, passwords, and secrets. |

---

## 9. Security, GGG Terms of Service & Testing Requirements

Every plugin submitted to PoEToolkit MUST satisfy these non-negotiable gates:

### GGG Terms of Service Compliance
- **Zero memory reading** (`ReadProcessMemory`, process handle opening), DLL injection, or packet sniffing.
- **Zero pixel/OCR bots** or automated gameplay inputs (flask macros, auto-looting, multi-skill chains).
- **1-input-to-1-server-action**: Every dispatched chat/text action must pass `validateSingleActionChatCommand()`.
- **No Cloudflare or CAPTCHA bypassing**: Authentication must use a visible browser window (`openTradeLoginWindow()`).

### Security & Privacy Hygiene
- Validate all persisted and IPC-supplied plugin config through a strict Zod schema.
- Open external links exclusively via `window.poetoolkit.openExternalUrl(url)` (which validates `https:` / `http:` protocols).
- Never log cookies, auth headers, `POESESSID`, account secrets, or machine-specific local paths.
- Never bypass `<PluginErrorBoundary>` or Electron's `contextIsolation: true` / `nodeIntegration: false` boundary.

### Verification Commands Before Opening a PR

```powershell
# 1. Workspace builds + strict TypeScript + Vitest (>=90% lines/stmts/funcs, >=85% branches) + desktop bundle
npm run ci

# 2. Headless Electron smoke test (verifies SQLite, native addons, plugin E2E & 0 renderer errors)
npm run smoke

# 3. Validate cross-platform release packaging plan
npm run dist:check
```

### Reference Implementations in This Repository

Use the three starter plugins as live examples when building your own:
- **Clipboard + Trade2 API + Config-Driven UI**: [`price-check-plugin.tsx`](../apps/desktop/src/renderer/src/plugins/price-check-plugin.tsx)
- **HUD Widgets + Backdrop Overlays + `Client.txt` Automation**: [`regex-search-plugin.tsx`](../apps/desktop/src/renderer/src/plugins/regex-search-plugin.tsx) & [`TownVendorPresetBar.tsx`](../apps/desktop/src/renderer/src/components/TownVendorPresetBar.tsx)
- **Offline Data + Live Cached Web Search + Browser Picker**: [`wiki-lookup-plugin.tsx`](../apps/desktop/src/renderer/src/plugins/wiki-lookup-plugin.tsx)
