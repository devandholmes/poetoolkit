/**
 * OS-agnostic contracts for every native capability PoEToolkit uses: the game overlay window,
 * global hotkeys and single-action input, the `Client.txt` watcher, browser launching, and
 * platform paths.
 *
 * `apps/desktop` only ever talks to these interfaces through {@link createNativeOSBridge}. To add
 * an OS capability: declare it here first, implement it in `src/windows/`, stub it in
 * `src/stubs/future-platforms.ts`, and wire it in `src/factory.ts`.
 *
 * Electron objects appear as structural `...Like` interfaces so this package can be unit-tested
 * without an Electron runtime.
 *
 * @module
 */
import type { HotkeyAction } from '@poetoolkit/core';

/** Operating system the bridge was created for (`process.platform`, narrowed). */
export type PlatformId = 'win32' | 'linux' | 'darwin' | 'other';

/**
 * Presentation mode of the overlay window.
 *
 * - `hidden` — not shown.
 * - `hud-passthrough` — attached over the focused game; mouse clicks pass through to PoE 2 and
 *   only HUD widgets are drawn.
 * - `interactive` — floating plugin cards over the game accept input (after a plugin hotkey).
 * - `companion` — a normal desktop window, used when the game is not running.
 */
export type OverlayMode = 'hidden' | 'hud-passthrough' | 'interactive' | 'companion';

/** Screen-space rectangle in device-independent pixels. */
export interface WindowBounds {
  /** Left edge. */
  x: number;
  /** Top edge. */
  y: number;
  /** Width. */
  width: number;
  /** Height. */
  height: number;
}

/** Snapshot of the overlay window's state, broadcast to the renderer on every change. */
export interface OverlayStatus {
  /** Platform the overlay runs on. */
  platform: PlatformId;
  /** Current presentation mode. */
  mode: OverlayMode;
  /** `true` while the overlay is attached to a running PoE 2 window. */
  gameAttached: boolean;
  /** `true` while the PoE 2 window has OS focus. */
  gameFocused: boolean;
  /**
   * Whether Windows UIPI lets the overlay interact with the game window. `false` when the game
   * runs elevated and PoEToolkit does not; the UI then asks the user to match privilege levels.
   */
  hasUipiAccess: boolean;
  /** Window title the overlay attaches to (`Path of Exile 2`). */
  gameWindowTitle: string;
  /** Game window bounds while attached. */
  bounds?: WindowBounds;
  /** Whether a native, window-bound overlay driver is available (Windows only in v1). */
  supportsNativeOverlay: boolean;
  /** Whether low-level global keyboard hooks are available. */
  supportsGlobalHooks: boolean;
  /** Active driver, for example `electron-overlay-window` or `windows-companion-fallback`. */
  driverName: string;
}

/**
 * Minimal Electron `BrowserWindow` surface required by overlay adapters, keeping
 * `@poetoolkit/native-os` decoupled from concrete Electron imports during tests.
 *
 * Each member mirrors the `BrowserWindow` method of the same name.
 */
export interface OverlayTargetWindowLike {
  /** Native window handle (`HWND` on Windows) used to attach to the game window. */
  getNativeWindowHandle(): Buffer;
  /** Enables or disables click-through; `forward` keeps delivering `mousemove` events. */
  setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }): void;
  /** Keeps the window above others, optionally at a specific level such as `screen-saver`. */
  setAlwaysOnTop(flag: boolean, level?: string): void;
  /** Moves and resizes the window. */
  setBounds(bounds: WindowBounds): void;
  /** Returns the current window bounds. */
  getBounds(): WindowBounds;
  /** Shows and focuses the window. */
  show(): void;
  /** Shows the window without taking focus. */
  showInactive(): void;
  /** Hides the window. */
  hide(): void;
  /** Focuses the window. */
  focus(): void;
  /** Removes focus from the window. */
  blur(): void;
  /** Raises the window to the top of the z-order. */
  moveTop?(): void;
  /** Hides or shows the taskbar button. */
  setSkipTaskbar?(skip: boolean): void;
  /**
   * Changes whether the window can take focus. Never call with `false` globally in HUD mode:
   * hover-interactive widgets depend on the window staying focusable.
   */
  setFocusable?(focusable: boolean): void;
  /** Sets the window title (kept empty while attached to avoid a DWM title strip). */
  setTitle?(title: string): void;
  /** Whether the window currently has focus. */
  isFocused(): boolean;
  /** Whether the window has been destroyed. */
  isDestroyed(): boolean;
  /** The window's web contents, focused after showing interactive cards. */
  webContents?: { focus(): void };
  /** Subscribes to window focus changes. */
  on?(event: 'blur' | 'focus', listener: () => void): void;
}

/** Minimal Electron `globalShortcut` surface used by input adapters. */
export interface GlobalShortcutLike {
  /**
   * Registers an accelerator.
   *
   * @returns `false` when the accelerator is taken by another application.
   */
  register(accelerator: string, callback: () => void): boolean;
  /** Unregisters every accelerator this app registered. */
  unregisterAll(): void;
}

/** Minimal Electron `clipboard` surface used for item capture and text dispatch. */
export interface ClipboardLike {
  /** Reads plain text from the clipboard (synchronous in tests, Promise-returning in Electron 45+). */
  readText(): string | Promise<string>;
  /** Writes plain text to the clipboard (synchronous in tests, Promise-returning in Electron 45+). */
  writeText(text: string): void | Promise<void>;
}

/**
 * Logical action dispatched when a registered accelerator fires.
 *
 * Alias of `HotkeyAction` from `@poetoolkit/core` (the keys of `HotkeyConfigSchema`), kept under
 * this name for backward compatibility.
 */
export type LogicalHotkeyAction = HotkeyAction;

/** One accelerator to register with {@link IInputHookAdapter.setBindings}. */
export interface HotkeyRegistration {
  /** Action reported to the trigger callback. */
  action: LogicalHotkeyAction;
  /** Electron accelerator, for example `Ctrl+D`. */
  accelerator: string;
  /** If `true`, fires only while PoE 2 is focused (or while in Companion mode). */
  requireGameFocus?: boolean;
}

/** Callback adapters use to emit structured dev-log events (`[OVERLAY]` / `[INPUT]` scopes). */
export type NativeDebugCallback = (event: string, meta?: Record<string, unknown>) => void;

/**
 * Owns the transparent overlay window and its relationship to the PoE 2 game window.
 *
 * Windows implementation: `WindowsOverlayWindowAdapter` (`electron-overlay-window` plus an 80 ms
 * cursor watchdog). Other platforms: `CompanionOnlyOverlayAdapter`.
 */
export interface IOverlayWindowAdapter {
  /** Active driver name, mirrored into {@link OverlayStatus.driverName}. */
  readonly driverName: string;
  /** Whether a native, window-bound overlay is available. */
  readonly supportsNativeOverlay: boolean;
  /**
   * Attaches the overlay to the game window (or falls back to Companion mode when the native
   * driver is unavailable).
   *
   * @param window - The Electron window to manage.
   * @param targetWindowTitle - Title of the game window to follow (default `Path of Exile 2`).
   * @param options - Cursor provider for hover tracking and a debug-event sink.
   */
  attach(
    window: OverlayTargetWindowLike,
    targetWindowTitle?: string,
    options?: {
      getCursorScreenPoint?: () => { x: number; y: number };
      onDebugEvent?: NativeDebugCallback;
    },
  ): Promise<void>;
  /**
   * Switches presentation mode, adjusting click-through, focus, and visibility.
   *
   * @param mode - Target mode.
   */
  setMode(mode: OverlayMode): void;
  /**
   * Toggles click-through for hover-interactive HUD widgets (for example the Town Vendor bar).
   *
   * Only honored in `hud-passthrough` mode. When `interactiveRect` is given, a watchdog restores
   * click-through as soon as the OS cursor leaves that rectangle, so the game can never lose
   * mouse input.
   *
   * @param ignore - `true` to pass clicks through to the game, `false` to capture them.
   * @param forward - Keep forwarding `mousemove` events while ignoring clicks.
   * @param interactiveRect - Bounds of the widget that requested capture, in window pixels.
   */
  setMousePassthrough(ignore: boolean, forward?: boolean, interactiveRect?: WindowBounds): void;
  /** Returns OS focus to the game window. */
  focusGameTarget(): void;
  /** Returns the current overlay status. */
  getStatus(): OverlayStatus;
  /**
   * Subscribes to status changes.
   *
   * @returns A function that unsubscribes the listener.
   */
  onStatusChange(listener: (status: OverlayStatus) => void): () => void;
  /** Detaches from the game window and releases timers and listeners. */
  dispose(): void;
}

/**
 * Global hotkeys plus the only two input actions PoEToolkit ever synthesizes: one copy shortcut
 * to read the hovered item, and one paste/chat dispatch. Both are single-action by design (GGG
 * Terms of Service: one server action per user input).
 */
export interface IInputHookAdapter {
  /** Active driver (`uiohook-napi` or `electron-global-shortcut`). */
  readonly driverName: string;
  /** Whether low-level keyboard hooks are active. */
  readonly supportsNativeHooks: boolean;
  /**
   * Starts the input driver.
   *
   * @param options - Electron `globalShortcut`, focus predicates used by
   *   {@link HotkeyRegistration.requireGameFocus}, and a debug-event sink.
   */
  start(options: {
    globalShortcut: GlobalShortcutLike;
    isGameFocused: () => boolean;
    isCompanionMode: () => boolean;
    onDebugEvent?: NativeDebugCallback;
  }): Promise<void>;
  /**
   * Replaces every registered accelerator. Called whenever hotkeys or plugin enablement change.
   *
   * @param bindings - Accelerators to register (see `resolveHotkeyBindings` in core).
   * @param onTrigger - Called with the logical action when an accelerator fires.
   */
  setBindings(bindings: HotkeyRegistration[], onTrigger: (action: LogicalHotkeyAction) => void): void;
  /**
   * Triggers a single OS-level copy shortcut (`Ctrl+Alt+C` with fallback to `Ctrl+C`)
   * to read the currently hovered PoE 2 item into the clipboard.
   *
   * @param clipboard - Clipboard to read; its previous content is restored afterwards.
   * @param preferAdvanced - Try the advanced `Ctrl+Alt+C` copy (with affix tiers) first.
   * @returns The copied item text, or `null` when nothing was copied.
   */
  captureHoveredItemText(clipboard: ClipboardLike, preferAdvanced?: boolean): Promise<string | null>;
  /**
   * Executes a single ToS-compliant chat command (e.g. `/hideout`) or pastes text into
   * the currently focused search input while preserving the user's prior clipboard.
   *
   * @param clipboard - Clipboard used to stage the text; restored afterwards.
   * @param text - Command or search text; validated by `validateSingleActionChatCommand`.
   * @param mode - `chat-command` opens chat and sends; `search-paste` pastes into the focused field.
   * @param options - `forceDispatch` skips the game-focus check (used from the Companion window).
   * @returns `ok: false` with an `error` when validation or dispatch fails.
   */
  sendSingleActionText(
    clipboard: ClipboardLike,
    text: string,
    mode: 'chat-command' | 'search-paste',
    options?: { forceDispatch?: boolean },
  ): Promise<{ ok: boolean; error?: string }>;
  /**
   * Returns `true` while the adapter is temporarily manipulating the system clipboard for a
   * synthetic item capture or search paste, so passive clipboard observers ignore transient changes.
   */
  isSyntheticClipboardActive?(): boolean;
  /** Unregisters every hotkey and stops the driver. */
  dispose(): void;
}

/**
 * Event parsed from PoE 2's `Client.txt`, delivered to the renderer on `event:gameLog`.
 *
 * - `zone-entered` — the player entered `zoneName` (towns, hideouts, maps).
 * - `vendor-interaction` — dialogue with an NPC vendor (`npcName`) started.
 * - `whisper` — a whisper was sent (`to`) or received (`from`).
 * - `level-up` — the player's character reached a new level (`characterName`, `className`, `level`).
 * - `log-attached` — the watcher started tailing `path`.
 * - `log-error` — the log could not be read.
 */
export type GameLogEvent =
  | { type: 'zone-entered'; zoneName: string; timestamp: string }
  | { type: 'vendor-interaction'; npcName: string; timestamp: string }
  | { type: 'whisper'; direction: 'from' | 'to'; player: string; message: string; timestamp: string }
  | {
      type: 'level-up';
      characterName: string;
      className: string;
      level: number;
      timestamp: string;
      /**
       * Set by the host: `false` when the line is a party member's level-up (Client.txt logs those
       * too), `true` for the player's own character, absent when not determined.
       */
      isOwnCharacter?: boolean;
    }
  | { type: 'log-attached'; path: string }
  | { type: 'log-error'; message: string };

/** Tails `Client.txt` incrementally and emits {@link GameLogEvent}s. */
export interface IGameLogWatcher {
  /**
   * Starts tailing a log file from its current end (handles rotation and truncation).
   *
   * @param filePath - Absolute path to `Client.txt`.
   */
  start(filePath: string): Promise<void>;
  /** Stops tailing. */
  stop(): void;
  /** Returns the file being tailed, or `null` when stopped. */
  getWatchedPath(): string | null;
  /**
   * Subscribes to parsed events.
   *
   * @returns A function that unsubscribes the listener.
   */
  onEvent(listener: (event: GameLogEvent) => void): () => void;
}

/** A web browser detected on the machine. */
export interface InstalledBrowser {
  /** Stable ID stored in `AppSettings.preferredBrowserId`. */
  id: string;
  /** Display name. */
  name: string;
  /** Absolute path to the browser executable. */
  executablePath: string;
  /** `true` for the OS default browser. */
  isSystemDefault?: boolean;
}

/** Outcome of {@link IBrowserLauncherAdapter.openUrl}. */
export interface BrowserOpenResult {
  /** Whether a browser was launched. */
  ok: boolean;
  /** Name or ID of the browser that opened the URL. */
  browserUsed: string;
  /** Failure reason when `ok` is `false`. */
  error?: string;
}

/** Opens external links in the user's chosen browser. */
export interface IBrowserLauncherAdapter {
  /** Lists browsers installed on this machine. */
  detectInstalledBrowsers(): InstalledBrowser[];
  /**
   * Opens an `http(s)` URL; any other scheme is rejected.
   *
   * @param url - URL to open.
   * @param options - Preferred browser ID or custom executable, and the Electron
   *   `shell.openExternal` fallback.
   */
  openUrl(
    url: string,
    options: {
      browserId?: string;
      customExecutablePath?: string;
      fallbackOpenExternal: (url: string) => Promise<void>;
    },
  ): Promise<BrowserOpenResult>;
}

/** Locations of PoE 2 files on this platform. */
export interface IPlatformPaths {
  /** Platform these paths belong to. */
  readonly platform: PlatformId;
  /** Returns the first candidate `Client.txt` that exists, or `null`. */
  findDefaultClientLogPath(): string | null;
  /** Lists likely `Client.txt` locations (Steam, standalone client, common drives). */
  getCandidateClientLogPaths(): string[];
  /** Directory PoE 2 loads item filters from. */
  getLootFilterDirectory(): string;
  /** Path of PoE 2's `poe2_production_Config.ini` (used for league/account detection). */
  getGameConfigPath(): string;
  /** Directory watched live by PoE 2's native in-game Build Planner for `.build` JSON files. */
  getBuildPlannerDirectory(): string;
}

/** Bundle of platform adapters returned by {@link createNativeOSBridge}. */
export interface INativeOSBridge {
  /** Platform the bridge was created for. */
  readonly platform: PlatformId;
  /** Platform file locations. */
  readonly paths: IPlatformPaths;
  /** Overlay window adapter. */
  readonly overlay: IOverlayWindowAdapter;
  /** Hotkey and single-action input adapter. */
  readonly input: IInputHookAdapter;
  /** `Client.txt` watcher. */
  readonly gameLog: IGameLogWatcher;
  /** External browser launcher. */
  readonly browser: IBrowserLauncherAdapter;
  /** Disposes every adapter (stops the log watcher, input hooks, and overlay). */
  dispose(): void;
}
