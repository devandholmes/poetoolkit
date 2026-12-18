import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { POE2_SAMPLE_ITEMS } from '@poetoolkit/core';
import { IncrementalClientLogWatcher, parseClientLogLine } from './client-log-watcher.js';
import { createNativeOSBridge, detectPlatform } from './factory.js';
import { parseSteamLibraryFolders, WindowsPlatformPaths } from './windows/paths.js';
import {
  parseAccelerator,
  WindowsInputHookAdapter,
  type UiohookKeyEvent,
  type UiohookModuleLike,
} from './windows/input-adapter.js';
import {
  getOverlayWindowOptions,
  WindowsOverlayWindowAdapter,
} from './windows/overlay-adapter.js';
import {
  BasicGlobalShortcutInputAdapter,
  CompanionOnlyOverlayAdapter,
  FuturePlatformPaths,
  PortableBrowserLauncherAdapter,
} from './stubs/future-platforms.js';
import {
  isAllowedWebUrl,
  WindowsBrowserLauncherAdapter,
} from './windows/browser-adapter.js';
import {
  detectActivePoE2League,
  detectLocalPoE2AccountName,
  parseAccountNameFromConfigIni,
  parseLeagueFromClientLogChunk,
  parseLeagueFromConfigIni,
} from './league-detector.js';
import type { GameLogEvent, OverlayTargetWindowLike } from './interfaces.js';

function createMockWindow(): OverlayTargetWindowLike & {
  focused: boolean;
  visible: boolean;
  ignoredMouse: boolean;
  emitter: EventEmitter;
} {
  const emitter = new EventEmitter();
  const win = {
    focused: false,
    visible: false,
    ignoredMouse: false,
    emitter,
    getNativeWindowHandle: () => Buffer.alloc(8),
    setIgnoreMouseEvents: vi.fn((ignore: boolean) => {
      win.ignoredMouse = ignore;
    }),
    setAlwaysOnTop: vi.fn(),
    setBounds: vi.fn(),
    getBounds: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
    show: vi.fn(() => {
      win.visible = true;
    }),
    showInactive: vi.fn(() => {
      win.visible = true;
    }),
    hide: vi.fn(() => {
      win.visible = false;
    }),
    focus: vi.fn(() => {
      win.focused = true;
    }),
    moveTop: vi.fn(),
    setSkipTaskbar: vi.fn(),
    setFocusable: vi.fn(),
    setTitle: vi.fn(),
    webContents: {
      focus: vi.fn(),
    },
    blur: vi.fn(() => {
      win.focused = false;
    }),
    isFocused: () => win.focused,
    isDestroyed: () => false,
    on: (ev: 'blur' | 'focus', listener: () => void) => {
      emitter.on(ev, listener);
    },
  };
  return win;
}

describe('Steam VDF & Platform Paths', () => {
  it('parses Steam libraryfolders.vdf across multiple drive letters', () => {
    const sampleVdf = `
"libraryfolders"
{
  "0"
  {
    "path"    "C:\\\\Program Files (x86)\\\\Steam"
  }
  "1"
  {
    "path"    "D:\\\\SteamLibrary"
  }
}`;
    expect(parseSteamLibraryFolders(sampleVdf)).toEqual([
      'C:\\Program Files (x86)\\Steam',
      'D:\\SteamLibrary',
    ]);
  });

  it('resolves Windows and future Linux/macOS candidate paths', () => {
    const winPaths = new WindowsPlatformPaths();
    expect(winPaths.getCandidateClientLogPaths().some((p) => p.includes('Path of Exile 2'))).toBe(true);
    expect(winPaths.getLootFilterDirectory()).toContain('Path of Exile 2');
    expect(winPaths.getGameConfigPath()).toContain('poe2_production_Config.ini');
    // Exercises disk existence check without assuming PoE 2 is installed on CI runners
    expect(winPaths.findDefaultClientLogPath() === null || typeof winPaths.findDefaultClientLogPath() === 'string').toBe(true);

    const linuxPaths = new FuturePlatformPaths('linux');
    expect(linuxPaths.getCandidateClientLogPaths().length).toBeGreaterThan(0);
    expect(linuxPaths.getLootFilterDirectory()).toContain('Path of Exile 2');
    expect(linuxPaths.getGameConfigPath()).toContain('poe2_production_Config.ini');
    expect(linuxPaths.findDefaultClientLogPath() === null || typeof linuxPaths.findDefaultClientLogPath() === 'string').toBe(true);

    const otherPaths = new FuturePlatformPaths('other');
    expect(otherPaths.getCandidateClientLogPaths()).toEqual([]);

    const macPaths = new FuturePlatformPaths('darwin');
    expect(macPaths.getCandidateClientLogPaths().length).toBeGreaterThan(0);
    expect(macPaths.getLootFilterDirectory()).toContain('Application Support');
  });
});

describe('IncrementalClientLogWatcher', () => {
  it('reads existing zone lines, incrementally tails appends, and handles log rotation', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poetoolkit-log-'));
    const logPath = path.join(tmpDir, 'Client.txt');
    fs.writeFileSync(
      logPath,
      '2026/12/14 18:27:00 100 b46 [INFO Client 1] [SCENE] Set Source [Clearfell Encampment]\n' +
        '2026/12/14 18:27:01 101 b46 [INFO Client 1] Renly: Historical greeting skipped on bootstrap\n',
      'utf8',
    );

    const watcher = new IncrementalClientLogWatcher();
    const events: GameLogEvent[] = [];
    const off = watcher.onEvent((ev) => events.push(ev));

    await watcher.start(logPath);
    expect(watcher.getWatchedPath()).toBe(logPath);
    expect(events.some((e) => e.type === 'zone-entered' && e.zoneName === 'Clearfell Encampment')).toBe(true);
    // Historical vendor dialogue during startup bootstrap must NOT fire live auto-open
    expect(events.some((e) => e.type === 'vendor-interaction')).toBe(false);
    expect(events.some((e) => e.type === 'log-attached')).toBe(true);

    // Append new zone entry & live vendor NPC line, then wait for incremental 750ms poll
    fs.appendFileSync(
      logPath,
      '2026/12/14 18:28:00 200 b46 [INFO Client 1] : You have entered Volcanic Warrens.\n' +
        '2026/12/14 18:28:01 201 b46 [INFO Client 1] Una: Browse my wares.\n',
      'utf8',
    );
    await new Promise((r) => setTimeout(r, 850));
    expect(events.some((e) => e.type === 'zone-entered' && e.zoneName === 'Volcanic Warrens')).toBe(true);
    expect(events.some((e) => e.type === 'vendor-interaction' && e.npcName === 'Una')).toBe(true);

    // Truncate / rotate log and write new entry
    fs.writeFileSync(
      logPath,
      '2026/12/14 18:29:00 300 b46 [INFO Client 1] : You have entered Hideout.\n',
      'utf8',
    );
    await new Promise((r) => setTimeout(r, 850));
    expect(events.some((e) => e.type === 'zone-entered' && e.zoneName === 'Hideout')).toBe(true);

    // Emit missing file error cleanly
    await watcher.start(path.join(tmpDir, 'does-not-exist.txt'));
    expect(events.some((e) => e.type === 'log-error')).toBe(true);

    off();
    watcher.stop();
    expect(watcher.getWatchedPath()).toBeNull();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    expect(parseClientLogLine('')).toBeNull();
    expect(
      parseClientLogLine('2026/12/14 18:27:00 100 b46 [INFO Client 1] [SCENE] Set Source [Login]'),
    ).toBeNull();
  });
});

describe('WindowsInputHookAdapter', () => {
  it('parses accelerators, prevents key-repeat storms, captures Ctrl+Alt+C items, and enforces ToS', async () => {
    const keyMap = { A: 30, C: 46, D: 32, F: 33, V: 47, Enter: 28, Ctrl: 29, Alt: 56, Space: 57 };
    expect(parseAccelerator('Ctrl+Alt+Shift+Meta+D', keyMap)).toEqual({
      ctrl: true,
      alt: true,
      shift: true,
      meta: true,
      keycode: 32,
    });

    const emitter = new EventEmitter();
    const toggled: Array<[number, 'down' | 'up']> = [];
    let clipText = 'original user clipboard';
    const sampleBow = POE2_SAMPLE_ITEMS[0].clipboardText;

    const fakeUiohook: UiohookModuleLike = {
      UiohookKey: keyMap,
      uIOhook: {
        start: vi.fn(),
        stop: vi.fn(),
        on: (ev, fn) => emitter.on(ev, fn),
        off: (ev, fn) => emitter.off(ev, fn),
        keyToggle: (code, dir) => {
          toggled.push([code, dir]);
          // Simulate PoE 2 writing item text to clipboard when C is pressed
          if (code === keyMap.C && dir === 'down') {
            clipText = sampleBow;
          }
        },
      },
    };

    const inputDebugEvents: string[] = [];
    const adapter = new WindowsInputHookAdapter(fakeUiohook);
    await adapter.start({
      globalShortcut: { register: vi.fn(() => true), unregisterAll: vi.fn() },
      isGameFocused: () => true,
      isCompanionMode: () => false,
      onDebugEvent: (ev) => inputDebugEvents.push(ev),
    });

    const triggered: string[] = [];
    adapter.setBindings(
      [
        { action: 'priceCheck', accelerator: 'Ctrl+D', requireGameFocus: true },
        { action: 'regexBuilder', accelerator: 'Ctrl+R', requireGameFocus: true },
      ],
      (action) => triggered.push(action),
    );

    const ctrlD: UiohookKeyEvent = {
      keycode: keyMap.D,
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
      metaKey: false,
    };
    emitter.emit('keydown', ctrlD);
    emitter.emit('keydown', ctrlD); // Repeat while still held -> must be ignored!
    emitter.emit('keyup', ctrlD);
    expect(triggered).toEqual(['priceCheck']);

    const clipboard = {
      readText: () => clipText,
      writeText: (t: string) => {
        clipText = t;
      },
    };

    const captured = await adapter.captureHoveredItemText(clipboard, true);
    expect(captured).toBe(sampleBow);
    // Original clipboard must be restored after capture
    expect(clipText).toBe('original user clipboard');
    expect(toggled.some(([k, d]) => k === keyMap.Alt && d === 'down')).toBe(true);

    // ToS guardrail blocks multiline / unapproved chat commands
    const blocked = await adapter.sendSingleActionText(clipboard, '/hideout\n/exit', 'chat-command');
    expect(blocked.ok).toBe(false);

    const okHideout = await adapter.sendSingleActionText(clipboard, '/hideout', 'chat-command');
    expect(okHideout.ok).toBe(true);
    expect(clipText).toBe('original user clipboard');

    const okSearch = await adapter.sendSingleActionText(clipboard, '"tier: 15"', 'search-paste');
    expect(okSearch.ok).toBe(true);

    adapter.dispose();
  });

  it('falls back to Ctrl+C when Ctrl+Alt+C yields no clipboard change', async () => {
    const keyMap = { C: 46, Ctrl: 29, Alt: 56 };
    let clipText = 'old';
    let altWasDown = false;
    const sampleWaystone = POE2_SAMPLE_ITEMS[2].clipboardText;

    const fakeUiohook: UiohookModuleLike = {
      UiohookKey: keyMap,
      uIOhook: {
        start: vi.fn(),
        stop: vi.fn(),
        on: vi.fn(),
        off: vi.fn(),
        keyToggle: (code, dir) => {
          if (code === keyMap.Alt) altWasDown = dir === 'down';
          // Simulate controller mode: only plain Ctrl+C (without Alt) copies item
          if (code === keyMap.C && dir === 'down' && !altWasDown) {
            clipText = sampleWaystone;
          }
        },
      },
    };

    const inputDebugEvents: string[] = [];
    const adapter = new WindowsInputHookAdapter(fakeUiohook);
    await adapter.start({
      globalShortcut: { register: vi.fn(() => true), unregisterAll: vi.fn() },
      isGameFocused: () => true,
      isCompanionMode: () => false,
      onDebugEvent: (ev) => inputDebugEvents.push(ev),
    });

    const clipboard = {
      readText: () => clipText,
      writeText: (t: string) => {
        clipText = t;
      },
    };
    const captured = await adapter.captureHoveredItemText(clipboard, true);
    expect(captured).toBe(sampleWaystone);
    expect(clipText).toBe('old');
    adapter.dispose();

    // Non-focused Companion Mode reads clipboard directly without injecting keystrokes
    const companionAdapter = new WindowsInputHookAdapter(fakeUiohook);
    await companionAdapter.start({
      globalShortcut: { register: vi.fn(() => true), unregisterAll: vi.fn() },
      isGameFocused: () => false,
      isCompanionMode: () => true,
    });
    let compClip = sampleWaystone;
    const compClipboard = {
      readText: () => compClip,
      writeText: (t: string) => {
        compClip = t;
      },
    };
    expect(await companionAdapter.captureHoveredItemText(compClipboard)).toBe(sampleWaystone);
    expect((await companionAdapter.sendSingleActionText(compClipboard, '/hideout', 'chat-command')).ok).toBe(true);
    expect(compClip).toBe('/hideout');
    companionAdapter.dispose();
  });

  it('supports async Promise-returning ClipboardLike (Electron 45+) and handles validation and error paths', async () => {
    const keyMap = { C: 46, Ctrl: 29, Alt: 56, Enter: 28, V: 47, F: 33, A: 30, D: 32 };
    let clipText = 'initial async clip';
    const sampleBow = POE2_SAMPLE_ITEMS[0].clipboardText;
    let shouldFailKey = false;
    const keyTap = vi.fn((code: number) => {
      if (shouldFailKey) throw new Error('synthetic key failure');
      if (code === keyMap.C) clipText = sampleBow;
    });

    const fakeUiohook: UiohookModuleLike = {
      UiohookKey: keyMap,
      uIOhook: {
        start: vi.fn(),
        stop: vi.fn(),
        on: vi.fn(),
        off: vi.fn(),
        keyTap,
      },
    };

    const adapter = new WindowsInputHookAdapter(fakeUiohook);
    await adapter.start({
      globalShortcut: { register: vi.fn(() => true), unregisterAll: vi.fn() },
      isGameFocused: () => true,
      isCompanionMode: () => false,
    });
    // Replacing bindings twice exercises listener teardown
    adapter.setBindings([{ action: 'priceCheck', accelerator: 'Ctrl+Alt+Shift+Meta+d', requireGameFocus: true }], vi.fn());
    adapter.setBindings([{ action: 'priceCheck', accelerator: 'Ctrl+D', requireGameFocus: true }], vi.fn());
    expect(adapter.isSyntheticClipboardActive()).toBe(false);

    const asyncClipboard = {
      readText: async () => clipText,
      writeText: async (t: string) => {
        clipText = t;
      },
    };

    const captured = await adapter.captureHoveredItemText(asyncClipboard, false);
    expect(captured).toBe(sampleBow);
    expect(clipText).toBe('initial async clip');
    expect(adapter.isSyntheticClipboardActive()).toBe(false);

    // Search paste validation rejects multiline or oversized text
    expect((await adapter.sendSingleActionText(asyncClipboard, 'line1\nline2', 'search-paste')).ok).toBe(false);
    expect((await adapter.sendSingleActionText(asyncClipboard, 'a'.repeat(260), 'search-paste')).ok).toBe(false);

    // Injection error restores clipboard and clears isSyntheticClipboardActive
    shouldFailKey = true;
    const failed = await adapter.sendSingleActionText(asyncClipboard, '/hideout', 'chat-command');
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain('synthetic key failure');
    expect(clipText).toBe('initial async clip');
    expect(adapter.isSyntheticClipboardActive()).toBe(false);

    adapter.dispose();

    // Portable/stub adapters also work with async ClipboardLike and reject unsafe URLs
    const basic = new BasicGlobalShortcutInputAdapter();
    await basic.start({
      globalShortcut: {
        register: vi.fn(() => {
          throw new Error('conflict');
        }),
        unregisterAll: vi.fn(),
      },
    });
    basic.setBindings([{ action: 'priceCheck', accelerator: 'Ctrl+D' }], vi.fn());
    expect(basic.isSyntheticClipboardActive()).toBe(false);
    expect(await basic.captureHoveredItemText(asyncClipboard)).toBeNull();
    expect((await basic.sendSingleActionText(asyncClipboard, 'bad\nsearch', 'search-paste')).ok).toBe(false);
    expect((await basic.sendSingleActionText(asyncClipboard, '"life"', 'search-paste')).ok).toBe(true);
    expect(clipText).toBe('"life"');
    basic.dispose();

    const browser = new PortableBrowserLauncherAdapter();
    expect(browser.detectInstalledBrowsers()).toHaveLength(1);
    const fallbackOpenExternal = vi.fn(async () => {});
    expect((await browser.openUrl('javascript:alert(1)', { fallbackOpenExternal })).ok).toBe(false);
    expect((await browser.openUrl('https://poe2wiki.net', { fallbackOpenExternal })).ok).toBe(true);
    expect(fallbackOpenExternal).toHaveBeenCalledWith('https://poe2wiki.net');

    const otherPaths = new FuturePlatformPaths('other');
    expect(otherPaths.getCandidateClientLogPaths()).toEqual([]);
    expect(otherPaths.findDefaultClientLogPath()).toBeNull();
    expect(otherPaths.getGameConfigPath()).toContain('poe2_production_Config.ini');
  });
});

describe('Overlay Adapters & Factory', () => {
  it('exposes valid OVERLAY_WINDOW_OPTS and factory stubs for Windows, Linux, and macOS', async () => {
    const opts = getOverlayWindowOptions();
    expect(opts.transparent).toBe(true);
    expect(opts.frame).toBe(false);
    expect(opts.thickFrame).toBe(false);
    expect(opts.roundedCorners).toBe(false);
    expect(opts.backgroundMaterial).toBe('none');
    expect(opts.show).toBe(false);

    expect(['win32', 'linux', 'darwin', 'other']).toContain(detectPlatform());

    const linuxBridge = createNativeOSBridge('linux');
    expect(linuxBridge.platform).toBe('linux');
    const win = createMockWindow();
    await linuxBridge.overlay.attach(win, 'Path of Exile 2');
    linuxBridge.overlay.setMousePassthrough(false);
    linuxBridge.overlay.setMousePassthrough(true, true);
    linuxBridge.overlay.setMode('hidden');
    linuxBridge.overlay.setMode('companion');
    linuxBridge.overlay.focusGameTarget();
    expect(linuxBridge.overlay.getStatus().mode).toBe('companion');

    const reg = vi.fn(() => true);
    await linuxBridge.input.start({
      globalShortcut: { register: reg, unregisterAll: vi.fn() },
      isGameFocused: () => false,
      isCompanionMode: () => true,
    });
    linuxBridge.input.setBindings([{ action: 'priceCheck', accelerator: 'Ctrl+D' }], vi.fn());
    expect(reg).toHaveBeenCalled();

    let clip = POE2_SAMPLE_ITEMS[0].clipboardText;
    const clipAdapter = { readText: () => clip, writeText: (t: string) => (clip = t) };
    expect(await linuxBridge.input.captureHoveredItemText(clipAdapter)).toBe(clip);
    expect((await linuxBridge.input.sendSingleActionText(clipAdapter, '/hideout', 'chat-command')).ok).toBe(true);
    expect((await linuxBridge.input.sendSingleActionText(clipAdapter, '/badmacro', 'chat-command')).ok).toBe(false);
    linuxBridge.dispose();

    const macBridge = createNativeOSBridge('darwin');
    expect(macBridge.platform).toBe('darwin');
    macBridge.dispose();

    const winBridge = createNativeOSBridge('win32');
    expect(winBridge.platform).toBe('win32');
    winBridge.dispose();

    // Direct CompanionOnlyOverlayAdapter & BasicGlobalShortcutInputAdapter assertions
    const comp = new CompanionOnlyOverlayAdapter('linux');
    const offStatus = comp.onStatusChange(vi.fn());
    offStatus();
    comp.dispose();
    const basic = new BasicGlobalShortcutInputAdapter();
    basic.dispose();
  });

  it('handles WindowsOverlayWindowAdapter full attach/interactive/blur/moveresize/detach lifecycle without self-hiding on interactive blur', async () => {
    const controllerEvents = new EventEmitter();
    const mockController = {
      events: controllerEvents,
      targetHasFocus: false,
      targetBounds: { x: 0, y: 0, width: 2560, height: 1440 },
      attachByTitle: vi.fn(),
      activateOverlay: vi.fn(),
      focusTarget: vi.fn(),
    };

    const adapter = new WindowsOverlayWindowAdapter(mockController);
    const win = createMockWindow();
    const modes: string[] = [];
    const off = adapter.onStatusChange((s) => modes.push(s.mode));

    let mockCursor = { x: 600, y: 40 };
    const overlayDebugEvents: string[] = [];
    await adapter.attach(win, 'Path of Exile 2', {
      getCursorScreenPoint: () => mockCursor,
      onDebugEvent: (ev) => overlayDebugEvents.push(ev),
    });
    expect(mockController.attachByTitle).toHaveBeenCalledWith(win, 'Path of Exile 2');

    // Game attaches in Windowed Fullscreen
    mockController.targetHasFocus = true;
    controllerEvents.emit('attach', { hasAccess: true, x: 0, y: 0, width: 2560, height: 1440 });
    expect(adapter.getStatus().gameAttached).toBe(true);
    expect(adapter.getStatus().mode).toBe('hud-passthrough');
    expect(win.setSkipTaskbar).toHaveBeenCalledWith(true);
    expect(win.setTitle).toHaveBeenCalledWith('');

    // moveresize updates status bounds WITHOUT fighting electron-overlay-window's DIP setBounds
    controllerEvents.emit('moveresize', { x: 0, y: 0, width: 2560, height: 1440 });
    expect(win.setBounds).not.toHaveBeenCalled();

    // User presses Ctrl+D -> interactive overlay activates, causing PoE 2 to emit blur!
    // Regression check: adapter MUST stay in 'interactive' mode and NOT call win.hide()!
    // ALSO regression check: delayed setMousePassthrough(true, true) during interactive mode MUST BE IGNORED!
    adapter.setMode('interactive');
    expect(mockController.activateOverlay).toHaveBeenCalled();
    expect(win.moveTop).toHaveBeenCalled();
    expect(win.webContents?.focus).toHaveBeenCalled();
    win.ignoredMouse = false;
    adapter.setMousePassthrough(true, true);
    expect(win.ignoredMouse).toBe(false);
    win.focused = true;
    mockController.targetHasFocus = false;
    controllerEvents.emit('blur');
    expect(adapter.getStatus().mode).toBe('interactive');
    expect(win.hide).not.toHaveBeenCalled();

    // User presses Esc -> focusGameTarget() hands focus back cleanly
    adapter.focusGameTarget();
    expect(mockController.focusTarget).toHaveBeenCalled();
    expect(adapter.getStatus().mode).toBe('hud-passthrough');

    // Overlay window blur while interactive resets cleanly
    adapter.setMode('interactive');
    win.focused = false;
    win.emitter.emit('blur');
    expect(adapter.getStatus().mode).toBe('hidden');

    // Alt-tabbing back to PoE 2 restores hud-passthrough
    mockController.targetHasFocus = true;
    controllerEvents.emit('focus');
    expect(adapter.getStatus().mode).toBe('hud-passthrough');

    // Alt-tabbing away from PoE 2 transitions to hidden
    mockController.targetHasFocus = false;
    win.focused = false;
    controllerEvents.emit('blur');
    expect(adapter.getStatus().mode).toBe('hidden');

    // Hover-interactive passthrough toggle ONLY operates when in hud-passthrough mode,
    // AND self-healing OS cursor watchdog auto-restores click-through if cursor leaves the dock!
    mockController.targetHasFocus = true;
    controllerEvents.emit('focus');
    expect(adapter.getStatus().mode).toBe('hud-passthrough');
    mockCursor = { x: 600, y: 40 };
    adapter.setMousePassthrough(false, true, { x: 500, y: 20, width: 300, height: 40 });
    expect(win.ignoredMouse).toBe(false);
    // Simulate fast mouse flick into the game (mouseleave missed): watchdog recovers automatically!
    mockCursor = { x: 1200, y: 700 };
    await new Promise((r) => setTimeout(r, 120));
    expect(win.ignoredMouse).toBe(true);
    expect(overlayDebugEvents).toContain('watchdog:restored-passthrough');

    adapter.setMousePassthrough(false);
    expect(win.ignoredMouse).toBe(false);
    adapter.setMousePassthrough(true, true);
    expect(win.ignoredMouse).toBe(true);

    // Other attached mode transitions
    adapter.setMode('hidden');
    adapter.setMode('companion');
    win.focused = true;
    adapter.setMode('hud-passthrough');

    // PoE 2 exits -> detach
    controllerEvents.emit('detach');
    expect(adapter.getStatus().gameAttached).toBe(false);
    expect(win.setSkipTaskbar).toHaveBeenCalledWith(false);

    // Companion fallback transitions when detached
    adapter.setMode('companion');
    adapter.setMode('hud-passthrough');
    adapter.setMode('hidden');
    expect(modes.length).toBeGreaterThan(5);

    off();
    adapter.dispose();
  });
});

describe('Browser Scanner, Launcher & League Auto-Detection', () => {
  it('scans installed Windows browsers, launches selected browser, and blocks unsafe URLs', async () => {
    const chromeExe = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    const firefoxExe = 'C:\\Program Files\\Mozilla Firefox\\firefox.exe';
    const customExe = 'D:\\Tools\\custom-browser.exe';
    const spawned: Array<{ exe: string; args: string[] }> = [];

    const launcher = new WindowsBrowserLauncherAdapter({
      env: {
        ProgramFiles: 'C:\\Program Files',
        'ProgramFiles(x86)': 'C:\\Program Files (x86)',
        LOCALAPPDATA: 'C:\\Users\\Test\\AppData\\Local',
      },
      existsSync: (p) => p === chromeExe || p === firefoxExe || p === customExe,
      spawnDetached: (exe, args) => spawned.push({ exe, args }),
    });

    const browsers = launcher.detectInstalledBrowsers();
    expect(browsers.map((b) => b.id)).toEqual(['system-default', 'chrome', 'firefox']);
    expect(isAllowedWebUrl('https://poe2db.tw/us/Rattling_Sceptre')).toBe(true);
    expect(isAllowedWebUrl('file:///C:/Windows/cmd.exe')).toBe(false);

    const fallback = vi.fn(async () => undefined);
    const blocked = await launcher.openUrl('javascript:alert(1)', { fallbackOpenExternal: fallback });
    expect(blocked.ok).toBe(false);

    const chromeRes = await launcher.openUrl('https://www.pathofexile.com/trade2', {
      browserId: 'chrome',
      fallbackOpenExternal: fallback,
    });
    expect(chromeRes).toEqual({ ok: true, browserUsed: 'Google Chrome' });
    expect(spawned[0]).toEqual({ exe: chromeExe, args: ['https://www.pathofexile.com/trade2'] });

    const customRes = await launcher.openUrl('https://poe2db.tw/us/', {
      browserId: 'custom',
      customExecutablePath: customExe,
      fallbackOpenExternal: fallback,
    });
    expect(customRes.ok).toBe(true);
    expect(spawned[1].exe).toBe(customExe);

    const defRes = await launcher.openUrl('https://www.poe2wiki.net/wiki/Rattling_Sceptre', {
      browserId: 'system-default',
      fallbackOpenExternal: fallback,
    });
    expect(defRes.browserUsed).toBe('System Default Browser');
    expect(fallback).toHaveBeenCalledTimes(1);

    // Spawn failure returns clean error result
    const failingLauncher = new WindowsBrowserLauncherAdapter({
      env: { ProgramFiles: 'C:\\Program Files' },
      existsSync: () => true,
      spawnDetached: () => {
        throw new Error('EACCES');
      },
    });
    expect(
      (await failingLauncher.openUrl('https://poe2db.tw', { browserId: 'chrome', fallbackOpenExternal: fallback })).ok,
    ).toBe(false);
    expect(
      (
        await failingLauncher.openUrl('https://poe2db.tw', {
          browserId: 'custom',
          customExecutablePath: customExe,
          fallbackOpenExternal: fallback,
        })
      ).ok,
    ).toBe(false);

    // Portable stub on Linux/macOS
    const portable = new PortableBrowserLauncherAdapter();
    expect(portable.detectInstalledBrowsers()[0].id).toBe('system-default');
    expect((await portable.openUrl('ftp://invalid', { fallbackOpenExternal: fallback })).ok).toBe(false);
    expect((await portable.openUrl('https://poe2db.tw', { fallbackOpenExternal: fallback })).ok).toBe(true);
  });

  it('auto-detects active PoE 2 league from Config.ini, Client.txt, or active challenge league', () => {
    const leagues = ['Conquerors of Wraeclast', 'HC Conquerors of Wraeclast', 'Standard', 'Hardcore'];

    expect(parseLeagueFromConfigIni('league_selected=Conquerors of Wraeclast\n', leagues)).toBe(
      'Conquerors of Wraeclast',
    );
    // Regression: empty league_selected= followed by next INI line must NOT capture the next key!
    expect(
      parseLeagueFromConfigIni('league_selected=\r\nperformance_metrics_graph_mode=all\r\n', leagues),
    ).toBeNull();
    expect(parseLeagueFromConfigIni('league_selected=CustomLeague\n', [])).toBe('CustomLeague');

    expect(
      parseLeagueFromClientLogChunk(
        '@From Trader: Hi, I want to buy your Sceptre listed for 5 exalted in Conquerors of Wraeclast',
        leagues,
      ),
    ).toBe('Conquerors of Wraeclast');

    expect(
      parseLeagueFromClientLogChunk(
        '2026/12/14 16:34:03 [WARN Client 28916] ConquerorsBattleWindow input suspension DISABLED',
        leagues,
      ),
    ).toBe('Conquerors of Wraeclast');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poetoolkit-league-'));
    const iniPath = path.join(tmpDir, 'poe2_production_Config.ini');
    const logPath = path.join(tmpDir, 'Client.txt');

    fs.writeFileSync(iniPath, 'league_selected=HC Conquerors of Wraeclast\n', 'utf8');
    expect(
      detectActivePoE2League({ configIniPath: iniPath, clientLogPath: logPath, knownLeagues: leagues }),
    ).toMatchObject({ league: 'HC Conquerors of Wraeclast', source: 'config-ini' });

    fs.writeFileSync(iniPath, 'league_selected=\n', 'utf8');
    fs.writeFileSync(logPath, '[WARN Client 1] ConquerorsBattleWindow active\n', 'utf8');
    expect(
      detectActivePoE2League({ configIniPath: iniPath, clientLogPath: logPath, knownLeagues: leagues }),
    ).toMatchObject({ league: 'Conquerors of Wraeclast', source: 'client-log' });

    fs.writeFileSync(logPath, 'plain engine line\n', 'utf8');
    expect(
      detectActivePoE2League({ configIniPath: iniPath, clientLogPath: logPath, knownLeagues: leagues }),
    ).toMatchObject({ league: 'Conquerors of Wraeclast', source: 'active-challenge-default' });

    expect(detectActivePoE2League({ knownLeagues: [] })).toEqual({ league: null, source: 'none' });

    // Local PoE 2 Config.ini account_name parser (ignores blank Steam entries & email addresses)
    expect(parseAccountNameFromConfigIni('[LOGIN]\naccount_name=ExileOne#4321\n')).toBe('ExileOne#4321');
    expect(parseAccountNameFromConfigIni('[LOGIN]\naccount_name=\r\ngateway_id=tor\n')).toBeNull();
    expect(parseAccountNameFromConfigIni('[LOGIN]\naccount_name=user@example.com\n')).toBeNull();
    expect(parseAccountNameFromConfigIni('[GRAPHICS]\nwidth=2560\n')).toBeNull();

    fs.writeFileSync(iniPath, '[LOGIN]\naccount_name=StandaloneHero#8888\n', 'utf8');
    expect(detectLocalPoE2AccountName(iniPath)).toBe('StandaloneHero#8888');
    expect(detectLocalPoE2AccountName(path.join(tmpDir, 'missing.ini'))).toBeNull();
    expect(detectLocalPoE2AccountName(null)).toBeNull();

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
