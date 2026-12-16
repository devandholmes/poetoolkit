/**
 * The `handleIpc` wrapper every Main-process IPC handler is registered with.
 *
 * @module
 */
import { ipcMain } from 'electron';
import type { MainContext } from '../context.js';

/**
 * Registers an `ipcMain.handle` handler for one renderer-to-Main channel.
 *
 * @typeParam TArgs - The channel's argument tuple, after the IPC event.
 * @typeParam TResult - The resolved result.
 * @param channel - Channel name, `<area>:<verb>`; must match `ipc-contract.ts` and the preload.
 * @param handler - Async handler. Treat every argument as untrusted input.
 * @param summarizeArgs - Optional: builds the log metadata for a call (never include secrets).
 */
export type HandleIpc = <TArgs extends unknown[], TResult>(
  channel: string,
  handler: (ev: Electron.IpcMainInvokeEvent, ...args: TArgs) => Promise<TResult>,
  summarizeArgs?: (...args: TArgs) => Record<string, unknown> | undefined,
) => void;

/** Channels whose successful calls are not logged; they fire continuously (errors still are). */
const QUIET_CHANNELS: ReadonlySet<string> = new Set([
  'overlay:setMousePassthrough',
  'storage:saveUiDraft',
]);

/**
 * Creates the `handleIpc` function for a host context.
 *
 * When debug logging is enabled, the handler is wrapped with execution timing and error logging
 * under the `[IPC]` scope. When it is disabled (packaged builds), the raw handler is registered
 * with zero overhead. The choice is made at registration time.
 *
 * @param ctx - Provides the dev logger.
 * @returns A {@link HandleIpc} bound to `ctx`.
 */
export function createHandleIpc(ctx: Pick<MainContext, 'debug' | 'log'>): HandleIpc {
  return function handleIpc<TArgs extends unknown[], TResult>(
    channel: string,
    handler: (ev: Electron.IpcMainInvokeEvent, ...args: TArgs) => Promise<TResult>,
    summarizeArgs?: (...args: TArgs) => Record<string, unknown> | undefined,
  ): void {
    if (!ctx.debug.enabled) {
      ipcMain.handle(channel, handler as Parameters<typeof ipcMain.handle>[1]);
      return;
    }

    ipcMain.handle(channel, async (ev, ...rawArgs) => {
      const args = rawArgs as TArgs;
      const startMs = Date.now();
      const argMeta = summarizeArgs ? summarizeArgs(...args) : undefined;
      try {
        const result = await handler(ev, ...args);
        // Skip noisy passthrough/draft heartbeat logs unless erroring (overlay adapter already logs them cleanly)
        if (!QUIET_CHANNELS.has(channel)) {
          ctx.log('debug', 'IPC', channel, {
            ...argMeta,
            durationMs: Date.now() - startMs,
          });
        }
        return result;
      } catch (err) {
        ctx.log('error', 'IPC', `${channel}:error`, {
          ...argMeta,
          durationMs: Date.now() - startMs,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
    });
  };
}
