import type { DebugLogLevel, DebugLogScope } from '@poetoolkit/core';

let rendererDebugEnabled = false;

export function setRendererDebugLogging(enabled: boolean): void {
  rendererDebugEnabled = enabled;
}

export function isRendererDebugLoggingEnabled(): boolean {
  return rendererDebugEnabled;
}

/**
 * Sends a structured user/UI action event to the Main Process debug logger.
 * Complete zero-cost no-op when running packaged/portable builds where debug logging is disabled.
 */
export function logUiAction(
  event: string,
  meta?: Record<string, unknown>,
  level: DebugLogLevel = 'info',
  scope: DebugLogScope = 'UI',
): void {
  if (!rendererDebugEnabled) return;
  try {
    window.poetoolkit?.logDebugAction(scope, event, meta, level);
  } catch {
    // Debug logging must never break UI interactions
  }
}
