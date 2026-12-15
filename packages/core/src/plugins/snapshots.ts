/**
 * Typed reads from plugin snapshots, for hosts that hold snapshots rather than a registry (the
 * renderer store).
 *
 * @module
 */
import type { PluginDefinition, PluginRuntimeSnapshot } from './types.js';

/**
 * Returns a plugin's current config from a list of snapshots, typed by its definition, or the
 * definition's `defaultConfig` when the plugin is not in the list (for example before the
 * renderer's first IPC round-trip). The plugin's enabled state is not checked.
 *
 * The returned object is the snapshot's own config (or the default) and is stable until the
 * snapshots change, so it is safe to return from a store selector. Do not mutate it.
 *
 * @typeParam TConfig - The plugin's configuration type.
 * @param snapshots - Snapshots to search, for example `useToolkitStore().plugins`.
 * @param definition - The plugin's definition (its `manifest.id` and `defaultConfig` are read).
 * @returns The live or default config.
 *
 * @example
 * ```ts
 * const cfg = selectPluginConfig(plugins, REGEX_SEARCH_PLUGIN);
 * if (cfg.autoShowTownPresetBar) showQuickBar();
 * ```
 */
export function selectPluginConfig<TConfig>(
  snapshots: Iterable<Pick<PluginRuntimeSnapshot<unknown>, 'manifest' | 'config'>>,
  definition: Pick<PluginDefinition<TConfig>, 'manifest' | 'defaultConfig'>,
): TConfig {
  for (const snapshot of snapshots) {
    if (snapshot.manifest.id === definition.manifest.id) return snapshot.config as TConfig;
  }
  return definition.defaultConfig;
}
