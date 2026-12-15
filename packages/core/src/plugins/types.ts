import type { z } from 'zod';
import type { DebugLogLevel } from '../logging/debug-logger.js';

export type PluginCategory = 'market' | 'search' | 'knowledge' | 'utility';

export type PluginPermission =
  | 'clipboard'
  | 'trade-api'
  | 'wiki-api'
  | 'game-log'
  | 'overlay-hud';

export type PluginLifecycleStatus =
  | 'registered'
  | 'initialized'
  | 'enabled'
  | 'disabled'
  | 'error';

export type BuiltinPluginId = 'price-check' | 'regex-builder' | 'item-lookup';

export type PluginHotkeyAction = 'priceCheck' | 'regexBuilder' | 'itemLookup';

export interface PluginManifest {
  /** Stable kebab-case identifier (e.g. `price-check`, `regex-builder`, `my-custom-plugin`). */
  id: string;
  /** Human-readable display name shown in Settings and navigation. */
  name: string;
  /** Short tab/navigation label. */
  shortLabel: string;
  /** Semver version of this plugin. */
  version: string;
  /** Concise description of what this plugin adds to poetoolkit. */
  description: string;
  /** Plugin author or organization. */
  author: string;
  /** Logical category for grouping plugins in Settings. */
  category: PluginCategory;
  /** Whether the plugin is enabled by default on fresh installs. */
  defaultEnabled: boolean;
  /** Optional default hotkey action owned by this plugin (unregistered automatically when disabled). */
  hotkeyAction?: PluginHotkeyAction;
  /** Optional default accelerator displayed in plugin cards. */
  defaultHotkey?: string;
  /** Optional IDs of other plugins that must be enabled before this plugin can activate. */
  dependencies?: string[];
  /** Explicit runtime capabilities requested by this plugin (transparency & ToS review). */
  permissions?: PluginPermission[];
}

export interface PluginPersistedState {
  enabled: boolean;
  config: Record<string, unknown>;
}

export interface PluginHostContext<TConfig = Record<string, unknown>> {
  readonly pluginId: string;
  getConfig(): TConfig;
  isPluginEnabled(pluginId: string): boolean;
  log(level: DebugLogLevel, event: string, meta?: Record<string, unknown>): void;
}

export interface PluginDefinition<TConfig = Record<string, unknown>> {
  manifest: PluginManifest;
  /** Zod schema validating and normalizing this plugin's isolated configuration. */
  configSchema: z.ZodType<TConfig, z.ZodTypeDef, unknown>;
  /** Default configuration object matching `configSchema`. */
  defaultConfig: TConfig;
  /** Called once during host bootstrap when the plugin is initialized. */
  onInit?(ctx: PluginHostContext<TConfig>): void | Promise<void>;
  /** Called whenever the plugin transitions into the enabled state. */
  onEnable?(ctx: PluginHostContext<TConfig>): void | Promise<void>;
  /** Called whenever the plugin transitions into the disabled state. */
  onDisable?(ctx: PluginHostContext<TConfig>): void | Promise<void>;
  /** Called whenever the plugin's isolated configuration changes. */
  onConfigChange?(
    nextConfig: TConfig,
    prevConfig: TConfig,
    ctx: PluginHostContext<TConfig>,
  ): void | Promise<void>;
  /** Called during graceful host shutdown. */
  onDispose?(ctx: PluginHostContext<TConfig>): void | Promise<void>;
}

export interface PluginRuntimeSnapshot<TConfig = Record<string, unknown>> {
  manifest: PluginManifest;
  status: PluginLifecycleStatus;
  enabled: boolean;
  config: TConfig;
  lastError?: string;
  /** IDs of installed plugins that depend on this plugin. */
  dependentIds: string[];
  /** Dependency IDs currently missing or disabled. */
  missingDependencies: string[];
}
