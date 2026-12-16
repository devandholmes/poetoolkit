# Extending the host

Most plugins need only `@poetoolkit/core` and the existing `window.poetoolkit` API. This page
covers the cases that need the Electron Main process or the OS: a new IPC channel, persistent
state, cached HTTP calls, and new native capabilities. It ends with the security and Terms of
Service rules every change must meet.

## Add a typed IPC channel

Every renderer-to-Main call is one IPC channel, declared in three files. Name channels
`<area>:<verb>`, for example `sessionTracker:getHistory`.

1. **Contract.** Add the method to {js:obj}`PoeToolkitDesktopApi` in
   `apps/desktop/src/main/ipc-contract.ts`, with a TSDoc comment that names the channel:

   ```ts
   /** Returns the persisted zone-run history. IPC: `sessionTracker:getHistory`. */
   getSessionHistory(limit?: number): Promise<ZoneRun[]>;
   ```

2. **Handler.** Register it in the channel area's module under `apps/desktop/src/main/ipc/`. A
   new area gets its own `ipc/<area>.ts` exporting `register<Area>Handlers(ctx)`, called from
   `registerIpcHandlers` in `ipc/index.ts`. The module gets `handleIpc` from
   {js:obj}`createHandleIpc`, which adds timing and error logging in dev builds, and reaches the
   registry, SQLite, services, and window only through the {js:obj}`MainContext` it is given
   (never through module-level variables). Treat every argument as untrusted input, and refuse
   work for a disabled plugin:

   ```ts
   // apps/desktop/src/main/ipc/session-tracker.ts
   export function registerSessionTrackerHandlers(ctx: MainContext): void {
     const handleIpc = createHandleIpc(ctx);

     handleIpc('sessionTracker:getHistory', async (_ev, limit?: number) => {
       if (!ctx.registry.isEnabled('session-tracker')) return [];
       const max = Number.isInteger(limit) && limit! > 0 ? Math.min(limit!, 200) : 50;
       const history = ctx.localDb.getJson<ZoneRun[]>('plugin:session-tracker:history') ?? [];
       return history.slice(0, max);
     });
   }
   ```

3. **Bridge.** Expose it on `api` in `apps/desktop/src/preload/index.ts`:

   ```ts
   getSessionHistory: (limit?: number) => ipcRenderer.invoke('sessionTracker:getHistory', limit),
   ```

The renderer then calls `window.poetoolkit.getSessionHistory()` with full typing. For
Main-to-renderer pushes, follow the `on*` pattern in the preload (subscribe with
`ipcRenderer.on`, return an unsubscribe function) and send with
{js:obj}`sendToRenderer` (`sendToRenderer(ctx, 'event:<name>', payload)`), which skips the send
when the window is gone.

## Persist state and cache HTTP calls

Use the Main process's {js:obj}`LocalSqliteStore` (`ctx.localDb`); never write separate JSON
files or add a native database addon.

```ts
// Permanent JSON state. Namespace keys with your plugin ID.
ctx.localDb.setJson('plugin:session-tracker:history', runs);
const runs = ctx.localDb.getJson<ZoneRun[]>('plugin:session-tracker:history') ?? [];

// TTL cache in front of any external API (protects rate limits, works offline).
const key = `session-tracker:lookup:${query.toLowerCase()}`;
const cached = ctx.localDb.getCachedApi<LookupResult>(key);
if (cached) return cached;
const fresh = await fetchLookup(query);
ctx.localDb.setCachedApi(key, 'session-tracker', fresh, 15 * 60_000); // 15 minutes
return fresh;
```

Logic that more than one IPC area, the hotkeys, or the startup tasks need belongs in a
`main/services/` module as a function that takes the context first, for example
`syncStashWithSqliteCache(ctx, accountName, force)`.

`getJson` does not validate what it returns. If stored data crosses a version boundary, parse it
with a Zod schema before use.

Outbound HTTP from Main uses Electron's `net.fetch` wrapped as a {js:obj}`FetchLike`, and must
send {js:obj}`POETOOLKIT_USER_AGENT`. Requests to GGG must go through a
{js:obj}`GggDynamicRateLimiter`.

## React to game events in Main

`ctx.nativeBridge.gameLog.onEvent` delivers every {js:obj}`GameLogEvent` in Main; the single
subscription lives in `apps/desktop/src/main/bridge-events.ts`, which also forwards each event to
the renderer (`onGameLogEvent`). Add Main-side reactions there. Guard plugin-specific reactions
with `ctx.registry.isEnabled(id)` and read config with `ctx.registry.getConfig<T>(id)`. The
regex plugin's "open on vendor dialogue" automation is the reference example for the guard and
the overlay hand-off. To simply open your panel on an event, declare it in
`manifest.autoOpenTriggers` instead ({js:obj}`PluginAutoOpenTrigger`): no host code needed.

## Add a native OS capability

Never import `packages/native-os/src/windows/*` from `apps/desktop`. Instead:

1. Declare the contract in `packages/native-os/src/interfaces.ts` and add it to
   {js:obj}`INativeOSBridge`.
2. Implement it for Windows in `packages/native-os/src/windows/`.
3. Implement a safe fallback in `packages/native-os/src/stubs/future-platforms.ts`.
4. Wire both in `packages/native-os/src/factory.ts` ({js:obj}`createNativeOSBridge`).
5. Unit-test it with injected fakes (see `BrowserLauncherDeps` and `UiohookModuleLike` for the
   pattern), keeping `native-os` coverage above the thresholds.

## Security and Terms of Service rules

These are hard requirements. A change that breaks one will not be merged.

**Grinding Gear Games Terms of Service**

- No memory reading, process-handle access, DLL injection, or packet inspection.
- No pixel or OCR bots and no automated gameplay (flask, skill, or loot macros).
- One user input causes at most one server action. Every text sent to the game passes
  {js:obj}`validateSingleActionChatCommand`.
- Never bypass Cloudflare or CAPTCHA. When GGG needs a session, surface
  `requiresBrowserAuth` and open the visible login window (`openTradeLoginWindow`).

**Electron and data hygiene**

- Keep `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, the packaged
  Content-Security-Policy, and the navigation and window-open guards.
- Open links only through `window.poetoolkit.openExternalUrl`, which allows `http(s)` only.
- Validate every IPC argument and every persisted value with a schema or explicit checks.
- Never log cookies, `POESESSID`, auth headers, tokens, account names, or local paths, and never
  commit them in source, tests, fixtures, or screenshots.
- Keep every plugin UI surface inside `<PluginErrorBoundary>`.
