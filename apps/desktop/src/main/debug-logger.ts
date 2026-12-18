import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import {
  DebugLogger,
  shouldEnableDebugLogging,
  type DebugLogEntry,
  type DebugLogScope,
} from '@poetoolkit/core';

const MAX_LOG_FILE_BYTES = 2 * 1024 * 1024; // 2 MB rolling cap

const SCOPE_COLORS: Record<DebugLogScope, string> = {
  APP: '\x1b[36m', // cyan
  OVERLAY: '\x1b[96m', // bright cyan
  INPUT: '\x1b[35m', // magenta
  IPC: '\x1b[34m', // blue
  PLUGIN: '\x1b[95m', // bright magenta
  UI: '\x1b[32m', // green
  MARKET: '\x1b[33m', // yellow
  STASH: '\x1b[93m', // bright yellow
  SQLITE: '\x1b[90m', // gray
  UPDATER: '\x1b[94m', // bright blue
  GAMELOG: '\x1b[92m', // bright green
  POB: '\x1b[91m', // bright red
};

const LEVEL_COLORS: Record<DebugLogEntry['level'], string> = {
  debug: '\x1b[90m',
  info: '\x1b[37m',
  warn: '\x1b[33m',
  error: '\x1b[31m',
};

const RESET = '\x1b[0m';

export interface DesktopDebugLoggerHandle {
  logger: DebugLogger;
  enabled: boolean;
  logFilePath: string | null;
  close(): void;
}

/**
 * Creates the Electron Main Process debug logger.
 *
 * - Automatically **enabled** during `npm run dev` (unpacked builds, `app.isPackaged === false`).
 * - Automatically **disabled** in installed or portable executables (`app.isPackaged === true`),
 *   unless explicitly enabled with `POETOOLKIT_DEBUG=1` or `--debug` / `--debug-logs`.
 */
export function createDesktopDebugLogger(userDataDir: string): DesktopDebugLoggerHandle {
  const enabled = shouldEnableDebugLogging({
    isPackaged: app.isPackaged,
    envDebug: process.env.POETOOLKIT_DEBUG,
    argv: process.argv,
    isSmokeTest: process.env.POETOOLKIT_SMOKE_TEST === '1',
  });

  const logger = new DebugLogger(enabled, { maxBufferSize: 300 });
  if (!enabled) {
    return { logger, enabled: false, logFilePath: null, close: () => {} };
  }

  let logStream: fs.WriteStream | null = null;
  let logFilePath: string | null = null;

  try {
    const logsDir = path.join(userDataDir, 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    logFilePath = path.join(logsDir, 'dev-debug.log');

    if (fs.existsSync(logFilePath) && fs.statSync(logFilePath).size > MAX_LOG_FILE_BYTES) {
      const prevPath = path.join(logsDir, 'dev-debug.prev.log');
      try {
        fs.renameSync(logFilePath, prevPath);
      } catch {
        fs.truncateSync(logFilePath, 0);
      }
    }

    logStream = fs.createWriteStream(logFilePath, { flags: 'a', encoding: 'utf8' });
    logStream.write(
      `\n========== PoEToolkit session started ${new Date().toISOString()} (v${app.getVersion()}, electron ${process.versions.electron}, packaged=${app.isPackaged}) ==========\n`,
    );
  } catch {
    logStream = null;
    logFilePath = null;
  }

  logger.addSink((entry, formattedLine) => {
    const scopeColor = SCOPE_COLORS[entry.scope] ?? '';
    const levelColor = LEVEL_COLORS[entry.level] ?? '';
    const colorized = formattedLine
      .replace(`[${entry.level.toUpperCase().padEnd(5, ' ')}]`, `${levelColor}[${entry.level.toUpperCase().padEnd(5, ' ')}]${RESET}`)
      .replace(`[${entry.scope.padEnd(7, ' ')}]`, `${scopeColor}[${entry.scope.padEnd(7, ' ')}]${RESET}`);

    if (entry.level === 'error') {
      console.error(colorized);
    } else if (entry.level === 'warn') {
      console.warn(colorized);
    } else {
      console.log(colorized);
    }

    if (logStream && !logStream.destroyed) {
      logStream.write(`${formattedLine}\n`);
    }
  });

  return {
    logger,
    enabled: true,
    logFilePath,
    close: () => {
      if (logStream && !logStream.destroyed) {
        logStream.end();
      }
      logStream = null;
    },
  };
}
