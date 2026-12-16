/**
 * Resolves which plugin a `Client.txt` event opens, from the plugins' manifests and configs, so
 * the host never hard-codes plugin reactions to game events.
 *
 * @module
 */
import type { PluginAutoOpenEventType, PluginAutoOpenTrigger, PluginManifest } from './types.js';

/**
 * Minimal shape accepted by {@link findAutoOpenTrigger}: a manifest plus, optionally, the live
 * enabled state and config. {@link PluginRuntimeSnapshot} satisfies it.
 */
export interface PluginAutoOpenOwner {
  /** The plugin's manifest; only `id`, `hotkeyAction`, and `autoOpenTriggers` are read. */
  readonly manifest: Pick<PluginManifest, 'id' | 'hotkeyAction' | 'autoOpenTriggers'>;
  /** Live enabled state. When absent the plugin is treated as enabled. */
  readonly enabled?: boolean;
  /** Live config, used for {@link PluginAutoOpenTrigger.configToggle}. */
  readonly config?: Readonly<Record<string, unknown>>;
}

/** A plugin whose trigger matched, as returned by {@link findAutoOpenTrigger}. */
export interface AutoOpenMatch<T extends PluginAutoOpenOwner> {
  /** The plugin to open. */
  plugin: T;
  /** The trigger that matched. */
  trigger: PluginAutoOpenTrigger;
}

/**
 * Finds the first enabled plugin (in the order given) with a trigger for `eventType` whose
 * `configToggle`, if set, is `true` in the plugin's config. Plugins without a `hotkeyAction`
 * are skipped, because the host opens the panel through that action.
 *
 * The host still checks the overlay state (attached, `hud-passthrough`) before opening.
 *
 * @typeParam T - Plugin shape (normally {@link PluginRuntimeSnapshot}).
 * @param plugins - Registered plugins with their live state, in priority order.
 * @param eventType - The `type` of the `Client.txt` event that occurred.
 * @returns The plugin and trigger to act on, or `undefined` when no plugin reacts.
 *
 * @example
 * ```ts
 * const match = findAutoOpenTrigger(registry.listSnapshots(), 'vendor-interaction');
 * // { plugin: <regex-builder snapshot>, trigger: { gameLogEvent: 'vendor-interaction', ... } }
 * ```
 */
export function findAutoOpenTrigger<T extends PluginAutoOpenOwner>(
  plugins: Iterable<T>,
  eventType: string,
): AutoOpenMatch<T> | undefined {
  for (const plugin of plugins) {
    if (plugin.enabled === false || !plugin.manifest.hotkeyAction) continue;
    for (const trigger of plugin.manifest.autoOpenTriggers ?? []) {
      if (trigger.gameLogEvent !== (eventType as PluginAutoOpenEventType)) continue;
      if (trigger.configToggle && plugin.config?.[trigger.configToggle] !== true) continue;
      return { plugin, trigger };
    }
  }
  return undefined;
}
