# Changelog

All notable changes to **PoEToolkit** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Opt-in death and map session tracking, a visual route editor with bundled templates, a route generator and a typed replay SDK.
- Opt-in Community Addons for local campaign routes, independent updates and rollback, plus an offline validator.
- **Path of Building (PoE 2) plugin (`pob`)**: headless upstream `PathOfBuilding-PoE2` Lua engine in an isolated worker, build import/export (codes, XML, `pobb.in`), clipboard upgrade deltas, passive tree overlay, and Next Passive Nodes HUD, with a GitHub Releases runtime updater and a bundled offline snapshot.
- PoB runtime updater hardening: one update operation at a time; conditional `If-None-Match` release checks with rate-limit reporting and request timeouts; downloads streamed to disk with a stall timeout, byte cap, and final-host allowlist; asynchronous extraction off the Main thread's critical path with per-entry/total size caps and CRC-32 checks; every extracted file verified against upstream `manifest.xml` SHA-1s; commit SHA recorded per version (SQLite schema v3); Windows-safe swaps that retry `EPERM`/`EBUSY` renames and never delete the live runtime; stale work folders swept at startup; rollback that keeps the previous version when the target fails to start.
- PoB Lua engine: requests run one at a time with timeouts measured from dispatch, a hung or crashed worker is recycled instead of wedging the engine, hover previews are coalesced latest-wins, and workers run with V8 heap limits.
- Passive tree edits are incremental (`PobPassiveTreeEdit`, `applyPobPassiveTreeEdit`): rapid clicks compose instead of overwriting each other, the tree updates optimistically, and recalculation runs in the background without storing stale summaries.
- Decompression limits for PoB share codes, imported XML/files, and Lua-side inflation (`POB_SHARE_CODE_MAX_CHARS`, `POB_XML_MAX_BYTES`).
- Plugin contract: `PluginManifest.secondaryHotkeys` (with `opensFullViewportOverlay`), `RendererPluginDescriptor.FullViewportOverlayComponent`, and `RendererPluginDescriptor.ItemInsightComponent` rendered by `<PluginItemInsights>` inside each contributor's own error boundary.
- PoB passive tree artwork from upstream releases: node icons, allocation-state frames, and ascendancy portraits are drawn from the WebP sheets in `src/TreeData/<tree>/` (resolved through upstream `spriteCoords`), served to the renderer over a jailed `pob-asset://` protocol and loaded lazily (one portrait sheet at a time), with a per-node plain-shape fallback. Artwork updates with each runtime release; the bundled snapshot includes it, and an app update that ships a different bundle refreshes the extracted runtime.
- Artwork drift report (`buildPobTreeArtReport`) with stable issue codes, recorded on install and on first tree export, logged as `[POB] assets:report`, shown in Settings → Path of Building with **Copy artwork report**, and available via `pob:getArtReport`; runbook in `docs/guide/pob-upkeep.md`.
- PoB runtime updates stay hands-off: checks repeat about hourly while the app is open (at most every 6 hours, honoring GitHub rate limits); a release that fails manifest verification, the smoke calculation, or startup is remembered and skipped by automatic installs (a manual install retries it); a runtime that fails to boot falls back to the last verified one automatically; activating a version manually pins it (`pinnedRuntimeVersion`, shown in Settings with **Unpin**) so automatic installs and newer bundles never undo it.
- `scripts/pob-runtime-report.mjs` (headless smoke + artwork report for a snapshot) and the daily `pob-upstream-sync.yml` workflow, which re-pins the bundled release on new upstream releases and opens a pull request with the report (labelled `pob-upkeep:needs-agent` when it is not clean).
- The bundled offline PoB snapshot is a generated build artifact instead of a committed binary: `resources/pob-fallback.lock.json` pins the upstream tag and the SHA-256 of its file set, `npm run pob:bundle` / release builds generate a byte-identical `resources/pob-fallback.zip` from it and fail on any content mismatch, so upstream refreshes add about 1 KB to git history instead of 4–12 MB.

- **Developer documentation site** (Sphinx + Furo, MyST Markdown) published to GitHub Pages by `.github/workflows/docs.yml`: architecture overview, step-by-step plugin development guide, extending-the-host guide, and an API reference generated from TSDoc comments (TypeDoc → `docs/_ext/tsapi.py`) with configuration-schema tables, error codes, and hooks/events.
- `npm run docs` (strict `-W`, nitpicky) and `npm run docs:api`; the docs build fails when a public export lacks a TSDoc comment.
- Tested tutorial plugin in `docs/examples/session-tracker/` (type-checked by the docs build, run by `npm test`).
- Plugin system: `definePlugin()` / `defineRendererPlugin()` helpers, coded `PluginRegistryError` with `PLUGIN_ERROR_CODES` and `isPluginRegistryError()`, `lastErrorCode` on `PluginRuntimeSnapshot`, `resolveHotkeyBindings()` / `findPluginByHotkeyAction()`, `getBuiltinPluginManifest()`, and a `PLUGIN` log scope.
- Wiring tests (`plugins/builtins.test.ts`) that fail when a built-in plugin is missing its panel layout, size limits, or a consistent hotkey.
- `PluginManifest.trayLabel`: the tray menu now generates one entry per hotkey-owning plugin from its manifest (labels unchanged for the built-in plugins).
- `RendererPluginDescriptor.CalibrationOverlayComponent`: the host mounts a plugin's calibration surface (the Stash Rail calibrator) without naming the plugin.

### Changed
- `OverlayPanelId` and `ToolModuleId` derive from `BuiltinPluginId`; `PluginHotkeyAction`, `HotkeyAction`, and native-os `LogicalHotkeyAction` derive from `HotkeyConfigSchema`; `PanelLayoutsSchema` is built from `DEFAULT_PANEL_LAYOUTS`.
- The Electron Main process derives hotkey registration, plugin ownership checks, and hotkey-to-panel routing from plugin manifests instead of hard-coded IDs; Settings → Hotkeys / Panel Layouts rows are derived from renderer descriptors (`hotkeyLabel`, `layoutLabel`).
- Plugin lifecycle logs moved from the `APP` to the `PLUGIN` scope.
- The ~1,950-line Electron Main file is split into focused modules (`bootstrap.ts`, `context.ts`, `ipc/*`, `services/*`, `hotkeys.ts`, `tray.ts`, `bridge-events.ts`, `window.ts`, `settings-migrations.ts`, `diagnostics.ts`) that receive an explicit `MainContext` instead of module-level globals. IPC channel names and payloads are unchanged.
- Removed host special cases for `regex-builder` from the generic plugin IPC handlers, the renderer store, and `App.tsx`; its toggles are now read and written only through its plugin config, after a one-time migration (`appliedMigrations`) that copies the deprecated `vendorAutomation` / `stashSearch` values; vendor auto-open is declared with `PluginManifest.autoOpenTriggers` (`findAutoOpenTrigger`) and its dev-log event is now `plugin:auto-open` (was `vendor:auto-open`). Added `selectPluginConfig` and Vitest unit tests for the Main process.
- Every public API in `@poetoolkit/core`, `@poetoolkit/native-os`, and the desktop plugin surfaces now carries TSDoc.
- `ARCHITECTURE.md` and `docs/PLUGIN_API.md` moved into the docs site (`docs/guide/`); `AGENTS.md` rewritten as the agent map. The GitHub wiki is disabled in favor of the site.

### Fixed
- Installers now ship the bundled offline PoB runtime: `electron-builder.yml` resolved its `extraResources` paths from the wrong folder, so packaged builds silently left the snapshot out and needed a GitHub download on first launch.
- PoB passive tree: upstream mastery artwork placeholders (`isOnlyImage`) are no longer drawn as 435 allocatable phantom nodes, and pathing keeps the main tree and each ascendancy in separate point pools (main-tree clicks could previously path into an ascendancy).
- PoB level-up guidance ignores party members' level-ups from `Client.txt` (the player's character is `trackedCharacterName`, or learned from the first level-up matching the active build's class), and character names are no longer written to the dev log.
- The PoB clipboard observer only reads the clipboard while Path of Exile 2 is in front (or the interactive overlay is on it), never while the game is not running.

### Deprecated
- `BUILTIN_TOOL_MODULES` / `ToolModuleManifest` (unused by the host; read plugin manifests instead).
- `AppSettings.vendorAutomation` (`VendorAutomationConfigSchema`) and the `stashSearch` fields `showOverlayArrows`, `autoClearOnZoneLeave`, and `autoSyncOnStartup`: the `regex-builder` plugin config replaces them, and they are read only by the one-time settings migration.

## [1.0.0] — 2026-12-15

Official public open-source debut of **PoEToolkit** (MIT License) for Path of Exile 2.

### Added
- **Modular Plugin Architecture (`@poetoolkit/core` + Renderer Plugin Host)**:
  - Decoupled `PluginRegistry` with full lifecycle hooks (`onInit`, `onEnable`, `onDisable`, `onConfigChange`, `onDispose`), topological dependency resolution, cascade disabling, Zod-validated isolated per-plugin configuration, and fault isolation.
  - Migrated all three core features into standalone, runtime-toggleable plugins:
    1. **Marketplace & Price Checker** (`price-check`, `Ctrl+D`)
    2. **Stash & NPC Vendor Regex Search** (`regex-builder`, `Ctrl+R`)
    3. **Wiki, Boss & Guide Lookup** (`item-lookup`, `Ctrl+K`)
  - React `<PluginErrorBoundary>` wrapping every plugin panel, in-game HUD widget, and Settings tab.
- **Tabbed Settings UI**:
  - Dedicated **General & Plugins** tab featuring the master Installed Plugins manager (live enable/disable switches, permissions, hotkeys, and direct Configure links), overlay anchor presets & memorized sizes, click-to-rebind hotkeys, `Client.txt` watcher, GitHub Auto-Updater, Local SQLite Cache diagnostics, and About v1.0.0 card.
  - Dynamic per-plugin Settings tabs that appear and disappear automatically as plugins are toggled at runtime.
- **Custom Visual Identity & Multi-Platform Executable Icons**:
  - Vector-crafted obsidian-and-gold PoE 2 compass/diamond logo (`assets/icon.svg`) compiled into 1024×1024 PNG, 7-layer Windows `.ico` (16–256px), 7-layer macOS `.icns`, and Linux PNG icon sets via `npm run icons`.
  - Embedded across Windows NSIS Installer, Windows Portable `.exe`, macOS DMG/ZIP, Linux AppImage/tar.gz, application window chrome, system tray, UI header/About panel, and `README.md`.
- **Marketplace & Price Checker (`price-check`)**:
  - PoE 2 clipboard item parser (`Ctrl+Alt+C` with automatic `Ctrl+C` fallback), canonical base-type resolution against `/api/trade2/data/items`, `poe.ninja` live economy sync, expandable Trade2 listings with full Prefix/Suffix tier breakdowns (`P1–P10` / `S1–S10`), and outlier-trimmed Sell Price Estimator.
  - Automatic PoE 2 league detection via `poe2_production_Config.ini`, `Client.txt`, and GGG active league APIs.
- **Dual-Target Stash & NPC Vendor Regex Search (`regex-builder`)**:
  - 3-step visual Base Item + Stat + Preset regex builder respecting PoE 2's 250-character search limit.
  - Hover-clickable **Town & Vendor Quick Preset Bar** with self-healing OS cursor passthrough watchdog (`<80ms`) and automatic NPC vendor dialogue detection via `Client.txt`.
  - Click-through **Right-Side Stash Rail Indicators** supporting both Public and Non-Public stash tab layouts with visual calibration.
- **Wiki, Boss & Guide Lookup (`item-lookup`)**:
  - Offline Act 1–3 quest bonuses, boss guides, and mechanics codex paired with live `poe2wiki.net` MediaWiki search, inline Quick Read summaries, and multi-database launch buttons (PoE2 Wiki, PoE2DB, Maxroll, Mobalytics, Craft of Exile 2) with custom browser selection.
- **Core Infrastructure & Hardening**:
  - Zero-native-addon WAL-mode local SQLite persistence (`node:sqlite`) for settings, plugin configs, UI drafts, stash indexes, and TTL-guarded API caches.
  - Automated GitHub Releases Updater with HTTPS host allow-listing, path-traversal guards, and `SHA256SUMS.txt` integrity verification.
  - Cross-platform release packaging script (`scripts/build-release.mjs`) outputting standalone executables and merged `SHA256SUMS.txt`.
  - Structured developer action logger auto-enabled in `npm run dev` and auto-disabled in packaged/portable builds, with automatic secret/cookie redaction.
  - Electron `^39.8.10` frameless/transparent DWM hardening (eliminating the Windows white titlebar strip) and strict CSP / navigation / popup guards.
