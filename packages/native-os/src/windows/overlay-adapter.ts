/**
 * Windows overlay attachment via `electron-overlay-window`, the three overlay modes, and the
 * 80 ms OS-cursor watchdog that keeps hover-interactive HUD widgets from stealing game input.
 *
 * @module
 */
import type {
  IOverlayWindowAdapter,
  NativeDebugCallback,
  OverlayMode,
  OverlayStatus,
  OverlayTargetWindowLike,
  WindowBounds,
} from '../interfaces.js';

/** Event emitter of `electron-overlay-window` (`OverlayController.events`). */
export interface ElectronOverlayEventsLike {
  /** Subscribes to attachment, detachment, focus, blur, and move/resize of the game window. */
  on(
    event: 'attach',
    listener: (ev: {
      hasAccess?: boolean;
      isFullscreen?: boolean;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
    }) => void,
  ): void;
  on(event: 'detach', listener: () => void): void;
  on(event: 'focus', listener: () => void): void;
  on(event: 'blur', listener: () => void): void;
  on(event: 'moveresize', listener: (ev: WindowBounds) => void): void;
  /** Removes every listener (called on dispose). */
  removeAllListeners?(): void;
}

/** Structural type of `electron-overlay-window`'s `OverlayController`, so tests can inject a fake. */
export interface ElectronOverlayControllerLike {
  /** Game window events. */
  readonly events: ElectronOverlayEventsLike;
  /** Whether the game window currently has focus. */
  readonly targetHasFocus: boolean;
  /** Current game window bounds. */
  readonly targetBounds: WindowBounds;
  /** Binds the overlay window to the first window whose title matches `targetTitle`. */
  attachByTitle(electronWindow: unknown, targetTitle: string): void;
  /** Gives the overlay window input focus (interactive mode). */
  activateOverlay(): void;
  /** Returns focus to the game window. */
  focusTarget(): void;
}

/**
 * Safe default BrowserWindow options compatible with `electron-overlay-window` v5.
 */
export function getOverlayWindowOptions(): Record<string, unknown> {
  return {
    fullscreenable: false,
    skipTaskbar: false,
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    minimizable: false,
    maximizable: false,
    autoHideMenuBar: true,
    show: false,
    transparent: true,
    backgroundMaterial: 'none',
    resizable: true,
    hasShadow: false,
    alwaysOnTop: false,
  };
}

/**
 * Windows v1.0 overlay adapter powered by `electron-overlay-window` v5.
 *
 * Key design invariant: When attached to Path of Exile 2, `electron-overlay-window`
 * exclusively manages HWND bounds (DPI-scaled via `screenToDipRect`), always-on-top z-order,
 * and automatic hiding when alt-tabbing away. This adapter NEVER overrides physical bounds
 * or hides the window when `activateOverlay()` intentionally transfers focus from PoE 2.
 */
export class WindowsOverlayWindowAdapter implements IOverlayWindowAdapter {
  driverName = 'windows-companion-fallback';
  supportsNativeOverlay = false;

  private win: OverlayTargetWindowLike | null = null;
  private controller: ElectronOverlayControllerLike | null = null;
  private listeners = new Set<(status: OverlayStatus) => void>();
  private getCursorScreenPoint: (() => { x: number; y: number }) | null = null;
  private passthroughWatchdog: ReturnType<typeof setInterval> | null = null;
  private onDebugEvent: NativeDebugCallback | null = null;

  private status: OverlayStatus = {
    platform: 'win32',
    mode: 'companion',
    gameAttached: false,
    gameFocused: false,
    hasUipiAccess: true,
    gameWindowTitle: 'Path of Exile 2',
    supportsNativeOverlay: false,
    supportsGlobalHooks: false,
    driverName: 'windows-companion-fallback',
  };

  constructor(private readonly injectedController?: ElectronOverlayControllerLike) {}

  async attach(
    window: OverlayTargetWindowLike,
    targetWindowTitle = 'Path of Exile 2',
    options?: {
      getCursorScreenPoint?: () => { x: number; y: number };
      onDebugEvent?: NativeDebugCallback;
    },
  ): Promise<void> {
    this.win = window;
    this.status.gameWindowTitle = targetWindowTitle;
    this.getCursorScreenPoint = options?.getCursorScreenPoint ?? null;
    this.onDebugEvent = options?.onDebugEvent ?? null;

    // When the overlay window itself loses focus while attached to PoE 2,
    // immediately restore click-through HUD passthrough so clicks are never swallowed.
    window.on?.('blur', () => {
      this.clearPassthroughWatchdog();
      if (this.status.gameAttached) {
        const prevMode = this.status.mode;
        if (this.status.mode === 'interactive') {
          this.status.mode = this.controller?.targetHasFocus ? 'hud-passthrough' : 'hidden';
        }
        if (this.win && !this.win.isDestroyed()) {
          this.win.setIgnoreMouseEvents(true, { forward: true });
        }
        this.onDebugEvent?.('window:blur', {
          prevMode,
          nextMode: this.status.mode,
          targetHasFocus: Boolean(this.controller?.targetHasFocus),
        });
        this.emit();
      }
    });

    try {
      let controller: ElectronOverlayControllerLike | undefined = this.injectedController;
      if (!controller) {
        const mod = (await import('electron-overlay-window')) as unknown as {
          OverlayController?: ElectronOverlayControllerLike;
          default?: { OverlayController?: ElectronOverlayControllerLike };
        };
        controller = mod.OverlayController ?? mod.default?.OverlayController;
      }
      if (!controller?.events) {
        this.setMode('companion');
        return;
      }

      this.controller = controller;
      this.supportsNativeOverlay = true;
      this.driverName = 'electron-overlay-window';
      this.status = {
        ...this.status,
        supportsNativeOverlay: true,
        driverName: this.driverName,
      };

      controller.events.on('attach', (ev) => {
        this.status.gameAttached = true;
        this.status.gameFocused = true;
        this.status.hasUipiAccess = ev?.hasAccess !== false;
        if (
          typeof ev?.x === 'number' &&
          typeof ev?.y === 'number' &&
          typeof ev?.width === 'number' &&
          typeof ev?.height === 'number'
        ) {
          this.status.bounds = { x: ev.x, y: ev.y, width: ev.width, height: ev.height };
        }
        // OverlayController already called showInactive() + setAlwaysOnTop() + screenToDipRect()
        this.clearPassthroughWatchdog();
        this.status.mode = 'hud-passthrough';
        if (this.win && !this.win.isDestroyed()) {
          this.win.setTitle?.('');
          this.win.setSkipTaskbar?.(true);
          this.win.setIgnoreMouseEvents(true, { forward: true });
        }
        this.onDebugEvent?.('game:attach', {
          hasUipiAccess: this.status.hasUipiAccess,
          bounds: this.status.bounds,
        });
        this.emit();
      });

      controller.events.on('detach', () => {
        this.clearPassthroughWatchdog();
        this.status.gameAttached = false;
        this.status.gameFocused = false;
        this.status.mode = 'hidden';
        if (this.win && !this.win.isDestroyed()) {
          this.win.setSkipTaskbar?.(false);
          this.win.setTitle?.('PoEToolkit — Path of Exile 2 Overlay');
        }
        this.onDebugEvent?.('game:detach');
        this.emit();
      });

      controller.events.on('focus', () => {
        this.clearPassthroughWatchdog();
        this.status.gameFocused = true;
        // Game regained focus (either via alt-tab or focusTarget() after dismissing a popover)
        this.status.mode = 'hud-passthrough';
        if (this.win && !this.win.isDestroyed()) {
          this.win.setIgnoreMouseEvents(true, { forward: true });
        }
        this.onDebugEvent?.('game:focus');
        this.emit();
      });

      controller.events.on('blur', () => {
        this.status.gameFocused = false;
        // CRITICAL: Do NOT hide the overlay when blur was caused by activateOverlay() focusing us!
        // electron-overlay-window's internal blur handler already hides the window when neither
        // PoE 2 nor the overlay has focus.
        const overlayHasFocus = Boolean(this.win && !this.win.isDestroyed() && this.win.isFocused());
        if (this.status.mode !== 'interactive' && !overlayHasFocus) {
          this.status.mode = 'hidden';
        }
        this.onDebugEvent?.('game:blur', {
          mode: this.status.mode,
          overlayHasFocus,
        });
        this.emit();
      });

      controller.events.on('moveresize', (bounds) => {
        // NOTE: Do NOT call win.setBounds(bounds) here — bounds are physical pixels and
        // electron-overlay-window already converts via screenToDipRect and updates bounds!
        this.status.bounds = bounds;
        this.emit();
      });

      controller.attachByTitle(window, targetWindowTitle);
      this.emit();
    } catch {
      this.supportsNativeOverlay = false;
      this.driverName = 'windows-companion-fallback';
      this.status.supportsNativeOverlay = false;
      this.status.driverName = this.driverName;
      this.setMode('companion');
    }
  }

  setMode(mode: OverlayMode): void {
    this.clearPassthroughWatchdog();
    const prevMode = this.status.mode;
    this.status.mode = mode;
    this.onDebugEvent?.('setMode', {
      prevMode,
      mode,
      gameAttached: this.status.gameAttached,
    });
    if (!this.win || this.win.isDestroyed()) {
      this.emit();
      return;
    }

    if (this.status.gameAttached && this.controller) {
      switch (mode) {
        case 'interactive':
          this.controller.activateOverlay();
          this.win.moveTop?.();
          this.win.focus();
          this.win.webContents?.focus();
          break;
        case 'hud-passthrough':
          this.win.setIgnoreMouseEvents(true, { forward: true });
          if (this.win.isFocused()) {
            this.controller.focusTarget();
          }
          break;
        case 'hidden':
          this.win.setIgnoreMouseEvents(true);
          this.win.hide();
          break;
        case 'companion':
          // Explicit user request to interact even if detached
          this.controller.activateOverlay();
          break;
      }
      this.emit();
      return;
    }

    // Companion Mode (Path of Exile 2 is not currently attached)
    switch (mode) {
      case 'hidden':
        this.win.hide();
        break;
      case 'hud-passthrough':
        this.win.setAlwaysOnTop(true, 'screen-saver');
        this.win.setIgnoreMouseEvents(true, { forward: true });
        this.win.showInactive();
        break;
      case 'interactive':
      case 'companion':
        this.win.setAlwaysOnTop(false);
        this.win.setTitle?.('PoEToolkit — Path of Exile 2 Overlay');
        this.win.setIgnoreMouseEvents(false);
        this.win.show();
        this.win.focus();
        break;
    }

    this.emit();
  }

  setMousePassthrough(ignore: boolean, forward = true, interactiveRect?: WindowBounds): void {
    if (!this.win || this.win.isDestroyed()) return;
    // CRITICAL INVARIANT: Never allow a delayed hover/unmount passthrough call to
    // make an interactive or companion overlay window click-through!
    if (this.status.mode !== 'hud-passthrough') {
      this.onDebugEvent?.('setMousePassthrough:ignored', {
        ignore,
        mode: this.status.mode,
      });
      return;
    }

    this.clearPassthroughWatchdog();
    this.onDebugEvent?.('setMousePassthrough', { ignore, forward, rect: interactiveRect });

    if (ignore) {
      this.win.setIgnoreMouseEvents(true, { forward });
      return;
    }

    this.win.setIgnoreMouseEvents(false);

    // Self-healing OS cursor watchdog: if the user moves off a hovered HUD dock (e.g. fast flick
    // or click where DOM mouseleave is missed), automatically re-enable click-through within 80ms
    // so the transparent overlay can NEVER trap clicks over Path of Exile 2!
    const startedAtMs = Date.now();
    this.passthroughWatchdog = setInterval(() => {
      if (!this.win || this.win.isDestroyed() || this.status.mode !== 'hud-passthrough') {
        this.clearPassthroughWatchdog();
        return;
      }

      if (this.getCursorScreenPoint && interactiveRect) {
        const cursor = this.getCursorScreenPoint();
        const winBounds = this.win.getBounds();
        const localX = cursor.x - winBounds.x;
        const localY = cursor.y - winBounds.y;
        const pad = 16;
        const inside =
          localX >= interactiveRect.x - pad &&
          localX <= interactiveRect.x + interactiveRect.width + pad &&
          localY >= interactiveRect.y - pad &&
          localY <= interactiveRect.y + interactiveRect.height + pad;
        if (!inside) {
          this.win.setIgnoreMouseEvents(true, { forward: true });
          this.clearPassthroughWatchdog();
          this.onDebugEvent?.('watchdog:restored-passthrough', {
            reason: 'cursor-outside-rect',
            localX,
            localY,
          });
        }
        return;
      }

      // Fallback failsafe if caller did not provide interactiveRect
      if (Date.now() - startedAtMs > 4000) {
        this.win.setIgnoreMouseEvents(true, { forward: true });
        this.clearPassthroughWatchdog();
        this.onDebugEvent?.('watchdog:restored-passthrough', { reason: 'timeout-4s' });
      }
    }, 80);
  }

  focusGameTarget(): void {
    this.clearPassthroughWatchdog();
    this.onDebugEvent?.('focusGameTarget', {
      gameAttached: this.status.gameAttached,
      prevMode: this.status.mode,
    });
    if (this.status.gameAttached && this.controller) {
      this.status.mode = 'hud-passthrough';
      this.controller.focusTarget();
      if (this.win && !this.win.isDestroyed()) {
        this.win.setIgnoreMouseEvents(true, { forward: true });
      }
      this.emit();
    } else if (this.status.mode === 'interactive') {
      this.setMode('companion');
    }
  }

  getStatus(): OverlayStatus {
    return {
      ...this.status,
      gameFocused: this.controller ? this.controller.targetHasFocus : this.status.gameFocused,
    };
  }

  onStatusChange(listener: (status: OverlayStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.clearPassthroughWatchdog();
    try {
      this.controller?.events.removeAllListeners?.();
    } catch {
      // Ignore cleanup errors on exit
    }
    this.controller = null;
    this.listeners.clear();
  }

  private clearPassthroughWatchdog(): void {
    if (this.passthroughWatchdog) {
      clearInterval(this.passthroughWatchdog);
      this.passthroughWatchdog = null;
    }
  }

  private emit(): void {
    const snap = this.getStatus();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}
