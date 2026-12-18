/**
 * Windows hotkeys (`uiohook-napi`, falling back to Electron `globalShortcut`) and the two
 * single-action inputs: hovered-item copy and ToS-validated text dispatch with frame-spaced key
 * toggles and guaranteed clipboard restoration.
 *
 * @module
 */
import { isPoEItemClipboard, validateSingleActionChatCommand } from '@poetoolkit/core';
import type {
  ClipboardLike,
  GlobalShortcutLike,
  HotkeyRegistration,
  IInputHookAdapter,
  LogicalHotkeyAction,
  NativeDebugCallback,
} from '../interfaces.js';

/** Keyboard event delivered by `uiohook-napi`. */
export interface UiohookKeyEvent {
  keycode: number;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** Structural type of the optional `uiohook-napi` module, so tests can inject a fake. */
export interface UiohookModuleLike {
  uIOhook: {
    start(): void;
    stop(): void;
    on(event: 'keydown' | 'keyup', listener: (e: UiohookKeyEvent) => void): void;
    off(event: 'keydown' | 'keyup', listener: (e: UiohookKeyEvent) => void): void;
    keyTap?(keycode: number, modifiers?: number[]): void;
    keyToggle?(keycode: number, toggle: 'down' | 'up'): void;
  };
  UiohookKey: Record<string, number>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Parses an Electron accelerator (`Ctrl+Shift+D`) into a `uiohook` keycode and modifier flags.
 *
 * @param accelerator - Accelerator string.
 * @param keyMap - `UiohookKey` name-to-keycode table.
 * @returns The keycode and modifiers, or `null` when the key is unknown.
 */
export function parseAccelerator(
  accelerator: string,
  keyMap: Record<string, number>,
): {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  keycode?: number;
} {
  const parts = accelerator
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);

  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let keyToken = '';

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === 'ctrl' || lower === 'control' || lower === 'commandorcontrol') ctrl = true;
    else if (lower === 'alt' || lower === 'option') alt = true;
    else if (lower === 'shift') shift = true;
    else if (lower === 'super' || lower === 'meta' || lower === 'cmd') meta = true;
    else keyToken = part;
  }

  const normalizedKey = keyToken.length === 1 ? keyToken.toUpperCase() : keyToken;

  return {
    ctrl,
    alt,
    shift,
    meta,
    keycode: keyMap[normalizedKey],
  };
}

/**
 * Windows v1.0 global hotkey & clipboard-capture input adapter.
 *
 * Uses frame-spaced `keyToggle` sequences (25ms holds) and active clipboard polling
 * (every 20ms up to 360ms) so DirectX/Vulkan frames in Path of Exile 2 reliably register
 * `Ctrl+Alt+C` / `Ctrl+C` even while the user's fingers are still releasing `Ctrl+D`.
 */
export class WindowsInputHookAdapter implements IInputHookAdapter {
  driverName = 'electron-global-shortcut';
  supportsNativeHooks = false;

  private uiohook: UiohookModuleLike | null = null;
  private globalShortcut: GlobalShortcutLike | null = null;
  private isGameFocused: () => boolean = () => false;
  private isCompanionMode: () => boolean = () => true;
  private onDebugEvent: NativeDebugCallback | null = null;
  private keydownHandler: ((ev: UiohookKeyEvent) => void) | null = null;
  private keyupHandler: ((ev: UiohookKeyEvent) => void) | null = null;

  /** Prevents key auto-repeat storms and re-entry while synthetic copy keys are dispatched */
  private pressedKeys = new Set<number>();
  private isInjecting = false;
  private lastActionTimestamps = new Map<LogicalHotkeyAction, number>();

  constructor(private readonly injectedUiohook?: UiohookModuleLike) {}

  async start(options: {
    globalShortcut: GlobalShortcutLike;
    isGameFocused: () => boolean;
    isCompanionMode: () => boolean;
    onDebugEvent?: NativeDebugCallback;
  }): Promise<void> {
    this.globalShortcut = options.globalShortcut;
    this.isGameFocused = options.isGameFocused;
    this.isCompanionMode = options.isCompanionMode;
    this.onDebugEvent = options.onDebugEvent ?? null;

    try {
      const mod =
        this.injectedUiohook ??
        ((await import('uiohook-napi')) as unknown as UiohookModuleLike);
      if (mod?.uIOhook && mod?.UiohookKey) {
        this.uiohook = mod;
        mod.uIOhook.start();
        this.supportsNativeHooks = true;
        this.driverName = 'uiohook-napi';
      }
    } catch {
      this.uiohook = null;
      this.supportsNativeHooks = false;
      this.driverName = 'electron-global-shortcut';
    }
  }

  setBindings(
    bindings: HotkeyRegistration[],
    onTrigger: (action: LogicalHotkeyAction) => void,
  ): void {
    if (this.uiohook) {
      if (this.keydownHandler) {
        this.uiohook.uIOhook.off('keydown', this.keydownHandler);
        this.keydownHandler = null;
      }
      if (this.keyupHandler) {
        this.uiohook.uIOhook.off('keyup', this.keyupHandler);
        this.keyupHandler = null;
      }
    }
    this.globalShortcut?.unregisterAll();
    this.pressedKeys.clear();

    if (this.uiohook) {
      const compiled = bindings
        .map((b) => ({
          binding: b,
          spec: parseAccelerator(b.accelerator, this.uiohook!.UiohookKey),
        }))
        .filter((item) => item.spec.keycode !== undefined);

      this.keyupHandler = (ev: UiohookKeyEvent) => {
        this.pressedKeys.delete(ev.keycode);
      };

      this.keydownHandler = (ev: UiohookKeyEvent) => {
        if (this.isInjecting) return;
        // Ignore OS key-repeat events while the user keeps holding the key
        if (this.pressedKeys.has(ev.keycode)) return;
        this.pressedKeys.add(ev.keycode);

        for (const { binding, spec } of compiled) {
          if (
            ev.keycode === spec.keycode &&
            ev.ctrlKey === spec.ctrl &&
            ev.altKey === spec.alt &&
            ev.shiftKey === spec.shift &&
            ev.metaKey === spec.meta
          ) {
            if (binding.requireGameFocus && !this.isGameFocused() && !this.isCompanionMode()) {
              return;
            }
            const now = Date.now();
            const last = this.lastActionTimestamps.get(binding.action) ?? 0;
            if (now - last < 220) return;
            this.lastActionTimestamps.set(binding.action, now);
            this.onDebugEvent?.('hotkey:matched', {
              action: binding.action,
              accelerator: binding.accelerator,
              gameFocused: this.isGameFocused(),
            });

            onTrigger(binding.action);
            return;
          }
        }
      };

      this.uiohook.uIOhook.on('keydown', this.keydownHandler);
      this.uiohook.uIOhook.on('keyup', this.keyupHandler);
      return;
    }

    if (!this.globalShortcut) return;
    for (const binding of bindings) {
      try {
        this.globalShortcut.register(binding.accelerator, () => {
          if (binding.requireGameFocus && !this.isGameFocused() && !this.isCompanionMode()) {
            return;
          }
          onTrigger(binding.action);
        });
      } catch {
        // Ignore invalid/colliding accelerators rather than crashing
      }
    }
  }

  private async pressComboSpaced(key: number, modifiers: number[]): Promise<void> {
    if (!this.uiohook) return;
    const hook = this.uiohook.uIOhook;
    if (hook.keyToggle) {
      for (const mod of modifiers) {
        hook.keyToggle(mod, 'down');
      }
      await sleep(25);
      hook.keyToggle(key, 'down');
      await sleep(25);
      hook.keyToggle(key, 'up');
      await sleep(18);
      for (let i = modifiers.length - 1; i >= 0; i--) {
        hook.keyToggle(modifiers[i], 'up');
      }
    } else if (hook.keyTap) {
      hook.keyTap(key, modifiers);
    }
  }

  private async pollClipboardForChange(
    clipboard: ClipboardLike,
    sentinel: string,
    timeoutMs: number,
  ): Promise<string | null> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const current = await clipboard.readText();
      if (current && current !== sentinel) {
        return current;
      }
      await sleep(20);
    }
    const finalRead = await clipboard.readText();
    return finalRead && finalRead !== sentinel ? finalRead : null;
  }

  async captureHoveredItemText(
    clipboard: ClipboardLike,
    preferAdvanced = true,
  ): Promise<string | null> {
    const previousClipboard = await clipboard.readText();

    // When PoE 2 is not focused (Companion Mode), inspect the existing clipboard directly
    if (!this.isGameFocused()) {
      return isPoEItemClipboard(previousClipboard) ? previousClipboard : null;
    }

    if (!this.uiohook || this.isInjecting) {
      return isPoEItemClipboard(previousClipboard) ? previousClipboard : null;
    }

    const startMs = Date.now();
    const { UiohookKey } = this.uiohook;
    const sentinel = `__POETOOLKIT_CLIP_${Date.now()}__`;
    this.isInjecting = true;
    this.onDebugEvent?.('capture:start', { preferAdvanced });

    try {
      // Wait briefly for the user's trigger key (e.g. D in Ctrl+D) to settle so PoE 2
      // does not see Ctrl+Alt+D+C simultaneously.
      await sleep(40);
      await clipboard.writeText(sentinel);

      // 1st attempt: Ctrl+Alt+C (PoE 2 Advanced Descriptions with tiers, ranges & crafting tags)
      const primaryModifiers = preferAdvanced
        ? [UiohookKey.Ctrl, UiohookKey.Alt]
        : [UiohookKey.Ctrl];
      await this.pressComboSpaced(UiohookKey.C, primaryModifiers);

      let copied = await this.pollClipboardForChange(clipboard, sentinel, 360);
      let method: string = preferAdvanced ? 'Ctrl+Alt+C' : 'Ctrl+C';

      // 2nd attempt fallback: Plain Ctrl+C (handles controller mode or disabled advanced copy)
      if (!copied && preferAdvanced) {
        await sleep(25);
        await this.pressComboSpaced(UiohookKey.C, [UiohookKey.Ctrl]);
        copied = await this.pollClipboardForChange(clipboard, sentinel, 240);
        method = 'Ctrl+C-fallback';
      }

      if (copied && isPoEItemClipboard(copied)) {
        this.onDebugEvent?.('capture:success', {
          method,
          chars: copied.length,
          durationMs: Date.now() - startMs,
        });
        return copied;
      }
      this.onDebugEvent?.('capture:miss', {
        copiedNonItem: Boolean(copied),
        durationMs: Date.now() - startMs,
      });
      // If nothing new was copied, still allow parsing if the user manually pressed Ctrl+C earlier
      return isPoEItemClipboard(previousClipboard) ? previousClipboard : null;
    } catch {
      return isPoEItemClipboard(previousClipboard) ? previousClipboard : null;
    } finally {
      await sleep(20);
      try {
        await clipboard.writeText(previousClipboard);
      } catch {
        // Best-effort clipboard restore; always clear injection flag below
      }
      this.isInjecting = false;
    }
  }

  async sendSingleActionText(
    clipboard: ClipboardLike,
    text: string,
    mode: 'chat-command' | 'search-paste',
    options?: { forceDispatch?: boolean },
  ): Promise<{ ok: boolean; error?: string }> {
    if (mode === 'chat-command') {
      const check = validateSingleActionChatCommand(text);
      if (!check.allowed) {
        return { ok: false, error: check.reason };
      }
    } else if (/[\r\n\0]/.test(text) || text.length > 256) {
      return { ok: false, error: 'Search paste text must be a single line of at most 256 characters.' };
    }

    if (this.isInjecting) {
      return { ok: false, error: 'Another input action is already in progress.' };
    }

    const previousClipboard = await clipboard.readText();
    await clipboard.writeText(text);

    if ((!options?.forceDispatch && !this.isGameFocused()) || !this.uiohook) {
      this.onDebugEvent?.('sendText:skipped', {
        mode,
        gameFocused: this.isGameFocused(),
        forceDispatch: Boolean(options?.forceDispatch),
        hasUiohook: Boolean(this.uiohook),
      });
      return { ok: true };
    }

    const startMs = Date.now();
    const { UiohookKey } = this.uiohook;
    this.isInjecting = true;
    try {
      await sleep(30);
      if (mode === 'chat-command') {
        // Strictly 1 server action: open chat -> paste single command -> submit
        await this.pressComboSpaced(UiohookKey.Enter, []);
        await sleep(35);
        await this.pressComboSpaced(UiohookKey.V, [UiohookKey.Ctrl]);
        await sleep(35);
        await this.pressComboSpaced(UiohookKey.Enter, []);
      } else {
        // Focus PoE 2 Stash/Vendor local highlight search input, replace any prior filter, and paste (0 server actions)
        await this.pressComboSpaced(UiohookKey.F, [UiohookKey.Ctrl]);
        await sleep(65);
        await this.pressComboSpaced(UiohookKey.A, [UiohookKey.Ctrl]);
        await sleep(25);
        await this.pressComboSpaced(UiohookKey.V, [UiohookKey.Ctrl]);
      }

      await sleep(75);
      await clipboard.writeText(previousClipboard);
      this.onDebugEvent?.('sendText:dispatched', {
        mode,
        text,
        durationMs: Date.now() - startMs,
      });
      return { ok: true };
    } catch (err) {
      try {
        await clipboard.writeText(previousClipboard);
      } catch {
        // Best-effort clipboard restore
      }
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to dispatch text action.',
      };
    } finally {
      this.isInjecting = false;
    }
  }

  /** Returns `true` while synthetic copy/paste key sequences are modifying the clipboard. */
  isSyntheticClipboardActive(): boolean {
    return this.isInjecting;
  }

  dispose(): void {
    try {
      if (this.uiohook) {
        if (this.keydownHandler) this.uiohook.uIOhook.off('keydown', this.keydownHandler);
        if (this.keyupHandler) this.uiohook.uIOhook.off('keyup', this.keyupHandler);
        this.uiohook.uIOhook.stop();
      }
    } catch {
      // Safe shutdown
    }
    this.globalShortcut?.unregisterAll();
  }
}
