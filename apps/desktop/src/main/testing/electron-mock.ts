/**
 * In-memory stand-in for the `electron` module in Main-process unit tests. Use it with
 * `vi.mock('electron', () => import('<relative path>/testing/electron-mock.js'))`, then drive IPC
 * handlers through {@link invokeIpc}. Test-only: never imported by the app.
 *
 * @module
 */
import { vi } from 'vitest';

/** Any IPC handler or listener. */
export type AnyHandler = (...args: any[]) => unknown;

function anyMock() {
  return vi.fn<(...args: any[]) => any>();
}

/** Handlers registered with `ipcMain.handle`, by channel. */
export const ipcHandlers = new Map<string, AnyHandler>();
/** Listeners registered with `ipcMain.on`, by channel. */
export const ipcListeners = new Map<string, AnyHandler>();

/** Mock of `electron.ipcMain` that records registrations. */
export const ipcMain = {
  handle: vi.fn((channel: string, handler: AnyHandler) => {
    ipcHandlers.set(channel, handler);
  }),
  on: vi.fn((channel: string, listener: AnyHandler) => {
    ipcListeners.set(channel, listener);
  }),
};

/** Mock of `electron.clipboard`. */
export const clipboard = { writeText: vi.fn(async () => {}), readText: vi.fn(async () => '') };
/** Mock of `electron.dialog`. */
export const dialog = { showOpenDialog: anyMock(), showSaveDialog: anyMock() };
/** Mock of `electron.shell`. */
export const shell = { openExternal: anyMock() };
/** Mock of `electron.app` (unpackaged). */
export const app = {
  quit: anyMock(),
  exit: anyMock(),
  isPackaged: false,
  getVersion: vi.fn(() => '0.0.0-test'),
  getAppPath: vi.fn(() => '/nonexistent-app'),
};
/** Mock of `electron.screen`; the cursor sits at (150, 130). */
export const screen = { getCursorScreenPoint: vi.fn(() => ({ x: 150, y: 130 })) };
/** Mock of `electron.Menu`; `buildFromTemplate` returns `{ template }`. */
export const Menu = { buildFromTemplate: vi.fn((template: unknown[]) => ({ template })) };
/** Mock of `electron.nativeImage`; no icon file is ever found. */
export const nativeImage = {
  createFromPath: vi.fn(() => ({ isEmpty: () => true })),
  createFromDataURL: vi.fn(() => ({ resize: () => ({}) })),
};
/** Mock of `electron.net`. */
export const net = { fetch: anyMock() };

/** Mock of `electron.Tray` that keeps the last context menu. */
export class Tray {
  /** Last menu passed to `setContextMenu`. */
  menu: unknown = null;
  /** Mocked `setToolTip`. */
  setToolTip = anyMock();
  /** Mocked `on`. */
  on = anyMock();
  /** Mocked `destroy`. */
  destroy = anyMock();
  /**
   * Records the menu.
   *
   * @param menu - The built menu.
   */
  setContextMenu(menu: unknown): void {
    this.menu = menu;
  }
}

/** Placeholder for `electron.BrowserWindow` (not constructed in unit tests). */
export class BrowserWindow {}

/**
 * Calls the handler registered for `channel`, as `ipcRenderer.invoke` would.
 *
 * @param channel - IPC channel.
 * @param args - Arguments after the IPC event.
 * @returns The handler's result.
 */
export async function invokeIpc<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  const handler = ipcHandlers.get(channel);
  if (!handler) throw new Error(`No IPC handler registered for ${channel}`);
  return (await handler({}, ...args)) as T;
}

/** Forgets every registered handler and clears every mock's calls. */
export function resetElectronMock(): void {
  ipcHandlers.clear();
  ipcListeners.clear();
  vi.clearAllMocks();
}
