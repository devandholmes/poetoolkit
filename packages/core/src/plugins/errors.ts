/**
 * Typed errors and stable error codes raised by the plugin system.
 *
 * Every error thrown by {@link PluginRegistry} is a {@link PluginRegistryError} carrying a
 * machine-readable {@link PluginErrorCode}, so hosts, tests, and AI agents can branch on
 * `error.code` instead of parsing human-readable messages. Failures that are *recorded* rather
 * than thrown (a lifecycle hook that crashed, a persisted config that no longer validates) are
 * exposed on {@link PluginRuntimeSnapshot.lastErrorCode} using the same vocabulary.
 *
 * @module
 */

/**
 * Stable, machine-readable identifier for every failure the plugin system can raise or record.
 *
 * | Code | Thrown or recorded |
 * | :--- | :--- |
 * | `INVALID_PLUGIN_ID` | Thrown by {@link PluginRegistry.register} |
 * | `DUPLICATE_PLUGIN` | Thrown by {@link PluginRegistry.register} |
 * | `INVALID_DEFAULT_CONFIG` | Thrown by {@link PluginRegistry.register} |
 * | `UNKNOWN_PLUGIN` | Thrown by any registry method that takes a plugin ID |
 * | `CIRCULAR_DEPENDENCY` | Thrown by {@link PluginRegistry.initializeAll} and {@link PluginRegistry.disposeAll} |
 * | `MISSING_DEPENDENCIES` | Thrown by {@link PluginRegistry.setEnabled}; recorded during startup |
 * | `INVALID_CONFIG` | Thrown by {@link PluginRegistry.updatePluginConfig} |
 * | `INVALID_SAVED_CONFIG` | Recorded by {@link PluginRegistry.initializeAll} |
 * | `HOOK_FAILED` | Recorded whenever a lifecycle hook throws or rejects |
 *
 * See {@link PLUGIN_ERROR_CODES} for the description and resolution of each code.
 */
export type PluginErrorCode =
  | 'INVALID_PLUGIN_ID'
  | 'DUPLICATE_PLUGIN'
  | 'INVALID_DEFAULT_CONFIG'
  | 'UNKNOWN_PLUGIN'
  | 'CIRCULAR_DEPENDENCY'
  | 'MISSING_DEPENDENCIES'
  | 'INVALID_CONFIG'
  | 'INVALID_SAVED_CONFIG'
  | 'HOOK_FAILED';

/** Documentation record describing one {@link PluginErrorCode}. */
export interface PluginErrorCodeInfo {
  /** `'thrown'` when callers receive a rejected promise / exception, `'recorded'` when the failure only appears on the plugin's snapshot. */
  readonly kind: 'thrown' | 'recorded';
  /** One-sentence explanation of what went wrong. */
  readonly description: string;
  /** `PluginRegistry` methods (or lifecycle phases) that produce this code. */
  readonly raisedBy: readonly string[];
  /** What a plugin author or host integrator should do to fix it. */
  readonly resolution: string;
}

/**
 * Catalog of every {@link PluginErrorCode} with its meaning and resolution.
 *
 * This object is the single source of truth for the "Error codes" page of the documentation
 * site, which is generated from it at build time.
 */
export const PLUGIN_ERROR_CODES: Readonly<Record<PluginErrorCode, PluginErrorCodeInfo>> = {
  INVALID_PLUGIN_ID: {
    kind: 'thrown',
    description:
      'The manifest `id` is not 2-49 characters of lowercase letters, digits, or hyphens starting with a letter or digit.',
    raisedBy: ['register'],
    resolution: 'Use a stable kebab-case ID such as `session-tracker` that matches `/^[a-z0-9][a-z0-9-]{1,48}$/`.',
  },
  DUPLICATE_PLUGIN: {
    kind: 'thrown',
    description: 'A plugin with the same manifest `id` is already registered.',
    raisedBy: ['register'],
    resolution: 'Register each definition exactly once and keep plugin IDs globally unique.',
  },
  INVALID_DEFAULT_CONFIG: {
    kind: 'thrown',
    description: "The definition's `defaultConfig` does not pass its own `configSchema`.",
    raisedBy: ['register'],
    resolution:
      'Derive defaults from the schema (`MySchema.parse({})`) so the two can never disagree.',
  },
  UNKNOWN_PLUGIN: {
    kind: 'thrown',
    description: 'No plugin with the requested ID is registered.',
    raisedBy: ['setEnabled', 'updatePluginConfig', 'resetPluginConfig'],
    resolution:
      'Check the ID against `listSnapshots()`; renderer descriptors must use the same ID as the core manifest.',
  },
  CIRCULAR_DEPENDENCY: {
    kind: 'thrown',
    description: 'Two or more plugins list each other (directly or transitively) in `dependencies`.',
    raisedBy: ['initializeAll', 'disposeAll'],
    resolution: 'Remove the cycle; dependencies must form a directed acyclic graph.',
  },
  MISSING_DEPENDENCIES: {
    kind: 'thrown',
    description:
      'The plugin declares `dependencies` that are not registered or not enabled, so it cannot be enabled.',
    raisedBy: ['setEnabled', 'initializeAll (recorded)'],
    resolution:
      'Enable the listed dependencies first. During startup the plugin stays disabled and the code is recorded instead of thrown.',
  },
  INVALID_CONFIG: {
    kind: 'thrown',
    description: 'A configuration patch, merged with the current config, fails the plugin\'s `configSchema`.',
    raisedBy: ['updatePluginConfig'],
    resolution: 'Send only values the schema accepts; the previous valid config is kept unchanged.',
  },
  INVALID_SAVED_CONFIG: {
    kind: 'recorded',
    description:
      'The configuration persisted in SQLite no longer validates (for example after a schema change) and was reset to defaults.',
    raisedBy: ['initializeAll'],
    resolution:
      'Nothing to do at runtime. When changing a schema, keep new fields optional or defaulted so saved configs stay valid.',
  },
  HOOK_FAILED: {
    kind: 'recorded',
    description:
      'A lifecycle hook (`onInit`, `onEnable`, `onDisable`, or `onConfigChange`) threw or rejected; the plugin was isolated. (`onDispose` failures at shutdown are only logged.)',
    raisedBy: ['initializeAll', 'setEnabled', 'updatePluginConfig', 'resetPluginConfig'],
    resolution:
      'Read `lastError` on the snapshot (or the `[PLUGIN]` dev log) and fix the hook. Re-enabling the plugin retries `onEnable`.',
  },
};

/**
 * Error thrown by {@link PluginRegistry} for every rejected operation.
 *
 * It extends the built-in `Error`, keeps the same human-readable `message` as earlier
 * releases, and adds a stable {@link PluginErrorCode} plus the offending plugin ID.
 *
 * @example
 * ```ts
 * try {
 *   await registry.updatePluginConfig('price-check', { defaultOnlineOnly: 'yes' });
 * } catch (err) {
 *   if (isPluginRegistryError(err, 'INVALID_CONFIG')) {
 *     showToast(err.message, 'warn');
 *   }
 * }
 * ```
 */
export class PluginRegistryError extends Error {
  /** Always `'PluginRegistryError'`, so `String(err)` identifies the source. */
  override readonly name = 'PluginRegistryError';

  /**
   * @param code - Stable machine-readable failure code.
   * @param message - Human-readable explanation, safe to show to users.
   * @param pluginId - ID of the plugin the failure concerns, when there is one.
   */
  constructor(
    readonly code: PluginErrorCode,
    message: string,
    readonly pluginId?: string,
  ) {
    super(message);
  }
}

/**
 * Type guard for {@link PluginRegistryError}, optionally narrowed to one code.
 *
 * @param err - Any caught value.
 * @param code - When given, also require `err.code === code`.
 * @returns `true` when `err` is a `PluginRegistryError` (with the requested code).
 */
export function isPluginRegistryError(
  err: unknown,
  code?: PluginErrorCode,
): err is PluginRegistryError {
  return err instanceof PluginRegistryError && (code === undefined || err.code === code);
}
