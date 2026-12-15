# Contributing to PoEToolkit

Thank you for helping make **PoEToolkit** the best free, open-source companion toolkit for Path of Exile 2!

## Core Principles

1. **Zero Paywalls & MIT Open Source**: Every feature ships free under the MIT license.
2. **Strict GGG Terms of Service Compliance**:
   - **Never** submit memory readers (`ReadProcessMemory`), DLL injectors, pixel/OCR bots, automated flask/skill macros, or Cloudflare/CAPTCHA bypasses.
   - All chat/text dispatches must remain strictly 1-user-input-to-1-action and pass `validateSingleActionChatCommand()`.
3. **Plugin-First Modularity**: New user-facing tools should be implemented as standalone plugins registered with `PluginRegistry` (`@poetoolkit/core`) and `RENDERER_PLUGINS` (`apps/desktop`) so users can toggle them live and configure them in their own Settings tab.
4. **OS-Agnostic Native Layer**: Never import `packages/native-os/src/windows/*` from `apps/desktop`. Declare every OS capability in `packages/native-os/src/interfaces.ts`, implement on Windows, and stub cleanly in `packages/native-os/src/stubs/future-platforms.ts`.

---

## Local Development Setup

```powershell
# Requires Node.js >=22.12 and npm >=10
npm install

# Run interactive dev mode (Vite HMR + structured dev action logging)
npm run dev
```

Structured action logs (`[APP]`, `[OVERLAY]`, `[INPUT]`, `[IPC]`, `[PLUGIN]`, `[MARKET]`, `[STASH]`, `[SQLITE]`, `[UPDATER]`) are automatically enabled during `npm run dev` and written to `<userData>/logs/dev-debug.log` (automatically off in packaged builds).

---

## Adding or Updating a Plugin

See the step-by-step **[Plugin development guide](docs/guide/plugin-development.md)** and the **[architecture overview](docs/guide/architecture.md)** (published at <https://edwardyliu.github.io/poetoolkit/>). In short:

1. Define your pure domain logic & plugin with `definePlugin()` (Zod config schema + defaults + lifecycle hooks) in `packages/core/src/plugins/`, add its ID to `BuiltinPluginId`, and append it to `BUILTIN_PLUGINS`.
2. Add comprehensive unit tests (`*.test.ts`) keeping coverage **≥90% lines/statements/functions** and **≥85% branches**.
3. Create your React panel + isolated Settings tab descriptor with `defineRendererPlugin()` in `apps/desktop/src/renderer/src/plugins/` and register it in `RENDERER_PLUGINS`.
4. Document every exported symbol with TSDoc (`@param`, `@returns`, `@throws`); `npm run docs` fails on undocumented public API.
5. If updating the brand logo (`assets/icon.svg`), regenerate all multi-platform icon assets via `npm run icons`.

---

## Pre-PR Verification Checklist

Before opening a Pull Request, please verify all of the following pass locally:

- [ ] `npm run ci` passes (0 TypeScript errors, 100% tests passing, ≥90% line/stmt/func & ≥85% branch coverage, production build succeeds)
- [ ] `npm run smoke` passes on Windows (`smokeTest: "PASS"`, `rendererErrors: []`)
- [ ] `npm run dist:check` passes cleanly
- [ ] `npm run docs` passes (strict Sphinx build, zero warnings, no undocumented public API)
- [ ] Zero PII, personal account names, local machine paths, cookies, or secrets committed
- [ ] Relevant documentation updated (`README.md`, `docs/`, `AGENTS.md`, `CHANGELOG.md`)

## Code of Conduct

All contributors are expected to abide by our [Code of Conduct](CODE_OF_CONDUCT.md).
