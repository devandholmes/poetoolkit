import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { runSmokeTest } from './diagnostics.js';
import { registerPluginHandlers } from './ipc/plugins.js';
import { registerAddonHandlers } from './ipc/addons.js';
import { app, ipcHandlers, invokeIpc, resetElectronMock } from './testing/electron-mock.js';
import { createTestContext } from './testing/fake-context.js';

vi.mock('electron', () => import('./testing/electron-mock.js'));

it.each([true, false])('checks the startup probe against IPC with addon bridge present = %s', async present => {
  resetElectronMock();
  const t = await createTestContext();
  try {
    registerPluginHandlers(t.ctx);
    registerAddonHandlers(t.ctx);
    const sender = t.window.webContents;
    const senderFrame = {
      url: process.env.ELECTRON_RENDERER_URL || pathToFileURL(join(__dirname, 'renderer/index.html')).href,
    };
    const api = {
      listPlugins: () => invokeIpc('plugins:list'),
      setPluginEnabled: (id: string, value: boolean) => invokeIpc('plugins:setEnabled', id, value),
      updatePluginConfig: (id: string, value: unknown) => invokeIpc('plugins:updateConfig', id, value),
      resetPluginConfig: (id: string) => invokeIpc('plugins:resetConfig', id),
      addons: present ? (cmd: unknown) => ipcHandlers.get('addons:request')!({ sender, senderFrame }, cmd) : undefined,
    };
    const cleanup = vi.fn();
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    Object.assign(sender, {
      mainFrame: senderFrame,
      on: vi.fn(),
      once: (_event: string, loaded: () => void) => loaded(),
      // Only the fixed smoke script from diagnostics.ts runs here.
      executeJavaScript: (source: string) => runInNewContext(source, { window: { poetoolkit: api } }),
    });
    vi.useFakeTimers();
    runSmokeTest(t.ctx, t.ctx.getMainWindow()!, cleanup);
    await vi.advanceTimersByTimeAsync(700);
    const report = JSON.parse(output.mock.calls.at(-1)![0]);
    expect(report.smokeTest, report.pluginE2E.detail).toBe(present ? 'PASS' : 'FAIL');
    expect(cleanup).toHaveBeenCalledOnce();
    expect(app.exit).toHaveBeenCalledWith(present ? 0 : 1);
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
    t.cleanup();
  }
});
