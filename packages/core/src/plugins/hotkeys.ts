/**
 * Derives hotkey bindings from plugin manifests, so the host never hard-codes which plugin
 * owns which hotkey.
 *
 * @module
 */
import type { HostHotkeyAction, HotkeyAction, HotkeyConfig } from '../modules/manifest.js';
import type { PluginManifest } from './types.js';

/**
 * Hotkey actions that belong to the host shell rather than to a plugin. They are always
 * registered, whatever plugins are enabled.
 */
export const HOST_HOTKEY_ACTIONS: readonly HostHotkeyAction[] = ['toggleOverlayMode', 'openSettings'];

/**
 * Minimal shape accepted by the helpers in this module: anything with a manifest and,
 * optionally, a live `enabled` flag. Both {@link PluginDefinition} and
 * {@link PluginRuntimeSnapshot} satisfy it.
 */
export interface PluginHotkeyOwner {
  /** The plugin's manifest; `id`, `hotkeyAction`, and optional `secondaryHotkeys` are read. */
  readonly manifest: Pick<PluginManifest, 'id' | 'hotkeyAction' | 'secondaryHotkeys'>;
  /** Live enabled state. When absent the plugin is treated as enabled. */
  readonly enabled?: boolean;
}

/** One accelerator the host should register, as produced by {@link resolveHotkeyBindings}. */
export interface ResolvedHotkeyBinding {
  /** Logical action dispatched when the accelerator fires. */
  action: HotkeyAction;
  /** Electron accelerator string from `AppSettings.hotkeys`, for example `Ctrl+D`. */
  accelerator: string;
  /** ID of the plugin that owns the action; absent for host actions. */
  pluginId?: string;
}

/**
 * Finds the plugin that declares `action` as its {@link PluginManifest.hotkeyAction}.
 *
 * @typeParam T - Plugin shape (definition or snapshot).
 * @param plugins - Plugins to search, in priority order.
 * @param action - Hotkey action to look up.
 * @returns The first plugin owning the action, or `undefined` for host actions and unowned
 *   actions.
 */
export function findPluginByHotkeyAction<T extends PluginHotkeyOwner>(
  plugins: Iterable<T>,
  action: HotkeyAction,
): T | undefined {
  for (const plugin of plugins) {
    if (plugin.manifest.hotkeyAction === action) return plugin;
    if (plugin.manifest.secondaryHotkeys?.some((h) => h.action === action)) return plugin;
  }
  return undefined;
}

/**
 * Computes the accelerators the host should register right now.
 *
 * Every enabled plugin that declares a `hotkeyAction` contributes one binding (in the order
 * given), followed by the always-on {@link HOST_HOTKEY_ACTIONS}. Disabled plugins contribute
 * nothing, which is how disabling a plugin unregisters its hotkey.
 *
 * @param hotkeys - The user's accelerator map, `AppSettings.hotkeys`.
 * @param plugins - Registered plugins with their live enabled state.
 * @returns Bindings ready to hand to `IInputHookAdapter.setBindings`.
 *
 * @example
 * ```ts
 * const bindings = resolveHotkeyBindings(settings.hotkeys, registry.listSnapshots());
 * // [{ action: 'priceCheck', accelerator: 'Ctrl+D', pluginId: 'price-check' }, ...,
 * //  { action: 'toggleOverlayMode', accelerator: 'Shift+F9' },
 * //  { action: 'openSettings', accelerator: 'Shift+F10' }]
 * ```
 */
export function resolveHotkeyBindings(
  hotkeys: HotkeyConfig,
  plugins: Iterable<PluginHotkeyOwner>,
): ResolvedHotkeyBinding[] {
  const bindings: ResolvedHotkeyBinding[] = [];
  for (const plugin of plugins) {
    if (plugin.enabled === false) continue;
    const action = plugin.manifest.hotkeyAction;
    if (action) {
      bindings.push({ action, accelerator: hotkeys[action], pluginId: plugin.manifest.id });
    }
    for (const extra of plugin.manifest.secondaryHotkeys ?? []) {
      bindings.push({
        action: extra.action,
        accelerator: hotkeys[extra.action],
        pluginId: plugin.manifest.id,
      });
    }
  }
  for (const action of HOST_HOTKEY_ACTIONS) {
    bindings.push({ action, accelerator: hotkeys[action] });
  }
  return bindings;
}
