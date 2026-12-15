export type PlatformId = 'win32' | 'linux' | 'darwin' | 'other';

export type OverlayMode = 'hidden' | 'hud-passthrough' | 'interactive' | 'companion';

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OverlayStatus {
  platform: PlatformId;
  mode: OverlayMode;
  gameAttached: boolean;
  gameFocused: boolean;
  hasUipiAccess: boolean;
  gameWindowTitle: string;
  bounds?: WindowBounds;
  supportsNativeOverlay: boolean;
  supportsGlobalHooks: boolean;
  driverName: string;
}

/**
 * Minimal Electron BrowserWindow surface required by overlay adapters,
 * keeping packages/native-os decoupled from concrete Electron runtime imports during tests.
 */
export interface OverlayTargetWindowLike {
  getNativeWindowHandle(): Buffer;
  setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }): void;
  setAlwaysOnTop(flag: boolean, level?: string): void;
  setBounds(bounds: WindowBounds): void;
  getBounds(): WindowBounds;
  show(): void;
  showInactive(): void;
  hide(): void;
  focus(): void;
  blur(): void;
  moveTop?(): void;
  setSkipTaskbar?(skip: boolean): void;
  setFocusable?(focusable: boolean): void;
  setTitle?(title: string): void;
  isFocused(): boolean;
  isDestroyed(): boolean;
  webContents?: { focus(): void };
  on?(event: 'blur' | 'focus', listener: () => void): void;
}

export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean;
  unregisterAll(): void;
}

export interface ClipboardLike {
  readText(): string;
  writeText(text: string): void;
}

export type LogicalHotkeyAction =
  | 'priceCheck'
  | 'regexBuilder'
  | 'itemLookup'
  | 'toggleOverlayMode'
  | 'openSettings';

export interface HotkeyRegistration {
  action: LogicalHotkeyAction;
  accelerator: string;
  /** If true, fires only while PoE 2 is focused (unless in Companion Mode) */
  requireGameFocus?: boolean;
}

export type NativeDebugCallback = (event: string, meta?: Record<string, unknown>) => void;

export interface IOverlayWindowAdapter {
  readonly driverName: string;
  readonly supportsNativeOverlay: boolean;
  attach(
    window: OverlayTargetWindowLike,
    targetWindowTitle?: string,
    options?: {
      getCursorScreenPoint?: () => { x: number; y: number };
      onDebugEvent?: NativeDebugCallback;
    },
  ): Promise<void>;
  setMode(mode: OverlayMode): void;
  /** Toggle click-through mouse forwarding for hover-interactive HUD docks (e.g. Town Vendor Bar) */
  setMousePassthrough(ignore: boolean, forward?: boolean, interactiveRect?: WindowBounds): void;
  focusGameTarget(): void;
  getStatus(): OverlayStatus;
  onStatusChange(listener: (status: OverlayStatus) => void): () => void;
  dispose(): void;
}

export interface IInputHookAdapter {
  readonly driverName: string;
  readonly supportsNativeHooks: boolean;
  start(options: {
    globalShortcut: GlobalShortcutLike;
    isGameFocused: () => boolean;
    isCompanionMode: () => boolean;
    onDebugEvent?: NativeDebugCallback;
  }): Promise<void>;
  setBindings(bindings: HotkeyRegistration[], onTrigger: (action: LogicalHotkeyAction) => void): void;
  /**
   * Triggers a single OS-level copy shortcut (`Ctrl+Alt+C` with fallback to `Ctrl+C`)
   * to read the currently hovered PoE 2 item into the clipboard.
   */
  captureHoveredItemText(clipboard: ClipboardLike, preferAdvanced?: boolean): Promise<string | null>;
  /**
   * Executes a single ToS-compliant chat command (e.g. `/hideout`) or pastes text into
   * the currently focused search input while preserving the user's prior clipboard.
   */
  sendSingleActionText(
    clipboard: ClipboardLike,
    text: string,
    mode: 'chat-command' | 'search-paste',
    options?: { forceDispatch?: boolean },
  ): Promise<{ ok: boolean; error?: string }>;
  dispose(): void;
}

export type GameLogEvent =
  | { type: 'zone-entered'; zoneName: string; timestamp: string }
  | { type: 'vendor-interaction'; npcName: string; timestamp: string }
  | { type: 'whisper'; direction: 'from' | 'to'; player: string; message: string; timestamp: string }
  | { type: 'log-attached'; path: string }
  | { type: 'log-error'; message: string };

export interface IGameLogWatcher {
  start(filePath: string): Promise<void>;
  stop(): void;
  getWatchedPath(): string | null;
  onEvent(listener: (event: GameLogEvent) => void): () => void;
}

export interface InstalledBrowser {
  id: string;
  name: string;
  executablePath: string;
  isSystemDefault?: boolean;
}

export interface BrowserOpenResult {
  ok: boolean;
  browserUsed: string;
  error?: string;
}

export interface IBrowserLauncherAdapter {
  detectInstalledBrowsers(): InstalledBrowser[];
  openUrl(
    url: string,
    options: {
      browserId?: string;
      customExecutablePath?: string;
      fallbackOpenExternal: (url: string) => Promise<void>;
    },
  ): Promise<BrowserOpenResult>;
}

export interface IPlatformPaths {
  readonly platform: PlatformId;
  findDefaultClientLogPath(): string | null;
  getCandidateClientLogPaths(): string[];
  getLootFilterDirectory(): string;
  getGameConfigPath(): string;
}

export interface INativeOSBridge {
  readonly platform: PlatformId;
  readonly paths: IPlatformPaths;
  readonly overlay: IOverlayWindowAdapter;
  readonly input: IInputHookAdapter;
  readonly gameLog: IGameLogWatcher;
  readonly browser: IBrowserLauncherAdapter;
  dispose(): void;
}
