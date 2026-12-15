import { describe, expect, it, vi } from 'vitest';
import {
  DebugLogger,
  formatDebugLogLine,
  sanitizeDebugMeta,
  shouldEnableDebugLogging,
} from './debug-logger.js';

describe('shouldEnableDebugLogging', () => {
  it('enables in dev mode (unpacked), disables in packaged executables by default, and honors overrides', () => {
    // npm run dev (unpacked) -> enabled
    expect(shouldEnableDebugLogging({ isPackaged: false })).toBe(true);

    // Installed / Portable .exe (packaged) -> disabled by default
    expect(shouldEnableDebugLogging({ isPackaged: true })).toBe(false);

    // Explicit opt-in for packaged builds via env var or CLI flag
    expect(shouldEnableDebugLogging({ isPackaged: true, envDebug: '1' })).toBe(true);
    expect(shouldEnableDebugLogging({ isPackaged: true, envDebug: 'true' })).toBe(true);
    expect(shouldEnableDebugLogging({ isPackaged: true, argv: ['app.exe', '--debug'] })).toBe(true);
    expect(shouldEnableDebugLogging({ isPackaged: true, argv: ['app.exe', '--debug-logs'] })).toBe(true);

    // Explicit opt-out even in dev mode
    expect(shouldEnableDebugLogging({ isPackaged: false, envDebug: '0' })).toBe(false);
    expect(shouldEnableDebugLogging({ isPackaged: false, envDebug: 'false' })).toBe(false);

    // Smoke test keeps stdout clean JSON unless verbose forced
    expect(shouldEnableDebugLogging({ isPackaged: false, isSmokeTest: true })).toBe(false);
    expect(shouldEnableDebugLogging({ isPackaged: false, isSmokeTest: true, envDebug: 'verbose' })).toBe(
      true,
    );
  });
});

describe('sanitizeDebugMeta & formatDebugLogLine', () => {
  it('redacts sensitive credentials, truncates long strings, caps arrays, and handles circular objects', () => {
    const circular: Record<string, unknown> = { label: 'node' };
    circular.self = circular;

    const sanitized = sanitizeDebugMeta({
      cookie: 'POESESSID=super-secret',
      authorization: 'Bearer xyz',
      regex: 'a'.repeat(240),
      multiline: 'line1\nline2',
      items: Array.from({ length: 16 }, (_, i) => i),
      err: new Error('boom'),
      circular,
      deep: { a: { b: { c: { d: { e: 'too-deep' } } } } },
      empty: undefined,
      fn: () => {},
    });

    expect(sanitized?.cookie).toBe('[REDACTED]');
    expect(sanitized?.authorization).toBe('[REDACTED]');
    expect(String(sanitized?.regex)).toContain('…(240c)');
    expect(sanitized?.multiline).toBe('line1\\nline2');
    expect((sanitized?.items as unknown[]).length).toBe(13);
    expect(sanitized?.err).toEqual({ name: 'Error', message: 'boom' });
    expect((sanitized?.circular as Record<string, unknown>).self).toBe('[circular]');
    expect(sanitizeDebugMeta({})).toBeUndefined();
    expect(sanitizeDebugMeta(undefined)).toBeUndefined();
  });

  it('formats single-line timestamped log entries consistently', () => {
    const line = formatDebugLogLine({
      timestampMs: new Date(2026, 11, 14, 9, 5, 7, 42).getTime(),
      level: 'info',
      scope: 'OVERLAY',
      event: 'setMode',
      meta: { mode: 'interactive' },
    });
    expect(line).toBe('[09:05:07.042] [INFO ] [OVERLAY] setMode {"mode":"interactive"}');
  });
});

describe('DebugLogger', () => {
  it('is a zero-overhead no-op when disabled and records ring-buffered events when enabled', async () => {
    const disabledSink = vi.fn();
    const disabled = new DebugLogger(false, { sinks: [disabledSink] });
    disabled.info('APP', 'boot');
    disabled.warn('IPC', 'slow');
    disabled.error('UI', 'boom');
    expect(disabledSink).not.toHaveBeenCalled();
    expect(disabled.getRecentEntries()).toEqual([]);
    expect(await disabled.timeAsync('IPC', 'noop', async () => 'ok')).toBe('ok');

    const lines: string[] = [];
    const logger = new DebugLogger(true, { maxBufferSize: 10 });
    const removeSink = logger.addSink((_entry, formatted) => lines.push(formatted));
    // Faulty sink must never crash logger
    logger.addSink(() => {
      throw new Error('sink-failure');
    });

    const child = logger.child('INPUT');
    child.debug('keyDown', { key: 'Ctrl+D' });
    child.info('hotkey', { action: 'priceCheck' });
    child.warn('retry', { attempt: 2 });
    child.error('captureFailed', { reason: 'timeout' });

    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain('[INPUT  ] hotkey {"action":"priceCheck"}');
    expect(logger.getRecentEntries(2)).toHaveLength(2);

    // timeAsync logs duration on success and rethrows after logging on failure
    const val = await logger.timeAsync('MARKET', 'searchTrade2', async () => 123, { league: 'Standard' });
    expect(val).toBe(123);
    await expect(
      logger.timeAsync('MARKET', 'fetchFail', async () => {
        throw new Error('HTTP 503');
      }),
    ).rejects.toThrow('HTTP 503');

    // Ring buffer caps at maxBufferSize (10)
    for (let i = 0; i < 15; i += 1) {
      logger.debug('UI', `click_${i}`);
    }
    expect(logger.getRecentEntries()).toHaveLength(10);

    removeSink();
  });
});
