# Configuration schemas

Every setting PoEToolkit stores is defined by a Zod schema in `@poetoolkit/core`. The tables
below are generated from those schemas at build time: types and constraints come from the
schema, defaults from parsing an empty object, and descriptions from the TSDoc comment on each
field. Changing a schema changes this page.

Settings live in SQLite (`kv_state` → `app_settings`) with a `settings.json` mirror in the user
data folder. Every load and every update is parsed through the schema, so missing fields are
filled with their defaults.

## Plugin configurations

Each plugin's config is isolated under `AppSettings.plugins[<id>].config` and validated by the
plugin's own `configSchema`. Change it with `window.poetoolkit.updatePluginConfig(id, patch)`
(or `onUpdateConfig` in a Settings tab); invalid patches are rejected with `INVALID_CONFIG`.

### `price-check` — Marketplace & Price Checker

Schema: {js:obj}`PriceCheckPluginConfigSchema`.

```{tsapi-schema} PriceCheckPluginConfigSchema
```

### `regex-builder` — Stash & NPC Vendor Regex Search

Schema: {js:obj}`RegexSearchPluginConfigSchema`.

```{tsapi-schema} RegexSearchPluginConfigSchema
```

### `item-lookup` — Wiki, Boss & Guide Lookup

Schema: {js:obj}`WikiLookupPluginConfigSchema`.

```{tsapi-schema} WikiLookupPluginConfigSchema
```

### `pob` — Path of Building (PoE 2)

Schema: {js:obj}`PobPluginConfigSchema`.

```{tsapi-schema} PobPluginConfigSchema
```

### Persisted plugin entry

The shape of each `AppSettings.plugins[<id>]` entry ({js:obj}`PluginPersistedState`).

```{tsapi-schema} PluginPersistedEntrySchema
```

## Host settings

The root object is {js:obj}`AppSettings`, validated by {js:obj}`AppSettingsSchema`.

### `AppSettings`

Top-level fields. Nested objects are described in the sections that follow.

```{tsapi-schema} AppSettingsSchema
```

### `hotkeys`

Electron accelerators keyed by {js:obj}`HotkeyAction`. Plugin-owned keys are registered only while their plugin is enabled.

```{tsapi-schema} HotkeyConfigSchema
```

### `panelLayouts`

One {js:obj}`PanelLayoutConfigSchema` entry per {js:obj}`OverlayPanelId`, defaulting to {js:obj}`DEFAULT_PANEL_LAYOUTS`.

```{tsapi-schema} PanelLayoutsSchema
```

### Panel layout entry

Clamped further per panel by {js:obj}`PANEL_SIZE_LIMITS`.

```{tsapi-schema} PanelLayoutConfigSchema
```

### `savedRegexPresets[]`

Saved Stash/Vendor search expressions.

```{tsapi-schema} SavedRegexPresetSchema
```

### Saved stat rule

Entries of `SavedRegexPreset.selectedStats`.

```{tsapi-schema} SelectedStatRuleSchema
```

### `stashSearch`

Public stash search and Stash Rail settings. `showOverlayArrows`, `autoClearOnZoneLeave`, and
`autoSyncOnStartup` are deprecated: the `regex-builder` plugin config (`showStashOverlayArrows`,
`autoClearStashOnZoneLeave`, `autoSyncPublicStashOnStartup`) replaces them. The one-time settings
migration copies their values there once, and nothing reads them afterwards.

```{tsapi-schema} StashSearchConfigSchema
```

### `stashSearch.rail`

Position of the in-game stash tab list as fractions of the game viewport.

```{tsapi-schema} StashRailCalibrationSchema
```

### `vendorAutomation`

Deprecated. The `regex-builder` plugin config (`autoShowTownPresetBar`,
`autoOpenOnVendorDialogue`) replaces these vendor toggles. The one-time settings migration copies
their values there once, records its ID in `appliedMigrations`, and nothing reads this object
afterwards.

```{tsapi-schema} VendorAutomationConfigSchema
```

### `updates`

GitHub Releases auto-update settings.

```{tsapi-schema} UpdateConfigSchema
```
