<div align="center">

<img src="assets/icon.svg" alt="PoEToolkit logo" width="112" height="112" />

# PoEToolkit

**A free, open-source in-game overlay companion platform for Path of Exile 2 — built on a modular plugin architecture anyone can extend.**

[![Release](https://img.shields.io/badge/release-v1.0.0-f59e0b?style=flat-square)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-10b981?style=flat-square)](LICENSE)
[![GGG ToS Compliant](https://img.shields.io/badge/GGG%20ToS-Compliant-38bdf8?style=flat-square)](SECURITY.md)
[![Coverage](https://img.shields.io/badge/coverage-97%25%20lines-22c55e?style=flat-square)](vitest.config.ts)

*Plugin-First Architecture · Click-Through Overlay Foundation · Zero Paywalls · Zero Memory Reading*

</div>

---

## Why PoEToolkit?

Most Path of Exile overlay tools are monolithic or gate features behind paywalls, forcing players to juggle half a dozen separate apps and forcing developers to rebuild transparent windowing, global hooks, rate limiters, and local storage from scratch.

**PoEToolkit** takes a different approach: it is a **lightweight, plugin-based overlay companion platform** for **Path of Exile 2**. The core host solves the hard desktop-overlay infrastructure once — transparent click-through rendering, window-scoped hotkeys, `Client.txt` event streaming, local WAL-mode SQLite caching, GGG ToS guardrails, and auto-updates — so **anyone can enable only what they want or build and plug in new tools without touching core internals.**

---

## Core Platform Capabilities

- **Modular Plugin Engine (`PluginRegistry`)**: Every user-facing feature is an isolated plugin with lifecycle hooks (`onInit`, `onEnable`, `onDisable`, `onConfigChange`, `onDispose`), dependency resolution, Zod-validated configuration schemas, and runtime hot-toggling.
- **Tabbed Settings & Fault Isolation**: Manage installed plugins live from **Settings → General & Plugins**. Active plugins automatically mount their own dedicated Settings tab, hotkeys, and optional HUD widgets — all wrapped in React `<PluginErrorBoundary>` so a misbehaving plugin can never crash the host overlay.
- **Zero-Clutter In-Game Overlay & Companion Modes**: Automatically attaches to Path of Exile 2 (Windowed Fullscreen) as a transparent, click-through HUD with draggable/resizable floating cards, memorized anchor presets, and instant `Esc` / backdrop dismiss back to the game — and seamlessly falls back to a standalone Companion window when PoE 2 is closed.
- **Shared Native & Data Primitives**: Built-in `Client.txt` zone & NPC event watcher, automatic league/account detection, installed browser picker, dynamic GGG rate-limiter, WAL-mode SQLite cache (`node:sqlite`, zero native C++ addons), and SHA-256 verified GitHub Auto-Updater.

---

## Starter Plugins (Included in v1.0.0)

PoEToolkit ships with **three starter plugins** to cover essential day-one gameplay out of the box and serve as clean, real-world reference implementations for plugin authors. Every starter plugin can be toggled on or off at runtime:

| Plugin ID | Starter Plugin | Default Hotkey | What It Demonstrates & Provides |
| :--- | :--- | :---: | :--- |
| `price-check` | **Marketplace & Price Checker** | `Ctrl+D` | Clipboard item parsing (`Ctrl+Alt+C` / `Ctrl+C`), canonical Trade2 base resolution, `poe.ninja` sync, expandable Prefix/Suffix listings, and an outlier-trimmed Sell Price Estimator. |
| `regex-builder` | **Stash & NPC Vendor Regex Search** | `Ctrl+R` | 3-step Base Item + Stat + Preset regex builder (250-char limit), hover-clickable Town Quick Bar HUD widget, `Client.txt` vendor triggers, and right-side Stash Rail highlight arrows. |
| `item-lookup` | **Wiki, Boss & Guide Lookup** | `Ctrl+K` | Offline Act 1–3 quest bonuses & boss guides, live `poe2wiki.net` search with inline Quick Read extracts, and multi-database links in your preferred browser. |

Core host hotkeys: `Shift+F9` (Toggle HUD / Interactive) and `Shift+F10` (Open Settings & Plugins). All bindings are click-to-rebind in **Settings → General & Plugins**.

> **Just the beginning:** These three modules are only the starting foundation. The platform is designed for the community to add new plugins — such as crafting simulators, Path of Building upgrade comparisons, campaign checklists, loot filter editors, session profit trackers, or custom HUD widgets — directly on top of the host API.

---

## Community Addons

Enable Community Addons in Settings to import local campaign checklists. See the [route guide](docs/guide/community-addons.md) for two examples, the permission model and the offline author kit.

## Extending PoEToolkit (Build Your Own Plugin)

Adding a new plugin requires **zero rewrites to the overlay shell, Settings tab bar, or SQLite persistence layer**:

1. **Define a Core Plugin** (`packages/core/src/plugins/`): Call `definePlugin()` with a `PluginManifest`, Zod `configSchema`, defaults, and lifecycle hooks, add its ID to `BuiltinPluginId`, and register it in `BUILTIN_PLUGINS`.
2. **Create Its UI Descriptor** (`apps/desktop/src/renderer/src/plugins/`): Call `defineRendererPlugin()` with a `PanelComponent`, isolated `SettingsTabComponent`, and optional in-game `HudWidgetComponent`.
3. **Register in `RENDERER_PLUGINS`**: Append one entry in `apps/desktop/src/renderer/src/plugins/index.ts`. Your plugin automatically gets a live toggle switch in Settings, its own Settings tab, a Companion nav tab, a draggable in-game floating card, atomic SQLite config persistence, and `<PluginErrorBoundary>` isolation.
4. **Add Tests & Verify**: Cover your schema/logic with Vitest unit tests and run `npm run ci`.

See the step-by-step **[Plugin development guide](https://edwardyliu.github.io/poetoolkit/guide/plugin-development.html)**, the generated **[API reference](https://edwardyliu.github.io/poetoolkit/reference/api/index.html)**, and the **[architecture overview](https://edwardyliu.github.io/poetoolkit/guide/architecture.html)** on the documentation site.

---

## Screenshots

| Tabbed Settings & Live Plugin Manager | Marketplace & Price Checker (Starter Plugin) |
| :---: | :---: |
| ![Settings & Plugins](docs/screenshots/settings.png) | ![Price Checker](docs/screenshots/price-check.png) |

| Stash & Vendor Regex Search (Starter Plugin) | Wiki, Bosses & Guides Lookup (Starter Plugin) |
| :---: | :---: |
| ![Regex Builder](docs/screenshots/regex-builder.png) | ![Wiki & Guides](docs/screenshots/item-lookup.png) |

---

## Quickstart

### Option A — Download Standalone Executable (Windows 10/11)

1. Download the latest release from **[GitHub Releases](https://github.com/edwardyliu/poetoolkit/releases)**:
   - **Installer**: `PoEToolkit-Setup-1.0.0-x64.exe` (NSIS installer with shortcuts & built-in GitHub Auto-Updater)
   - **Portable**: `PoEToolkit-Portable-1.0.0-x64.exe` (zero-install single executable)
2. Verify integrity against `SHA256SUMS.txt` if desired.
3. Run Path of Exile 2 in **Windowed Fullscreen** mode and launch PoEToolkit.
4. Press `Shift+F10` anytime to toggle plugins, configure hotkeys, adjust overlay anchors, or customize individual plugin settings.

### Option B — Run From Source (Developers & Plugin Authors)

**Prerequisites**: Node.js `>=22.12` (includes built-in `node:sqlite`) and npm `>=10`.

```powershell
# 1. Clone and install workspace dependencies
git clone https://github.com/edwardyliu/poetoolkit.git
cd poetoolkit
npm install

# 2. Launch interactive dev mode (Vite HMR + structured dev action logging)
npm run dev
```

---

## Building, Testing & Packaging

```powershell
# Full CI gate: workspace builds + strict typecheck + 90%+ coverage tests + production bundle
npm run ci

# Electron runtime smoke test (verifies SQLite, native addons, plugin E2E & 0 renderer errors)
npm run smoke

# Regenerate all platform icons (.ico, .icns, .png, renderer SVG) from assets/icon.svg
npm run icons

# Validate cross-platform release plan without packaging
npm run dist:check

# Build standalone executables + release/SHA256SUMS.txt
npm run dist:win      # Windows NSIS Installer + Portable .exe
npm run dist:linux    # Linux AppImage + tar.gz
npm run dist:mac      # macOS DMG + ZIP
```

---

## GGG Terms of Service & Privacy

PoEToolkit is engineered from the ground up to respect **Grinding Gear Games' Terms of Service**:

- **No memory reading**, DLL injection, pixel/OCR scraping, or automated gameplay bots.
- **Strict 1-key-to-1-server-action limit** enforced by `validateSingleActionChatCommand()`.
- **No Cloudflare or CAPTCHA bypasses**; Trade2 session sign-in uses a visible official login window.
- **Dynamic GGG rate-limit compliance** backed by local SQLite TTL caches.
- **Zero telemetry**: All configuration, plugin states, and caches stay locally in `<userData>/poetoolkit.sqlite`. Dev logs are automatically disabled in packaged/portable releases.

---

## Documentation

- **[Developer documentation site](https://edwardyliu.github.io/poetoolkit/)** — architecture, plugin development guide, extending the host, generated TypeScript API reference, configuration schemas, error codes, and hooks/events (source in [`docs/`](docs/), built with Sphinx + Furo).
- [docs/guide/architecture.md](docs/guide/architecture.md) — System wiring, plugin lifecycle, execution flow, SQLite schema.
- [docs/guide/plugin-development.md](docs/guide/plugin-development.md) — End-to-end plugin tutorial (tested example in [`docs/examples/`](docs/examples/)).
- [CONTRIBUTING.md](CONTRIBUTING.md) — How to submit PRs, build plugins, and pass the CI coverage gate.
- [SECURITY.md](SECURITY.md) — Vulnerability reporting policy and security boundaries.
- [CHANGELOG.md](CHANGELOG.md) — Release history (`v1.0.0`).
- [AGENTS.md](AGENTS.md) & [CLAUDE.md](CLAUDE.md) — Concise repository map & hard invariants for AI coding agents.
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — Community guidelines.

## License

Released under the [MIT License](LICENSE). Path of Exile 2 is a registered trademark of Grinding Gear Games; PoEToolkit is an independent community project not affiliated with or endorsed by GGG.
