import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ipcHandlers, ipcMain, invokeIpc, resetElectronMock } from '../testing/electron-mock.js';
import { createHandleIpc } from './handle-ipc.js';

vi.mock('electron', () => import('../testing/electron-mock.js'));

function contextWith(enabled: boolean) {
  return { debug: { enabled } as never, log: vi.fn() };
}

describe('createHandleIpc', () => {
  beforeEach(() => resetElectronMock());

  it('registers the raw handler when debug logging is off', async () => {
    const ctx = contextWith(false);
    const handler = vi.fn(async (_ev: unknown, n: number) => n * 2);
    createHandleIpc(ctx)('math:double', handler);
    expect(ipcMain.handle).toHaveBeenCalledWith('math:double', handler);
    expect(await invokeIpc('math:double', 21)).toBe(42);
    expect(ctx.log).not.toHaveBeenCalled();
  });

  it('logs timing and summarized arguments when debug logging is on', async () => {
    const ctx = contextWith(true);
    createHandleIpc(ctx)(
      'math:double',
      async (_ev, n: number) => n * 2,
      (n) => ({ n }),
    );
    expect(ipcHandlers.get('math:double')).toBeTypeOf('function');
    expect(await invokeIpc('math:double', 4)).toBe(8);
    expect(ctx.log).toHaveBeenCalledWith(
      'debug',
      'IPC',
      'math:double',
      expect.objectContaining({ n: 4, durationMs: expect.any(Number) }),
    );
  });

  it('does not log successful heartbeat channels, but logs and rethrows errors', async () => {
    const ctx = contextWith(true);
    const handleIpc = createHandleIpc(ctx);
    handleIpc('storage:saveUiDraft', async () => undefined);
    handleIpc('overlay:setMousePassthrough', async () => {
      throw new Error('boom');
    });

    await invokeIpc('storage:saveUiDraft');
    expect(ctx.log).not.toHaveBeenCalled();

    await expect(invokeIpc('overlay:setMousePassthrough')).rejects.toThrow('boom');
    expect(ctx.log).toHaveBeenCalledWith(
      'error',
      'IPC',
      'overlay:setMousePassthrough:error',
      expect.objectContaining({ error: 'boom' }),
    );
  });
});
