# Hooks and events

Every point where plugin code is called by the host, or can subscribe to it.

## Plugin lifecycle hooks

Declared on {js:obj}`PluginDefinition` and called by the {js:obj}`PluginRegistry` in the Main
process. All are optional and may return a promise.

| Hook | Called when | Arguments | Failure handling |
| :--- | :--- | :--- | :--- |
| {js:obj}`onInit <PluginDefinition.onInit>` | Once during `initializeAll`, dependencies first | `ctx` | Status `error`, not enabled, `HOOK_FAILED` |
| {js:obj}`onEnable <PluginDefinition.onEnable>` | Each transition into `enabled` | `ctx` | Stays disabled, status `error`, `HOOK_FAILED` |
| {js:obj}`onDisable <PluginDefinition.onDisable>` | Each transition out of `enabled` (toggle, cascade, shutdown) | `ctx` | Disabled, status `error`, `HOOK_FAILED` |
| {js:obj}`onConfigChange <PluginDefinition.onConfigChange>` | After `updatePluginConfig` / `resetPluginConfig` (post-init only) | `next`, `prev`, `ctx` | New config kept, `HOOK_FAILED` |
| {js:obj}`onDispose <PluginDefinition.onDispose>` | Once during `disposeAll`, dependents first | `ctx` | Logged only |

`ctx` is a {js:obj}`PluginHostContext`. Registry state changes are also published through
{js:obj}`PluginRegistry.onChange`, which Main forwards as `event:pluginsChanged`.

## Renderer extension points

Declared on {js:obj}`RendererPluginDescriptor` and mounted by the host shell, each inside a
`<PluginErrorBoundary>`.

| Slot | Mounted | Props |
| :--- | :--- | :--- |
| `PanelComponent` | Companion window tab and in-game floating card | {js:obj}`RendererPluginPanelProps` |
| `SettingsTabComponent` | Settings tab, only while enabled | {js:obj}`RendererPluginSettingsProps` |
| `HudWidgetComponent` | Over the game in `hud-passthrough` mode, while enabled | none |
| `OverlayBackdropWidgetComponent` | In HUD, interactive, and Companion modes, while enabled | none |
| `CalibrationOverlayComponent` | While the store's `stashCalibrating` flag is set, while enabled; replaces the floating cards in interactive mode | none |
| `FullViewportOverlayComponent` | When toggled via a `secondaryHotkeys[].opensFullViewportOverlay` action (e.g. `Ctrl+Shift+T`), while enabled | none |
| `ItemInsightComponent` | Inside another plugin's item inspection card (e.g. Price Check), while enabled | {js:obj}`RendererItemInsightProps` |

## Events from Main to the renderer

Subscribe through `window.poetoolkit` ({js:obj}`PoeToolkitDesktopApi`); each `on*` method returns
an unsubscribe function. Call it in your `useEffect` cleanup.

| Subscribe with | Channel | Payload |
| :--- | :--- | :--- |
| `onPluginsChanged` | `event:pluginsChanged` | {js:obj}`PluginRuntimeSnapshot`\[] |
| `onGameLogEvent` | `event:gameLog` | {js:obj}`GameLogEvent` |
| `onHotkeyTriggered` | `event:hotkeyTriggered` | {js:obj}`HotkeyTriggeredEvent` |
| `onOverlayStatus` | `event:overlayStatus` | {js:obj}`OverlayStatus` |
| `onLeagueSync` | `event:leagueSync` | {js:obj}`LeagueSyncPayload` |
| `onStashAccountDetected` | `event:stashAccountDetected` | {js:obj}`StashAccountDetectedPayload` |
| `onStashSynced` | `event:stashSynced` | {js:obj}`StashSyncSnapshot` |
| `onUpdateStatus` | `event:updateStatus` | {js:obj}`UpdateState` |
| `onPobRuntimeStatus` | `event:pobRuntimeStatus` | {js:obj}`PobRuntimeStatus` |
| `onPobItemDelta` | `event:pobItemDelta` | {js:obj}`PobItemDeltaResult` |
| `onPobActiveBuildChanged` | `event:pobActiveBuildChanged` | {js:obj}`PobActiveBuildChangedPayload` |

Most components should read the same data from {js:obj}`useToolkitStore`, which already
subscribes to every event; subscribe directly only for event streams the store does not keep,
such as every `zone-entered` event.

## Game log events

{js:obj}`GameLogEvent` is parsed from `Client.txt` by {js:obj}`IncrementalClientLogWatcher`:

| `type` | Fields | Meaning |
| :--- | :--- | :--- |
| `zone-entered` | `zoneName`, `timestamp` | The player entered a zone (towns, hideouts, maps). |
| `vendor-interaction` | `npcName`, `timestamp` | Dialogue with an NPC vendor started. |
| `whisper` | `direction`, `player`, `message`, `timestamp` | A whisper was sent or received. |
| `level-up` | `characterName`, `className`, `level`, `timestamp`, `isOwnCharacter` | A character reached a new level (`isOwnCharacter` filters out party members). |
| `log-attached` | `path` | The watcher started tailing a file. |
| `log-error` | `message` | The log could not be read. |

A plugin can ask Main to open its panel when one of these events arrives by declaring
`autoOpenTriggers` in its manifest ({js:obj}`PluginAutoOpenTrigger`). Main resolves the first
matching trigger with {js:obj}`findAutoOpenTrigger`, only while the overlay is attached in
`hud-passthrough` mode, and then sends `event:hotkeyTriggered` for that plugin's `hotkeyAction`.
The built-in `regex-builder` plugin uses this to open in Vendor mode on `vendor-interaction`.

## Hotkey actions

{js:obj}`HotkeyAction` is the set of keys of {js:obj}`HotkeyConfigSchema`. Host actions
({js:obj}`HostHotkeyAction`) are always registered; every other action is owned by the plugin
whose manifest declares it in `hotkeyAction` and is registered only while that plugin is enabled
({js:obj}`resolveHotkeyBindings`). Defaults are listed on {doc}`configuration`.

## Dev log scopes

{js:obj}`DebugLogScope` tags every structured log line. Plugin lifecycle events, and everything a
plugin logs with `ctx.log`, use the `[PLUGIN]` scope as `plugin:<id>:<event>`. Logging is on in
`npm run dev` and off in packaged builds unless started with `POETOOLKIT_DEBUG=1` or `--debug`.
