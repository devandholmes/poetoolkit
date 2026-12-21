/**
 * Contracts every PoEToolkit plugin implements and every host consumes.
 *
 * A plugin is a {@link PluginDefinition}: a static {@link PluginManifest}, a Zod
 * `configSchema` with matching `defaultConfig`, and optional lifecycle hooks. The
 * {@link PluginRegistry} owns plugins at runtime and publishes immutable
 * {@link PluginRuntimeSnapshot}s that the Electron Main process forwards to the renderer.
 *
 * Everything in this module is type-only and free of Electron/Node imports.
 *
 * @module
 */
import type { z } from 'zod';
import type { DebugLogLevel } from '../logging/debug-logger.js';
import type { HostHotkeyAction, HotkeyAction } from '../modules/manifest.js';
import type { PluginErrorCode } from './errors.js';

/** Logical grouping badge shown on the plugin's card in Settings → General & Plugins. */
export type PluginCategory = 'market' | 'search' | 'knowledge' | 'utility';

/**
 * Runtime capability a plugin declares in {@link PluginManifest.permissions}.
 *
 * Permissions are displayed to users for transparency and Terms-of-Service review; they are
 * not an enforcement mechanism.
 *
 * - `clipboard` — reads or writes the system clipboard (item capture, regex paste).
 * - `trade-api` — calls the official GGG Trade2 / public stash APIs.
 * - `wiki-api` — calls the poe2wiki.net MediaWiki API.
 * - `game-log` — consumes `Client.txt` events (zone changes, NPC dialogue, whispers, level-ups).
 * - `overlay-hud` — renders click-through widgets over the game in HUD mode.
 * - `pob-runtime` — runs upstream `PathOfBuilding-PoE2` Lua math & `TreeData` in an isolated worker and checks GitHub/`pobb.in`.
 */
export type PluginPermission =
  | 'clipboard'
  | 'trade-api'
  | 'wiki-api'
  | 'game-log'
  | 'overlay-hud'
  | 'pob-runtime';

/**
 * Lifecycle state of a registered plugin.
 *
 * ```text
 * registered ──initializeAll──▶ initialized ──▶ enabled ⇄ disabled
 *      │                              │             │
 *      └──── onInit throws ──▶ error ◀┴── hook throws┘
 * ```
 *
 * - `registered` — accepted by {@link PluginRegistry.register}, not yet initialized.
 * - `initialized` — `onInit` succeeded; transient state before enable/disable is decided.
 * - `enabled` — active: hotkeys, panels, Settings tab, and HUD widgets are mounted.
 * - `disabled` — inactive by user choice or because a dependency is missing.
 * - `error` — a lifecycle hook threw; the plugin is isolated and treated as disabled.
 */
export type PluginLifecycleStatus = 'registered' | 'initialized' | 'enabled' | 'disabled' | 'error';

/**
 * IDs of the plugins that ship with PoEToolkit.
 *
 * This union is the single source of truth for built-in plugin identity: overlay panel IDs
 * ({@link OverlayPanelId}), navigation tab IDs ({@link ToolModuleId}), and the per-panel layout
 * tables ({@link DEFAULT_PANEL_LAYOUTS}, {@link PANEL_SIZE_LIMITS}) are all derived from it, so
 * adding an ID here makes the compiler point at every table that needs an entry.
 */
export type BuiltinPluginId = 'price-check' | 'regex-builder' | 'item-lookup' | 'pob' | 'community-addons';

/**
 * Additional rebindable hotkey owned by a plugin besides its primary
 * {@link PluginManifest.hotkeyAction} (for example a dedicated overlay toggle).
 */
export interface PluginSecondaryHotkey {
  /** Logical action key in {@link HotkeyConfigSchema}. */
  action: PluginHotkeyAction;
  /** Default accelerator; must match {@link HotkeyConfigSchema}. */
  defaultHotkey: string;
  /** Label shown in Settings → Hotkeys. */
  label: string;
  /** Optional label shown in the system-tray menu (omitted from tray when absent). */
  trayLabel?: string;
  /**
   * When `true`, the hotkey toggles the plugin's full-viewport overlay surface (the renderer
   * descriptor's `FullViewportOverlayComponent`) instead of opening its panel.
   */
  opensFullViewportOverlay?: boolean;
}

/**
 * Hotkey action a plugin may own via {@link PluginManifest.hotkeyAction}.
 *
 * Derived from the keys of {@link HotkeyConfigSchema} minus the host-owned actions
 * ({@link HostHotkeyAction}), so adding a rebindable hotkey only requires adding its default to
 * the settings schema.
 */
export type PluginHotkeyAction = Exclude<HotkeyAction, HostHotkeyAction>;

/**
 * Static, serializable description of a plugin.
 *
 * The manifest is sent to the renderer verbatim inside every {@link PluginRuntimeSnapshot},
 * so it must contain only JSON-compatible values.
 */
export interface PluginManifest {
  /**
   * Stable kebab-case identifier matching `/^[a-z0-9][a-z0-9-]{1,48}$/`
   * (for example `price-check` or `session-tracker`).
   *
   * Used as the persistence key in `AppSettings.plugins`, the IPC address for
   * enable/config calls, and the `id` of the matching renderer descriptor. Never change it
   * after release or users lose their saved settings.
   */
  id: string;
  /** Human-readable display name shown in Settings and in error boundaries. */
  name: string;
  /** Concise label for navigation tabs. */
  shortLabel: string;
  /** Semver version of the plugin. Built-in plugins use {@link POETOOLKIT_VERSION}. */
  version: string;
  /** One-sentence summary shown on the plugin card in Settings → General & Plugins. */
  description: string;
  /** Author or organization name. */
  author: string;
  /** Grouping badge shown on the plugin card. */
  category: PluginCategory;
  /** Whether the plugin starts enabled on a fresh install (no persisted state yet). */
  defaultEnabled: boolean;
  /**
   * Rebindable hotkey owned by this plugin.
   *
   * The host registers the accelerator from `AppSettings.hotkeys[hotkeyAction]` only while
   * the plugin is enabled and unregisters it as soon as the plugin is disabled.
   */
  hotkeyAction?: PluginHotkeyAction;
  /**
   * Default accelerator shown on the plugin card (for example `Ctrl+D`).
   *
   * Must equal the default of `hotkeyAction` in {@link HotkeyConfigSchema}; a unit test
   * enforces this for built-in plugins.
   */
  defaultHotkey?: string;
  /**
   * Label of the plugin's entry in the system-tray menu. Clicking it does the same as pressing
   * the plugin's hotkey, so the entry exists only when `hotkeyAction` is set, and is greyed out
   * while the plugin is disabled. Defaults to {@link PluginManifest.name}.
   */
  trayLabel?: string;
  /**
   * Optional additional rebindable hotkeys owned by this plugin (unregistered automatically
   * whenever the plugin is disabled).
   */
  secondaryHotkeys?: PluginSecondaryHotkey[];
  /**
   * `Client.txt` events that open this plugin's panel over the game automatically, as its hotkey
   * would. Requires `hotkeyAction`. See {@link PluginAutoOpenTrigger} for when a trigger fires.
   */
  autoOpenTriggers?: PluginAutoOpenTrigger[];
  /**
   * IDs of plugins that must be enabled before this plugin can be enabled.
   *
   * Dependencies are initialized first; disabling a dependency cascade-disables this plugin.
   * Cycles are rejected with `CIRCULAR_DEPENDENCY`.
   */
  dependencies?: string[];
  /** Capabilities the plugin uses, displayed to users for transparency. */
  permissions?: PluginPermission[];
}

/**
 * `Client.txt` event types a {@link PluginAutoOpenTrigger} can react to (the `type` of a
 * `GameLogEvent` from `@poetoolkit/native-os`).
 */
export type PluginAutoOpenEventType = 'zone-entered' | 'vendor-interaction' | 'whisper' | 'level-up';

/**
 * Declares that a `Client.txt` event opens the plugin's panel, listed in
 * {@link PluginManifest.autoOpenTriggers}.
 *
 * The host fires a trigger only while the plugin is enabled, its `configToggle` (if any) is
 * `true`, and the overlay is attached to the game in click-through `hud-passthrough` mode, so
 * it never steals focus from an open panel or the Companion window. It then opens the panel
 * exactly like the plugin's hotkey, with `panelParams` added to the `event:hotkeyTriggered`
 * payload. {@link findAutoOpenTrigger} implements the plugin-side checks.
 */
export interface PluginAutoOpenTrigger {
  /** Event type that opens the panel. */
  gameLogEvent: PluginAutoOpenEventType;
  /**
   * Name of a boolean field of the plugin's config that lets users switch the trigger off. The
   * trigger fires only while that field is `true`. Omit to always fire.
   */
  configToggle?: string;
  /**
   * Extra fields for the `event:hotkeyTriggered` payload, read by the plugin's panel (the regex
   * builder reads `preferredRegexTarget`). They never override `action` or `activeModule`.
   */
  panelParams?: Readonly<Record<string, string>>;
}

/**
 * Per-plugin state persisted in `AppSettings.plugins[pluginId]` (SQLite `kv_state` and the
 * `settings.json` mirror).
 */
export interface PluginPersistedState {
  /** Whether the user left the plugin enabled. */
  enabled: boolean;
  /** Last validated configuration object; re-validated through `configSchema` on startup. */
  config: Record<string, unknown>;
}

/**
 * Capabilities the registry hands to every lifecycle hook.
 *
 * A fresh context is created for each hook call; do not cache it across calls.
 *
 * @typeParam TConfig - The plugin's configuration type, inferred from its `configSchema`.
 */
export interface PluginHostContext<TConfig = Record<string, unknown>> {
  /** ID of the plugin this context belongs to. */
  readonly pluginId: string;
  /**
   * Returns the plugin's current, schema-validated configuration.
   *
   * @returns The live config object. Treat it as read-only; change config through
   *   {@link PluginRegistry.updatePluginConfig}.
   */
  getConfig(): TConfig;
  /**
   * Checks whether another plugin is currently enabled (useful for optional integrations).
   *
   * @param pluginId - ID of the plugin to check.
   * @returns `true` when that plugin is registered and enabled.
   */
  isPluginEnabled(pluginId: string): boolean;
  /**
   * Emits a structured dev-mode log line in the `[PLUGIN]` scope as
   * `plugin:<pluginId>:<event>`.
   *
   * Secrets in `meta` (cookies, tokens, `POESESSID`, passwords) are redacted automatically.
   *
   * @param level - Severity of the entry.
   * @param event - Short kebab- or camel-case event name, for example `enabled`.
   * @param meta - Optional structured context.
   */
  log(level: DebugLogLevel, event: string, meta?: Record<string, unknown>): void;
}

/**
 * Complete definition of a plugin: manifest, configuration contract, and lifecycle hooks.
 *
 * Create definitions with {@link definePlugin} so `TConfig` is inferred from the schema, then
 * register them with {@link PluginRegistry.register} (built-ins go in {@link BUILTIN_PLUGINS}).
 *
 * Hooks may be synchronous or async. The registry awaits them in dependency order and isolates
 * failures: a hook that throws never crashes the host; the plugin moves to the `error` status
 * and the failure is recorded as `HOOK_FAILED` on its snapshot.
 *
 * @typeParam TConfig - The plugin's configuration type, normally `z.infer<typeof Schema>`.
 */
export interface PluginDefinition<TConfig = Record<string, unknown>> {
  /** Static identity and presentation metadata. */
  manifest: PluginManifest;
  /**
   * Zod schema that validates, coerces, and fills defaults for this plugin's isolated config.
   *
   * Every persisted config and every patch from the renderer is merged and parsed through it.
   * Give every field a `.default()` so older saved configs stay valid when fields are added.
   */
  configSchema: z.ZodType<TConfig, unknown>;
  /** Default configuration; must pass `configSchema` (checked by `register`). */
  defaultConfig: TConfig;

  /**
   * Called once during {@link PluginRegistry.initializeAll}, in dependency order, before the
   * plugin is enabled. Throwing marks the plugin `error` and skips enabling it.
   *
   * @param ctx - Host capabilities for this plugin.
   */
  onInit?(ctx: PluginHostContext<TConfig>): void | Promise<void>;
  /**
   * Called each time the plugin transitions into `enabled` (at startup and on user toggle).
   * Throwing leaves the plugin disabled with status `error`.
   *
   * @param ctx - Host capabilities for this plugin.
   */
  onEnable?(ctx: PluginHostContext<TConfig>): void | Promise<void>;
  /**
   * Called each time the plugin leaves `enabled`: on user toggle, when a dependency is
   * disabled (cascade), and before `onDispose` at shutdown. Release timers and subscriptions here.
   *
   * @param ctx - Host capabilities for this plugin.
   */
  onDisable?(ctx: PluginHostContext<TConfig>): void | Promise<void>;
  /**
   * Called after {@link PluginRegistry.updatePluginConfig} or
   * {@link PluginRegistry.resetPluginConfig} has validated and stored a new config.
   *
   * Only invoked after `initializeAll` has completed. A throwing hook keeps the new config but
   * records `HOOK_FAILED`.
   *
   * @param nextConfig - The newly stored, validated config.
   * @param prevConfig - The config that was replaced.
   * @param ctx - Host capabilities for this plugin.
   */
  onConfigChange?(
    nextConfig: TConfig,
    prevConfig: TConfig,
    ctx: PluginHostContext<TConfig>,
  ): void | Promise<void>;
  /**
   * Called once during {@link PluginRegistry.disposeAll} at host shutdown, in reverse
   * dependency order, after `onDisable` for enabled plugins.
   *
   * @param ctx - Host capabilities for this plugin.
   */
  onDispose?(ctx: PluginHostContext<TConfig>): void | Promise<void>;
}

/**
 * A plugin definition whose configuration type has been erased, as stored in heterogeneous
 * lists such as {@link BUILTIN_PLUGINS}.
 */
export type AnyPluginDefinition = PluginDefinition<unknown>;

/**
 * Immutable, IPC-serializable view of one plugin's runtime state.
 *
 * Produced by {@link PluginRegistry.listSnapshots}, broadcast to the renderer on the
 * `event:pluginsChanged` channel, and read in React through `useToolkitStore`.
 *
 * @typeParam TConfig - The plugin's configuration type.
 */
export interface PluginRuntimeSnapshot<TConfig = Record<string, unknown>> {
  /** The plugin's static manifest. */
  manifest: PluginManifest;
  /** Current lifecycle status. */
  status: PluginLifecycleStatus;
  /** `true` only while the plugin is active (`status === 'enabled'`). */
  enabled: boolean;
  /** Shallow copy of the current validated configuration. */
  config: TConfig;
  /** Human-readable description of the most recent failure; cleared on recovery. */
  lastError?: string;
  /** Machine-readable code for {@link PluginRuntimeSnapshot.lastError}; see {@link PLUGIN_ERROR_CODES}. */
  lastErrorCode?: PluginErrorCode;
  /** IDs of registered plugins that list this plugin in their `dependencies`. */
  dependentIds: string[];
  /** IDs of this plugin's dependencies that are missing or currently disabled. */
  missingDependencies: string[];
}
