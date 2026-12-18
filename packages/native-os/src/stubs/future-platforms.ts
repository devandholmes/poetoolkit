/**
 * Linux and macOS stand-ins: Companion-window overlay, Electron `globalShortcut` hotkeys,
 * portable browser launching, and XDG/macOS paths. Native drivers can replace them later behind
 * the same interfaces without app changes.
 *
 * @module
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  BrowserOpenResult,
  ClipboardLike,
  GlobalShortcutLike,
  HotkeyRegistration,
  IBrowserLauncherAdapter,
  IInputHookAdapter,
  InstalledBrowser,
  IOverlayWindowAdapter,
  IPlatformPaths,
  LogicalHotkeyAction,
  OverlayMode,
  OverlayStatus,
  OverlayTargetWindowLike,
  PlatformId,
} from '../interfaces.js';
import { isAllowedWebUrl } from '../windows/browser-adapter.js';
import { isPoEItemClipboard, validateSingleActionChatCommand } from '@poetoolkit/core';

/**
 * OS-independent path resolver stubs for future Linux (Steam/Proton) and macOS support.
 */
export class FuturePlatformPaths implements IPlatformPaths {
  constructor(public readonly platform: Exclude<PlatformId, 'win32'>) {}

  getCandidateClientLogPaths(): string[] {
    const home = os.homedir();
    if (this.platform === 'linux') {
      return [
        path.join(home, '.local', 'share', 'Steam', 'steamapps', 'common', 'Path of Exile 2', 'logs', 'Client.txt'),
        path.join(home, '.steam', 'steam', 'steamapps', 'common', 'Path of Exile 2', 'logs', 'Client.txt'),
      ];
    }
    if (this.platform === 'darwin') {
      return [
        path.join(home, 'Library', 'Application Support', 'Steam', 'steamapps', 'common', 'Path of Exile 2', 'logs', 'Client.txt'),
      ];
    }
    return [];
  }

  findDefaultClientLogPath(): string | null {
    for (const p of this.getCandidateClientLogPaths()) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  getLootFilterDirectory(): string {
    const home = os.homedir();
    if (this.platform === 'darwin') {
      return path.join(home, 'Library', 'Application Support', 'Path of Exile 2');
    }
    return path.join(home, '.local', 'share', 'Path of Exile 2');
  }

  getGameConfigPath(): string {
    return path.join(this.getLootFilterDirectory(), 'poe2_production_Config.ini');
  }

  getBuildPlannerDirectory(): string {
    const home = os.homedir();
    if (this.platform === 'linux') {
      return path.join(
        home,
        '.local',
        'share',
        'Steam',
        'steamapps',
        'compatdata',
        '2315204395',
        'pfx',
        'drive_c',
        'users',
        'steamuser',
        'Documents',
        'My Games',
        'Path of Exile 2',
        'BuildPlanner',
      );
    }
    return path.join(this.getLootFilterDirectory(), 'BuildPlanner');
  }
}

/**
 * Companion-mode overlay fallback for non-Windows platforms until native X11/Wayland/AppKit
 * overlay drivers are added in future releases.
 */
export class CompanionOnlyOverlayAdapter implements IOverlayWindowAdapter {
  readonly driverName: string;
  readonly supportsNativeOverlay = false;

  private win: OverlayTargetWindowLike | null = null;
  private listeners = new Set<(status: OverlayStatus) => void>();
  private status: OverlayStatus;

  constructor(platform: PlatformId) {
    this.driverName = `${platform}-companion-adapter`;
    this.status = {
      platform,
      mode: 'companion',
      gameAttached: false,
      gameFocused: false,
      hasUipiAccess: true,
      gameWindowTitle: 'Path of Exile 2',
      supportsNativeOverlay: false,
      supportsGlobalHooks: false,
      driverName: this.driverName,
    };
  }

  async attach(window: OverlayTargetWindowLike, targetWindowTitle = 'Path of Exile 2'): Promise<void> {
    this.win = window;
    this.status.gameWindowTitle = targetWindowTitle;
    this.setMode('companion');
  }

  setMode(mode: OverlayMode): void {
    this.status.mode = mode === 'hidden' ? 'hidden' : 'companion';
    if (this.win && !this.win.isDestroyed()) {
      if (this.status.mode === 'hidden') this.win.hide();
      else this.win.show();
    }
    for (const l of this.listeners) l(this.getStatus());
  }

  setMousePassthrough(ignore: boolean, forward = true): void {
    if (!this.win || this.win.isDestroyed()) return;
    if (this.status.mode !== 'hud-passthrough') return;
    if (ignore) this.win.setIgnoreMouseEvents(true, { forward });
    else this.win.setIgnoreMouseEvents(false);
  }

  focusGameTarget(): void {
    // No native game focus handoff on stub platforms yet
  }

  getStatus(): OverlayStatus {
    return { ...this.status };
  }

  onStatusChange(listener: (status: OverlayStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.listeners.clear();
  }
}

export class BasicGlobalShortcutInputAdapter implements IInputHookAdapter {
  readonly driverName = 'electron-global-shortcut-portable';
  readonly supportsNativeHooks = false;

  private globalShortcut: GlobalShortcutLike | null = null;

  async start(options: { globalShortcut: GlobalShortcutLike }): Promise<void> {
    this.globalShortcut = options.globalShortcut;
  }

  setBindings(
    bindings: HotkeyRegistration[],
    onTrigger: (action: LogicalHotkeyAction) => void,
  ): void {
    this.globalShortcut?.unregisterAll();
    if (!this.globalShortcut) return;
    for (const binding of bindings) {
      try {
        this.globalShortcut.register(binding.accelerator, () => onTrigger(binding.action));
      } catch {
        // Ignore platform-invalid accelerator
      }
    }
  }

  async captureHoveredItemText(clipboard: ClipboardLike): Promise<string | null> {
    const text = await clipboard.readText();
    return isPoEItemClipboard(text) ? text : null;
  }

  async sendSingleActionText(
    clipboard: ClipboardLike,
    text: string,
    mode: 'chat-command' | 'search-paste',
  ): Promise<{ ok: boolean; error?: string }> {
    if (mode === 'chat-command') {
      const check = validateSingleActionChatCommand(text);
      if (!check.allowed) return { ok: false, error: check.reason };
    } else if (/[\r\n\0]/.test(text) || text.length > 256) {
      return { ok: false, error: 'Search paste text must be a single line of at most 256 characters.' };
    }
    await clipboard.writeText(text);
    return { ok: true };
  }

  /** Always `false` on stub platforms without synthetic key injection. */
  isSyntheticClipboardActive(): boolean {
    return false;
  }

  dispose(): void {
    this.globalShortcut?.unregisterAll();
  }
}

/**
 * Portable browser launcher stub for Linux & macOS until native browser discovery is added.
 */
export class PortableBrowserLauncherAdapter implements IBrowserLauncherAdapter {
  detectInstalledBrowsers(): InstalledBrowser[] {
    return [
      {
        id: 'system-default',
        name: 'System Default Browser',
        executablePath: '',
        isSystemDefault: true,
      },
    ];
  }

  async openUrl(
    url: string,
    options: {
      browserId?: string;
      customExecutablePath?: string;
      fallbackOpenExternal: (url: string) => Promise<void>;
    },
  ): Promise<BrowserOpenResult> {
    if (!isAllowedWebUrl(url)) {
      return { ok: false, browserUsed: 'none', error: 'Blocked non-HTTP(S) URL.' };
    }
    await options.fallbackOpenExternal(url);
    return { ok: true, browserUsed: 'System Default Browser' };
  }
}
