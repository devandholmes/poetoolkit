/**
 * Core half of the "Session & Zone Timer" tutorial plugin (docs/guide/plugin-development.md).
 *
 * This file is compiled by the docs build (TypeDoc type-checks `docs/examples/`) and unit-tested
 * by `session-tracker.test.ts` in `npm test`, so the tutorial cannot drift from the real API.
 *
 * In the repository the file would live at `packages/core/src/plugins/session-tracker.ts` and
 * import from relative paths (`../version.js`, `./define.js`, `../regex/vendor.js`) instead of
 * the `@poetoolkit/core` package entry point used here.
 */
import { z } from 'zod';
import { definePlugin, isPoE2VendorHubZone, POETOOLKIT_VERSION } from '@poetoolkit/core';

// tutorial:schema:start
/** Configuration schema of the `session-tracker` plugin. Every field has a default. */
export const SessionTrackerConfigSchema = z.object({
  /** Show the live zone timer badge in click-through HUD mode. */
  showHudTimer: z.boolean().default(true),
  /** Do not record time spent in towns and hideouts. */
  ignoreHubZones: z.boolean().default(true),
  /** Maximum number of finished zone runs kept in memory. */
  maxHistoryEntries: z.number().int().min(5).max(200).default(50),
});

/** Validated `session-tracker` configuration. */
export type SessionTrackerConfig = z.infer<typeof SessionTrackerConfigSchema>;

/** Defaults derived from the schema, so the two can never disagree. */
export const DEFAULT_SESSION_TRACKER_CONFIG: SessionTrackerConfig = SessionTrackerConfigSchema.parse({});
// tutorial:schema:end

// tutorial:logic:start
/** One finished visit to a zone. */
export interface ZoneRun {
  zoneName: string;
  startedAtMs: number;
  durationMs: number;
}

/** In-memory tracker state: the zone the player is in and the finished runs, newest first. */
export interface SessionState {
  activeZone: string | null;
  enteredAtMs: number;
  runs: ZoneRun[];
}

/** State before the first `zone-entered` event. */
export const INITIAL_SESSION_STATE: SessionState = { activeZone: null, enteredAtMs: 0, runs: [] };

/**
 * Folds a `zone-entered` event into the session: the zone being left becomes a finished run
 * (unless it is a town/hideout and `ignoreHubZones` is on), and the new zone starts timing.
 *
 * Pure function: no clock, no I/O, trivially unit-testable.
 */
export function recordZoneChange(
  state: SessionState,
  nextZone: string,
  nowMs: number,
  config: SessionTrackerConfig,
): SessionState {
  let runs = state.runs;
  const left = state.activeZone;
  if (left && !(config.ignoreHubZones && isPoE2VendorHubZone(left))) {
    const run: ZoneRun = { zoneName: left, startedAtMs: state.enteredAtMs, durationMs: nowMs - state.enteredAtMs };
    runs = [run, ...runs].slice(0, config.maxHistoryEntries);
  }
  return { activeZone: nextZone, enteredAtMs: nowMs, runs };
}

/** Formats a duration as `mm:ss` (minutes keep counting past 59). */
export function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
// tutorial:logic:end

// tutorial:definition:start
/** The plugin definition: manifest, config contract, and lifecycle hooks. */
export const SESSION_TRACKER_PLUGIN = definePlugin({
  manifest: {
    id: 'session-tracker',
    name: 'Session & Zone Timer',
    shortLabel: 'Session',
    version: POETOOLKIT_VERSION,
    description: 'Times Path of Exile 2 zone runs from Client.txt with a click-through HUD badge.',
    author: 'your-github-handle',
    category: 'utility',
    defaultEnabled: true,
    permissions: ['game-log', 'overlay-hud'],
  },
  configSchema: SessionTrackerConfigSchema,
  defaultConfig: DEFAULT_SESSION_TRACKER_CONFIG,
  onEnable(ctx) {
    ctx.log('info', 'enabled', { showHudTimer: ctx.getConfig().showHudTimer });
    // Soft integration with a built-in plugin: works with or without it.
    if (ctx.isPluginEnabled('regex-builder')) {
      ctx.log('debug', 'regex-builder-detected');
    }
  },
  onDisable(ctx) {
    ctx.log('info', 'disabled');
  },
  onConfigChange(next, prev, ctx) {
    ctx.log('debug', 'config-changed', { from: prev.maxHistoryEntries, to: next.maxHistoryEntries });
  },
});
// tutorial:definition:end
