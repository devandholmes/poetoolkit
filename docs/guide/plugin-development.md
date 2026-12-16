# Plugin development guide

This tutorial builds a complete plugin, **Session & Zone Timer** (`session-tracker`), on top of
PoEToolkit's plugin system. It reads zone changes from `Client.txt`, shows a click-through timer
over the game, keeps a run history panel, and has its own Settings tab. Along the way it reuses a
core utility from the built-in Stash & Vendor Regex plugin and shows how to depend on another
plugin.

The core half of this plugin is real code in
[`docs/examples/session-tracker/`](../examples/session-tracker/session-tracker.ts): the docs build
type-checks it and `npm test` runs its tests, so the snippets below cannot go stale.

## Before you start

- Install Node.js 22.12 or newer, run `npm install`, and check that `npm run dev` starts the app.
- Skim {doc}`architecture`, especially [the plugin model](architecture.md#the-plugin-model).
- Know the two halves of every plugin:

  | Half | Lives in | Runs in | Contract |
  | :--- | :--- | :--- | :--- |
  | Core definition | `packages/core/src/plugins/<id>.ts` | Electron Main (and tests) | {js:obj}`PluginDefinition` |
  | Renderer descriptor | `apps/desktop/src/renderer/src/plugins/<id>-plugin.tsx` | Renderer | {js:obj}`RendererPluginDescriptor` |

  The core half must stay pure TypeScript: no `electron`, `node:*`, or DOM imports.

## Step 1: Define the configuration schema

Each plugin owns an isolated configuration object, validated by its own Zod schema in the Main
process and stored under `AppSettings.plugins['session-tracker'].config`.

```{literalinclude} ../examples/session-tracker/session-tracker.ts
:language: ts
:start-after: "// tutorial:schema:start"
:end-before: "// tutorial:schema:end"
```

Three rules keep configs safe across releases:

- **Default every field.** Saved configs are re-validated on every start; a field without a
  default makes older saved configs invalid, and the registry then resets them
  (`INVALID_SAVED_CONFIG`).
- **Derive the defaults from the schema** (`Schema.parse({})`), so `defaultConfig` can never
  fail validation (`INVALID_DEFAULT_CONFIG`).
- **Write a TSDoc comment on every field.** The comments become the descriptions in the
  {doc}`../reference/configuration`.

## Step 2: Write the domain logic as pure functions

Keep logic in plain functions that take everything they need as arguments. They are trivial to
unit-test and can run in either process.

```{literalinclude} ../examples/session-tracker/session-tracker.ts
:language: ts
:start-after: "// tutorial:logic:start"
:end-before: "// tutorial:logic:end"
```

`recordZoneChange` reuses {js:obj}`isPoE2VendorHubZone`, which the built-in regex plugin uses to
show its Town Quick Bar. Before writing parsing, networking, or matching code, check what core
already provides:

| Need | Reuse | Notes |
| :--- | :--- | :--- |
| Parse a copied item | {js:obj}`parsePoE2Item` | Standard (`Ctrl+C`) and advanced (`Ctrl+Alt+C`) tooltips. |
| Price an item | {js:obj}`PoeNinjaEconomyService`, {js:obj}`estimateItemSellPrice` | Main owns the instances; reach them over IPC. |
| Call GGG APIs | {js:obj}`Trade2Client`, {js:obj}`GggDynamicRateLimiter` | Never call GGG without the rate limiter. |
| Build or test a search expression | {js:obj}`compileItemSearchRegex`, {js:obj}`buildMinNumberRegex`, {js:obj}`testPoE2RegexMatch` | Respects the 250-character limit. |
| Detect towns and hideouts | {js:obj}`isPoE2VendorHubZone` | Substring match on zone names. |
| Place a floating panel | {js:obj}`computePanelRect` | Used by `FloatingOverlayCard`. |
| Send text to the game | {js:obj}`validateSingleActionChatCommand` | Mandatory before any dispatch (GGG ToS). |
| Log safely | {js:obj}`DebugLogger`, {js:obj}`sanitizeDebugMeta` | Redacts cookies, tokens, and `POESESSID`. |
| Link out | {js:obj}`buildLinksForItem`, {js:obj}`buildPoe2WikiUrl` | Open with `window.poetoolkit.openExternalUrl`. |

## Step 3: Declare the plugin

{js:obj}`definePlugin` ties the manifest, the config contract, and the lifecycle hooks together
and infers the config type from the schema.

```{literalinclude} ../examples/session-tracker/session-tracker.ts
:language: ts
:start-after: "// tutorial:definition:start"
:end-before: "// tutorial:definition:end"
```

The {js:obj}`PluginManifest` fields that matter most:

- `id` is permanent. It keys persisted settings, IPC calls, the renderer descriptor, the panel
  layout, and the navigation tab. Renaming it loses users' settings.
- `defaultEnabled` applies only to fresh installs; afterwards the user's choice is persisted.
- `permissions` are shown to users on the plugin card. Declare everything the plugin touches.
- `hotkeyAction` / `defaultHotkey` give the plugin a rebindable hotkey (see step 7), and
  `trayLabel` names its entry in the tray menu.
- `autoOpenTriggers` open the plugin's panel when a game log event arrives while the plugin is
  enabled and the overlay is attached in HUD mode. Each {js:obj}`PluginAutoOpenTrigger` names the
  `gameLogEvent`; its optional `configToggle` names a boolean field of the plugin's config that
  must be `true`, and its `panelParams` are added to the `event:hotkeyTriggered` payload. A
  trigger needs a `hotkeyAction`, since the panel opens as if its hotkey were pressed.

The hooks are all optional and may be `async`:

| Hook | Called | If it throws |
| :--- | :--- | :--- |
| `onInit(ctx)` | Once at startup, in dependency order | Plugin goes to `error`, is not enabled |
| `onEnable(ctx)` | Each time the plugin becomes enabled | Plugin stays disabled with status `error` |
| `onDisable(ctx)` | Each time it is disabled, including cascades and shutdown | Plugin is disabled with status `error` |
| `onConfigChange(next, prev, ctx)` | After a validated config update or reset | New config is kept; `HOOK_FAILED` recorded |
| `onDispose(ctx)` | Once at shutdown, after `onDisable` | Logged only |

Every hook receives a {js:obj}`PluginHostContext`: `getConfig()`, `isPluginEnabled(id)`, and
`log(level, event, meta)` (written to the `[PLUGIN]` dev log scope).

### Building on other plugins

There are two ways to build on an existing plugin:

- **Soft integration** (shown above): check `ctx.isPluginEnabled('regex-builder')` and adapt.
  Your plugin works with or without the other one.
- **Hard dependency**: list it in `manifest.dependencies`, for example
  `dependencies: ['price-check']`. The registry then initializes your plugin after the
  dependency, refuses to enable it while the dependency is disabled (`MISSING_DEPENDENCIES`), and
  disables it automatically when the user disables the dependency. Step 5 tests this behaviour.

## Step 4: Register it with the host

Put the definition at `packages/core/src/plugins/session-tracker.ts`. Inside the core package,
import from relative paths instead of `@poetoolkit/core`:

```ts
import { isPoE2VendorHubZone } from '../regex/vendor.js';
import { POETOOLKIT_VERSION } from '../version.js';
import { definePlugin } from './define.js';
```

Then make three edits. The compiler and the wiring tests point at anything you miss.

1. **Add the ID to {js:obj}`BuiltinPluginId`** in `packages/core/src/plugins/types.ts`:

   ```ts
   export type BuiltinPluginId = 'price-check' | 'regex-builder' | 'item-lookup' | 'session-tracker';
   ```

   {js:obj}`OverlayPanelId` and {js:obj}`ToolModuleId` derive from this union, so TypeScript now
   reports `Property '"session-tracker"' is missing` for {js:obj}`DEFAULT_PANEL_LAYOUTS` and
   {js:obj}`PANEL_SIZE_LIMITS` in `packages/core/src/overlay/layout.ts`. Add both entries:

   ```ts
   // DEFAULT_PANEL_LAYOUTS
   'session-tracker': { anchor: 'left-of-inventory', width: 420, height: 480 },
   // PANEL_SIZE_LIMITS
   'session-tracker': { minWidth: 340, minHeight: 320, maxWidth: 900, maxHeight: 900 },
   ```

   {js:obj}`PanelLayoutsSchema` is built from `DEFAULT_PANEL_LAYOUTS`, so saved settings pick up
   the new panel automatically.

2. **Append the definition to {js:obj}`BUILTIN_PLUGINS`** in
   `packages/core/src/plugins/builtins.ts`. The order there is the navigation order.

3. **Export it** from `packages/core/src/index.ts`:

   ```ts
   export * from './plugins/session-tracker.js';
   ```

`packages/core/src/plugins/builtins.test.ts` now checks the new plugin's wiring: a valid unique
ID, the release version, a panel layout and size limits, a schema-valid default config, and (if
it has one) a hotkey whose default matches the settings schema.

## Step 5: Test the core plugin

Test through the public registry API, the same way the host uses the plugin:

```{literalinclude} ../examples/session-tracker/session-tracker.test.ts
:language: ts
:start-after: "// tutorial:test:start"
:end-before: "// tutorial:test:end"
```

In the repository, put the tests next to the source (`session-tracker.test.ts`) and run:

```powershell
npm run test:coverage
```

CI requires at least 90% lines, statements, and functions and 85% branches across
`packages/core` and `packages/native-os`. Assert on error codes
({js:obj}`isPluginRegistryError`) rather than on message text.

## Step 6: Build the renderer UI

Create `apps/desktop/src/renderer/src/plugins/session-tracker-plugin.tsx`. A descriptor needs a
panel and a Settings tab; HUD widgets are optional. This exact code was compiled against the
current renderer API when this guide was written.

```tsx
import { useEffect, useState } from 'react';
import { RotateCcw, Timer } from 'lucide-react';
import {
  DEFAULT_SESSION_TRACKER_CONFIG,
  formatDurationMs,
  INITIAL_SESSION_STATE,
  isPoE2VendorHubZone,
  recordZoneChange,
  type SessionState,
  type SessionTrackerConfig,
} from '@poetoolkit/core';
import { useToolkitStore } from '../store/useToolkitStore.js';
import {
  defineRendererPlugin,
  type RendererPluginPanelProps,
  type RendererPluginSettingsProps,
} from './types.js';

/** Live, validated config of this plugin (defaults until the first IPC round-trip). */
function useSessionTrackerConfig(): SessionTrackerConfig {
  const snapshot = useToolkitStore((s) => s.getPluginSnapshot<SessionTrackerConfig>('session-tracker'));
  return snapshot?.config ?? DEFAULT_SESSION_TRACKER_CONFIG;
}

/** Click-through HUD badge: rendered over the game only in `hud-passthrough` mode. */
function SessionTimerHudWidget() {
  const config = useSessionTrackerConfig();
  const currentZone = useToolkitStore((s) => s.currentZone);
  const [enteredAtMs, setEnteredAtMs] = useState(() => Date.now());
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => setEnteredAtMs(Date.now()), [currentZone]);
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  if (!config.showHudTimer || !currentZone) return null;
  if (config.ignoreHubZones && isPoE2VendorHubZone(currentZone)) return null;

  return (
    <div className="pointer-events-none fixed right-4 top-11 inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-obsidian-950/75 px-3 py-1 font-mono text-[11px] text-amber-200 backdrop-blur-sm">
      <Timer className="h-3 w-3 text-amber-400" />
      <span>{currentZone}</span>
      <span className="font-bold text-zinc-100">{formatDurationMs(nowMs - enteredAtMs)}</span>
    </div>
  );
}

/** Main panel: Companion window and the in-game floating card. */
function SessionTrackerPanel({ compactOverlay }: RendererPluginPanelProps) {
  const config = useSessionTrackerConfig();
  const [session, setSession] = useState<SessionState>(INITIAL_SESSION_STATE);

  // Subscribe to Client.txt events; the returned function unsubscribes on unmount.
  useEffect(
    () =>
      window.poetoolkit.onGameLogEvent((event) => {
        if (event.type !== 'zone-entered') return;
        setSession((prev) => recordZoneChange(prev, event.zoneName, Date.now(), config));
      }),
    [config],
  );

  return (
    <div className={compactOverlay ? 'space-y-1.5 text-xs' : 'space-y-2 text-sm'}>
      <div className="font-semibold text-zinc-200">
        Current zone: <span className="text-amber-300">{session.activeZone ?? 'none yet'}</span>
      </div>
      {session.runs.length === 0 ? (
        <p className="text-zinc-500">Enter a zone in Path of Exile 2 to start timing runs.</p>
      ) : (
        <ul className="space-y-1">
          {session.runs.map((run) => (
            <li key={`${run.zoneName}-${run.startedAtMs}`} className="flex justify-between">
              <span className="text-zinc-200">{run.zoneName}</span>
              <span className="font-mono text-amber-300">{formatDurationMs(run.durationMs)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Isolated Settings tab, shown only while the plugin is enabled. */
function SessionTrackerSettingsTab({
  snapshot,
  onUpdateConfig,
  onResetConfig,
}: RendererPluginSettingsProps<SessionTrackerConfig>) {
  const cfg = snapshot.config;
  return (
    <div className="space-y-3 text-xs text-zinc-200">
      <div className="flex items-center justify-between">
        <h3 className="font-bold uppercase tracking-wider text-amber-300">{snapshot.manifest.name}</h3>
        <button onClick={() => void onResetConfig()} className="inline-flex items-center gap-1">
          <RotateCcw className="h-3 w-3" /> Reset to defaults
        </button>
      </div>
      <label className="flex items-center justify-between">
        <span>Show the HUD zone timer</span>
        <input
          type="checkbox"
          checked={cfg.showHudTimer}
          onChange={(e) => void onUpdateConfig({ showHudTimer: e.target.checked })}
        />
      </label>
      <label className="flex items-center justify-between">
        <span>Ignore towns and hideouts</span>
        <input
          type="checkbox"
          checked={cfg.ignoreHubZones}
          onChange={(e) => void onUpdateConfig({ ignoreHubZones: e.target.checked })}
        />
      </label>
      <label className="flex items-center justify-between">
        <span>Runs to keep (5-200)</span>
        <input
          type="number"
          min={5}
          max={200}
          value={cfg.maxHistoryEntries}
          onChange={(e) => void onUpdateConfig({ maxHistoryEntries: Number(e.target.value) })}
        />
      </label>
    </div>
  );
}

export const sessionTrackerRendererPlugin = defineRendererPlugin<SessionTrackerConfig>({
  id: 'session-tracker',
  panelId: 'session-tracker',
  tabLabel: 'Session',
  overlayTitle: 'Session & Zone Timer',
  icon: Timer,
  PanelComponent: SessionTrackerPanel,
  SettingsTabComponent: SessionTrackerSettingsTab,
  HudWidgetComponent: SessionTimerHudWidget,
});
```

Append `sessionTrackerRendererPlugin` to `RENDERER_PLUGINS` in
`apps/desktop/src/renderer/src/plugins/index.ts`. Without touching `App.tsx` or
`SettingsPanel.tsx`, the plugin now gets:

- a card with an Enable/Disable switch in **Settings → General & Plugins**,
- a **Settings tab** that exists only while it is enabled,
- a row in **Settings → Panel Layouts** (label: `layoutLabel`, default `overlayTitle`),
- a navigation tab in Companion mode and a draggable floating card over the game,
- HUD widget mounting in `hud-passthrough` mode,
- a `<PluginErrorBoundary>` around every surface, so a crash shows a fallback instead of taking
  down the overlay.

Things to know about the renderer side:

- Read state with **narrow selectors** (`useToolkitStore((s) => s.currentZone)`); the full
  {js:obj}`ToolkitState` is in the API reference.
- `onUpdateConfig(patch)` goes to Main, is validated by your schema, and comes back as a new
  snapshot. Invalid values show a warning toast and are not stored.
- Component state is lost when a panel unmounts (for example when the overlay closes). State that
  must survive belongs in Main or SQLite; see {doc}`extending-the-host`.
- Talk to Main only through `window.poetoolkit` ({js:obj}`PoeToolkitDesktopApi`); the renderer
  has no Node access.

## Step 7: Give it a hotkey (optional)

1. Add a defaulted key to {js:obj}`HotkeyConfigSchema` in
   `packages/core/src/modules/manifest.ts`:

   ```ts
   /** Open the Session & Zone Timer (owned by `session-tracker`). */
   sessionTracker: z.string().default('Ctrl+Shift+T'),
   ```

   {js:obj}`PluginHotkeyAction` derives from the schema's keys, so `'sessionTracker'` is now a
   valid action.

2. Declare it in the manifest: `hotkeyAction: 'sessionTracker', defaultHotkey: 'Ctrl+Shift+T'`.
3. Optionally set `hotkeyLabel` on the renderer descriptor for the Settings → Hotkeys row.

That is all. Main registers the accelerator only while the plugin is enabled
({js:obj}`resolveHotkeyBindings`), and when it fires, opens the panel whose module ID is the
plugin ID. The tray menu gets an entry that does the same, labelled with the manifest's
`trayLabel` (or its `name`) and greyed out while the plugin is disabled. Users can rebind it in Settings → Hotkeys. The wiring test fails if `defaultHotkey`
and the schema default disagree, or if two plugins claim the same action.

### More hotkeys, full-viewport overlays, and item insights

A plugin can own extra hotkeys with `manifest.secondaryHotkeys` (each needs its own defaulted
{js:obj}`HotkeyConfigSchema` key, a `label` for Settings → Hotkeys, and an optional `trayLabel`).
They follow the same rules: registered only while the plugin is enabled and checked by the wiring
test.

Two renderer surfaces let a plugin extend the host without the host naming it:

- **`FullViewportOverlayComponent`** — a full-window interactive surface (the PoB passive tree
  overlay). Open it from a secondary hotkey with `opensFullViewportOverlay: true`, or from the
  plugin's own UI with `setFullViewportOverlay(pluginId)`. The host tracks the open overlay by
  plugin ID (`fullViewportOverlayPluginId`) and closes it when the plugin is disabled.
- **`ItemInsightComponent`** — a small insight about an item another plugin is showing (the PoB
  upgrade-delta strip inside Price Check). Item views render `<PluginItemInsights>`, which mounts
  every enabled plugin's insight inside that plugin's own `PluginErrorBoundary`, so neither
  plugin imports the other and a crash is attributed to the right plugin.

## Step 8: Verify

```powershell
npm run ci          # typecheck, tests with coverage, production build
npm run smoke       # Windows: launches the built app headlessly, expects 0 renderer errors
npm run docs        # rebuilds this site; fails if a public export lacks a TSDoc comment
```

Then run `npm run dev`, enable and disable the plugin in Settings, change its config, and check
the `[PLUGIN]` lines in the dev log.

## HUD widgets that stay safe over the game

HUD widgets render over live gameplay in `hud-passthrough` mode. They must never steal input from
the game.

**Read-only widgets (recommended):** put `pointer-events-none` on the root, as
`SessionTimerHudWidget` does. Every click passes through to Path of Exile 2.

**Clickable widgets (advanced):** if a HUD widget needs buttons, follow the contract that
`TownVendorPresetBar` implements:

1. Track the cursor with a global `window` `mousemove` listener and compare it with
   `ref.current.getBoundingClientRect()`. Do not rely only on `mouseenter`/`mouseleave`; fast
   flicks out of the window can skip `mouseleave`.
2. When the cursor enters, capture the mouse and hand Main your bounds:

   ```ts
   const r = ref.current.getBoundingClientRect();
   void window.poetoolkit.setOverlayMousePassthrough(false, true, {
     x: Math.round(r.left),
     y: Math.round(r.top),
     width: Math.round(r.width),
     height: Math.round(r.height),
   });
   ```

   Main's 80 ms watchdog restores click-through as soon as the OS cursor leaves that rectangle.
3. When the cursor leaves, or right after a click, restore click-through with
   `setOverlayMousePassthrough(true, true)`.
4. Restore click-through in the `useEffect` cleanup as well.

## File checklist

| File | Change |
| :--- | :--- |
| `packages/core/src/plugins/<id>.ts` | Schema, defaults, pure logic, `definePlugin(...)` |
| `packages/core/src/plugins/<id>.test.ts` | Unit tests through `PluginRegistry` |
| `packages/core/src/plugins/types.ts` | Add the ID to `BuiltinPluginId` |
| `packages/core/src/overlay/layout.ts` | `DEFAULT_PANEL_LAYOUTS` and `PANEL_SIZE_LIMITS` entries |
| `packages/core/src/plugins/builtins.ts` | Append to `BUILTIN_PLUGINS` |
| `packages/core/src/index.ts` | `export * from './plugins/<id>.js'` |
| `apps/desktop/src/renderer/src/plugins/<id>-plugin.tsx` | `defineRendererPlugin(...)` |
| `apps/desktop/src/renderer/src/plugins/index.ts` | Append to `RENDERER_PLUGINS` |
| `packages/core/src/modules/manifest.ts` | Only for a hotkey: add the key to `HotkeyConfigSchema` |
| `apps/desktop/src/main/*`, `preload/*` | Only for new IPC: see {doc}`extending-the-host` |
