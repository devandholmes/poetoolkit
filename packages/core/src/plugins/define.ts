/**
 * Authoring helpers for plugin definitions.
 *
 * @module
 */
import type { PluginDefinition } from './types.js';

/**
 * Declares a plugin with full type inference.
 *
 * This is an identity function: it returns `definition` unchanged. Its value is purely at
 * compile time: `TConfig` is inferred from `configSchema`, so `defaultConfig`, `getConfig()`,
 * and the `onConfigChange` arguments are all checked against the schema without writing the
 * config type by hand.
 *
 * @typeParam TConfig - Inferred from `configSchema`.
 * @param definition - The plugin's manifest, config contract, and lifecycle hooks.
 * @returns The same definition, typed as `PluginDefinition<TConfig>`.
 *
 * @example
 * ```ts
 * import { z } from 'zod';
 * import { definePlugin, POETOOLKIT_VERSION } from '@poetoolkit/core';
 *
 * export const SessionTrackerConfigSchema = z.object({
 *   // Show the live zone timer in click-through HUD mode.
 *   showHudTimer: z.boolean().default(true),
 * });
 *
 * export const SESSION_TRACKER_PLUGIN = definePlugin({
 *   manifest: {
 *     id: 'session-tracker',
 *     name: 'Session & Zone Timer',
 *     shortLabel: 'Session',
 *     version: POETOOLKIT_VERSION,
 *     description: 'Tracks zone run durations from Client.txt.',
 *     author: 'your-github-handle',
 *     category: 'utility',
 *     defaultEnabled: true,
 *     permissions: ['game-log', 'overlay-hud'],
 *   },
 *   configSchema: SessionTrackerConfigSchema,
 *   defaultConfig: SessionTrackerConfigSchema.parse({}),
 *   onEnable(ctx) {
 *     ctx.log('info', 'enabled', { showHudTimer: ctx.getConfig().showHudTimer });
 *   },
 * });
 * ```
 */
export function definePlugin<TConfig>(definition: PluginDefinition<TConfig>): PluginDefinition<TConfig> {
  return definition;
}
