# CLAUDE.md

This file provides repository-specific instructions for Claude Code and other AI coding assistants working in **PoEToolkit (v1.0.0)**. It mirrors the authoritative engineering rules in [`AGENTS.md`](AGENTS.md). The developer documentation site (<https://edwardyliu.github.io/poetoolkit/>, source in [`docs/`](docs/)) holds the [architecture overview](docs/guide/architecture.md), the [plugin development guide](docs/guide/plugin-development.md), and the generated TypeScript API reference.

## Project Summary

**PoEToolkit** is a free, MIT-licensed, GGG ToS-compliant in-game overlay and companion desktop app for **Path of Exile 2**, built as a TypeScript monorepo:

- `packages/core` (`@poetoolkit/core`) — Pure TypeScript domain logic + plugin system (`definePlugin`, `PluginRegistry`, coded `PluginRegistryError`s, manifest-derived hotkeys) + Zod config schemas. **Zero `electron` or `node:*` imports allowed.**
- `packages/native-os` (`@poetoolkit/native-os`) — OS-agnostic adapter contracts (`src/interfaces.ts`), `node:sqlite` WAL store (`src/storage/sqlite-store.ts`), `Client.txt` watcher, Windows adapters (`src/windows/`), and Linux/macOS stubs (`src/stubs/`).
- `apps/desktop` (`@poetoolkit/desktop`) — Electron `^39.8.10` Main/Preload + React 19 + Tailwind CSS v4 + Zustand Renderer hosting modular plugins (`src/renderer/src/plugins/`) and a Tabbed Settings UI (`SettingsPanel.tsx`).

## Essential Commands

```bash
npm run ci          # Workspace builds + strict typecheck + Vitest (>=90% coverage) + electron-vite build
npm run test:coverage
npm run typecheck
npm run smoke       # Headless Windows Electron runtime check (SQLite + 0 renderer errors)
npm run icons       # Compile assets/icon.svg -> .ico, .icns, .png, and renderer SVG
npm run pob:bundle  # Build the bundled PoB runtime from resources/pob-fallback.lock.json (generated, not committed)
npm run dist:check  # Dry-run release plan check
npm run dist:win    # Build Windows NSIS Setup + Portable .exe + release/SHA256SUMS.txt
npm run dev         # Interactive Electron + Vite HMR (dev action logs auto-enabled)
npm run docs        # TypeDoc API extraction + strict Sphinx build (pip install -r docs/requirements.txt first)
```

## Non-Negotiable Constraints

1. **GGG ToS**: Never add memory reading, DLL injection, OCR/pixel bots, multi-action macros, or Cloudflare/CAPTCHA bypasses. Keep `validateSingleActionChatCommand()` on all text dispatches.
2. **Plugin Architecture**: All features live as standalone toggleable plugins (`PluginRegistry` in `@poetoolkit/core` + `RENDERER_PLUGINS` in `apps/desktop/src/renderer/src/plugins/`). Wrap every plugin UI surface in `<PluginErrorBoundary>`.
3. **OS Boundary**: Never import `packages/native-os/src/windows/*` directly from `apps/desktop`; always go through `createNativeOSBridge()`.
4. **DWM & Overlay Safety**: Keep Electron `>=38`, `thickFrame: false`, `roundedCorners: false`, `backgroundMaterial: 'none'`, `win.removeMenu()`, `win.setTitle('')` while attached, and NEVER introduce global `setFocusable(false)` in HUD mode (preserve the 80ms OS cursor passthrough watchdog).
5. **SQLite**: Use built-in `node:sqlite` (`DatabaseSync`) only — never add `better-sqlite3`.
6. **Security & Privacy**: Maintain `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, packaged CSP, HTTPS + GitHub host + SHA-256 updater validation, secret log redaction, and zero committed PII/local paths.
7. **Branding & Coverage Gate**: Use **`PoEToolkit`** for all user-facing display text and installers (lowercase `poetoolkit` only for code/packages/paths). Maintain `>=90%` lines/statements/functions and `>=85%` branches across `packages/core` and `packages/native-os`.
8. **Documentation Gate**: Every exported symbol, method, and plugin-contract property needs a TSDoc comment; `npm run docs` (strict, `-W`) must pass. Derive plugin wiring from manifests (`resolveHotkeyBindings`, `BuiltinPluginId`) instead of hard-coding plugin IDs in the host.
