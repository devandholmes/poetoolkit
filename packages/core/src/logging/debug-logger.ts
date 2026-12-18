/**
 * Structured, secret-redacting dev action logger shared by Main, the plugin registry, and tests.
 *
 * Logging is on in development (`npm run dev`) and off in packaged builds unless opted in with
 * `POETOOLKIT_DEBUG=1` or `--debug`; see {@link shouldEnableDebugLogging}.
 *
 * @module
 */
/** Severity of a dev action log entry. */
export type DebugLogLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * Subsystem tag printed in brackets on every log line (for example `[PLUGIN]`).
 *
 * `PLUGIN` is used by the plugin registry and by `PluginHostContext.log`; renderer code usually
 * logs under `UI` through `window.poetoolkit.logDebugAction`.
 */
export type DebugLogScope =
  | 'APP'
  | 'OVERLAY'
  | 'INPUT'
  | 'IPC'
  | 'PLUGIN'
  | 'UI'
  | 'MARKET'
  | 'STASH'
  | 'SQLITE'
  | 'UPDATER'
  | 'GAMELOG'
  | 'POB';

/** One structured log entry, as stored in the ring buffer and passed to sinks. */
export interface DebugLogEntry {
  /** Epoch milliseconds when the entry was logged. */
  timestampMs: number;
  /** Severity. */
  level: DebugLogLevel;
  /** Subsystem tag. */
  scope: DebugLogScope;
  /** Short event name, for example `plugin:enabled`. */
  event: string;
  /** Sanitized structured context (secrets redacted, long strings truncated). */
  meta?: Record<string, unknown>;
}

/** Receives every entry with its formatted line (console, rolling file, test spy). Exceptions are swallowed. */
export type DebugLogSink = (entry: DebugLogEntry, formattedLine: string) => void;

/** Inputs to {@link shouldEnableDebugLogging}. */
export interface DebugModeOptions {
  /** True when running from an installed or portable packaged Electron executable (`app.isPackaged`). */
  isPackaged: boolean;
  /** Optional `POETOOLKIT_DEBUG` environment variable value. */
  envDebug?: string;
  /** Optional CLI arguments (`process.argv`). */
  argv?: string[];
  /** True when running automated smoke test (`POETOOLKIT_SMOKE_TEST=1`) to keep JSON stdout clean. */
  isSmokeTest?: boolean;
}

const SENSITIVE_KEY_PATTERN = /(cookie|poesessid|authorization|token|password|secret|apikey|api_key)/i;
const MAX_STRING_LEN = 180;
const MAX_ARRAY_LEN = 12;
const MAX_DEPTH = 4;

/**
 * Determines whether detailed debug action logging should be active.
 *
 * Policy:
 * - **Enabled by default** during development (`npm run dev` / unpacked builds, `isPackaged === false`).
 * - **Disabled by default** in installed or portable executables (`isPackaged === true`) unless
 *   explicitly opted in via `POETOOLKIT_DEBUG=1` or `--debug` / `--debug-logs`.
 * - **Suppressed** during automated smoke tests so stdout stays clean JSON (unless `POETOOLKIT_DEBUG=verbose`).
 */
export function shouldEnableDebugLogging(options: DebugModeOptions): boolean {
  const envVal = (options.envDebug ?? '').trim().toLowerCase();
  if (options.isSmokeTest) {
    return envVal === 'verbose';
  }
  if (envVal === '0' || envVal === 'false' || envVal === 'off') {
    return false;
  }
  if (envVal === '1' || envVal === 'true' || envVal === 'on' || envVal === 'verbose') {
    return true;
  }
  const argv = options.argv ?? [];
  if (argv.some((arg) => arg === '--debug' || arg === '--debug-logs')) {
    return true;
  }
  return !options.isPackaged;
}

function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    const clean = value.replace(/\r?\n/g, '\\n');
    return clean.length > MAX_STRING_LEN ? `${clean.slice(0, MAX_STRING_LEN)}…(${clean.length}c)` : clean;
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  if (depth >= MAX_DEPTH) return '[max-depth]';
  if (typeof value === 'object') {
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    if (Array.isArray(value)) {
      const sliced = value.slice(0, MAX_ARRAY_LEN).map((item) => sanitizeValue(item, depth + 1, seen));
      if (value.length > MAX_ARRAY_LEN) {
        sliced.push(`…(+${value.length - MAX_ARRAY_LEN} more)`);
      }
      return sliced;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeValue(v, depth + 1, seen);
      }
    }
    return out;
  }
  return String(value);
}

/**
 * Strips sensitive credential fields, breaks circular refs, and truncates verbose strings
 * so debug logs stay compact, safe, and readable.
 */
export function sanitizeDebugMeta(
  meta: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const sanitized = sanitizeValue(meta, 0, new WeakSet<object>()) as Record<string, unknown>;
  return Object.keys(sanitized).length > 0 ? sanitized : undefined;
}

/**
 * Formats a timestamp as `HH:mm:ss.SSS` (local clock) for quick terminal & file scanning.
 */
export function formatDebugTimestamp(timestampMs: number): string {
  const d = new Date(timestampMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

/**
 * Renders a compact single-line log string:
 * `[22:45:12.348] [INFO ] [OVERLAY] setMousePassthrough {"ignore":false}`
 */
export function formatDebugLogLine(entry: DebugLogEntry): string {
  const ts = formatDebugTimestamp(entry.timestampMs);
  const lvl = entry.level.toUpperCase().padEnd(5, ' ');
  const scope = entry.scope.padEnd(7, ' ');
  const metaSuffix = entry.meta ? ` ${JSON.stringify(entry.meta)}` : '';
  return `[${ts}] [${lvl}] [${scope}] ${entry.event}${metaSuffix}`;
}

/** A logger bound to one scope, returned by {@link DebugLogger.child}. */
export interface ScopedDebugLogger {
  /** Whether the parent logger records anything. */
  readonly enabled: boolean;
  /** Logs at `debug` level. */
  debug(event: string, meta?: Record<string, unknown>): void;
  /** Logs at `info` level. */
  info(event: string, meta?: Record<string, unknown>): void;
  /** Logs at `warn` level. */
  warn(event: string, meta?: Record<string, unknown>): void;
  /** Logs at `error` level. */
  error(event: string, meta?: Record<string, unknown>): void;
}

/**
 * Zero-overhead-when-disabled structured action logger with an in-memory ring buffer.
 */
export class DebugLogger {
  private readonly sinks: DebugLogSink[] = [];
  private readonly buffer: DebugLogEntry[] = [];
  private readonly maxBufferSize: number;

  /**
   * @param enabled - When `false`, every logging call is a no-op.
   * @param options - Ring-buffer size (default 250, minimum 10) and initial sinks.
   */
  constructor(
    public readonly enabled: boolean,
    options?: { maxBufferSize?: number; sinks?: DebugLogSink[] },
  ) {
    this.maxBufferSize = Math.max(10, options?.maxBufferSize ?? 250);
    if (options?.sinks) {
      this.sinks.push(...options.sinks);
    }
  }

  /**
   * Adds an output sink.
   *
   * @param sink - Called for every entry logged while the logger is enabled.
   * @returns A function that removes the sink.
   */
  addSink(sink: DebugLogSink): () => void {
    this.sinks.push(sink);
    return () => {
      const idx = this.sinks.indexOf(sink);
      if (idx >= 0) this.sinks.splice(idx, 1);
    };
  }

  /**
   * Records an entry when the logger is enabled; a no-op (zero allocation) otherwise.
   *
   * `meta` is passed through {@link sanitizeDebugMeta}, so cookies, tokens, `POESESSID`, and
   * passwords never reach a sink.
   *
   * @param level - Severity.
   * @param scope - Subsystem tag.
   * @param event - Short event name.
   * @param meta - Structured context.
   * @param timestampMs - Override the timestamp (tests).
   */
  log(
    level: DebugLogLevel,
    scope: DebugLogScope,
    event: string,
    meta?: Record<string, unknown>,
    timestampMs = Date.now(),
  ): void {
    if (!this.enabled) return;

    const entry: DebugLogEntry = {
      timestampMs,
      level,
      scope,
      event,
      meta: sanitizeDebugMeta(meta),
    };

    this.buffer.push(entry);
    if (this.buffer.length > this.maxBufferSize) {
      this.buffer.shift();
    }

    const formatted = formatDebugLogLine(entry);
    for (const sink of this.sinks) {
      try {
        sink(entry, formatted);
      } catch {
        // Sink errors must never disrupt app execution
      }
    }
  }

  /** Logs at `debug` level. See {@link DebugLogger.log}. */
  debug(scope: DebugLogScope, event: string, meta?: Record<string, unknown>): void {
    this.log('debug', scope, event, meta);
  }

  /** Logs at `info` level. See {@link DebugLogger.log}. */
  info(scope: DebugLogScope, event: string, meta?: Record<string, unknown>): void {
    this.log('info', scope, event, meta);
  }

  /** Logs at `warn` level. See {@link DebugLogger.log}. */
  warn(scope: DebugLogScope, event: string, meta?: Record<string, unknown>): void {
    this.log('warn', scope, event, meta);
  }

  /** Logs at `error` level. See {@link DebugLogger.log}. */
  error(scope: DebugLogScope, event: string, meta?: Record<string, unknown>): void {
    this.log('error', scope, event, meta);
  }

  /**
   * Returns a logger whose methods are bound to one scope.
   *
   * @param scope - Scope for every entry.
   */
  child(scope: DebugLogScope): ScopedDebugLogger {
    return {
      enabled: this.enabled,
      debug: (event, meta) => this.debug(scope, event, meta),
      info: (event, meta) => this.info(scope, event, meta),
      warn: (event, meta) => this.warn(scope, event, meta),
      error: (event, meta) => this.error(scope, event, meta),
    };
  }

  /**
   * Runs `fn`, logging its duration at `info` level on success or `<event>:failed` at `error`
   * level (then rethrowing) on failure. When disabled, simply returns `fn()`.
   *
   * @typeParam T - Result type of `fn`.
   * @param scope - Subsystem tag.
   * @param event - Event name.
   * @param fn - The async work to time.
   * @param meta - Extra context merged with `durationMs`.
   * @returns Whatever `fn` resolves to.
   */
  async timeAsync<T>(
    scope: DebugLogScope,
    event: string,
    fn: () => Promise<T>,
    meta?: Record<string, unknown>,
  ): Promise<T> {
    if (!this.enabled) return fn();
    const startMs = Date.now();
    try {
      const result = await fn();
      this.info(scope, event, { ...meta, durationMs: Date.now() - startMs });
      return result;
    } catch (err) {
      this.error(scope, `${event}:failed`, {
        ...meta,
        durationMs: Date.now() - startMs,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  /**
   * Returns the most recent entries from the in-memory ring buffer (oldest first).
   *
   * @param limit - Maximum number of entries; all buffered entries when omitted.
   */
  getRecentEntries(limit?: number): DebugLogEntry[] {
    if (limit === undefined || limit >= this.buffer.length) {
      return [...this.buffer];
    }
    return this.buffer.slice(Math.max(0, this.buffer.length - limit));
  }
}
