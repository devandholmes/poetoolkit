/**
 * The runtime that owns every plugin: registration, dependency ordering, lifecycle hooks,
 * per-plugin configuration, and change notification.
 *
 * @module
 */
import type { DebugLogger } from '../logging/debug-logger.js';
import { PluginRegistryError, type PluginErrorCode } from './errors.js';
import type {
  AnyPluginDefinition,
  PluginDefinition,
  PluginHostContext,
  PluginLifecycleStatus,
  PluginPersistedState,
  PluginRuntimeSnapshot,
} from './types.js';

interface InternalPluginRecord {
  definition: AnyPluginDefinition;
  status: PluginLifecycleStatus;
  enabled: boolean;
  config: unknown;
  lastError?: string;
  lastErrorCode?: PluginErrorCode;
}

/** Pattern every {@link PluginManifest.id} must match: 2-49 lowercase letters, digits, or hyphens. */
export const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,48}$/;

/** Listener signature for {@link PluginRegistry.onChange}. */
export type PluginRegistryListener = (snapshots: PluginRuntimeSnapshot[]) => void;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function recordError(rec: InternalPluginRecord, code: PluginErrorCode, message: string): void {
  rec.lastError = message;
  rec.lastErrorCode = code;
}

function clearError(rec: InternalPluginRecord): void {
  rec.lastError = undefined;
  rec.lastErrorCode = undefined;
}

/**
 * Fault-isolated registry managing plugin registration, dependency resolution, lifecycle
 * hooks, per-plugin Zod configuration, and live enable/disable toggling.
 *
 * The Electron Main process owns exactly one registry (built by
 * {@link createDefaultPluginRegistry}); the renderer only ever sees its
 * {@link PluginRuntimeSnapshot}s over IPC.
 *
 * **Host stability invariant:** an exception thrown inside any plugin lifecycle hook is caught,
 * recorded on the plugin's snapshot (`status: 'error'`, `lastErrorCode: 'HOOK_FAILED'`), and
 * isolated, so the host and every other plugin keep running. Operations the *caller* got wrong
 * (unknown ID, invalid config, missing dependency) reject with a {@link PluginRegistryError}.
 *
 * @example
 * ```ts
 * const registry = new PluginRegistry(logger)
 *   .register(PRICE_CHECK_PLUGIN)
 *   .register(SESSION_TRACKER_PLUGIN);
 *
 * await registry.initializeAll(settings.plugins); // restore persisted enabled/config state
 * registry.onChange((snapshots) => broadcastToRenderer(snapshots));
 *
 * await registry.setEnabled('session-tracker', false); // runs onDisable, cascades to dependents
 * settings.plugins = registry.exportPersistedStates(); // persist atomically
 * ```
 */
export class PluginRegistry {
  private readonly records = new Map<string, InternalPluginRecord>();
  private readonly listeners = new Set<PluginRegistryListener>();
  private initialized = false;

  /**
   * @param logger - Optional structured logger; lifecycle events are written to the `PLUGIN`
   *   scope and are visible in dev builds only.
   */
  constructor(private readonly logger?: DebugLogger) {}

  /**
   * Adds a plugin definition to the registry in the `registered` state.
   *
   * Registration is synchronous and side-effect free: no hooks run until
   * {@link PluginRegistry.initializeAll}. Calls can be chained.
   *
   * @typeParam TConfig - The plugin's configuration type.
   * @param definition - The plugin to add, usually created with {@link definePlugin}.
   * @returns This registry, for chaining.
   * @throws {@link PluginRegistryError} `INVALID_PLUGIN_ID` when the ID does not match
   *   {@link PLUGIN_ID_PATTERN}, `DUPLICATE_PLUGIN` when the ID is taken, or
   *   `INVALID_DEFAULT_CONFIG` when `defaultConfig` fails `configSchema`.
   */
  register<TConfig>(definition: PluginDefinition<TConfig>): this {
    const id = definition.manifest.id;
    if (!PLUGIN_ID_PATTERN.test(id)) {
      throw new PluginRegistryError(
        'INVALID_PLUGIN_ID',
        `Invalid plugin ID "${id}". Use 2-49 lowercase letters, digits, or hyphens.`,
        id,
      );
    }
    if (this.records.has(id)) {
      throw new PluginRegistryError('DUPLICATE_PLUGIN', `Plugin "${id}" is already registered.`, id);
    }

    const parsedDefault = definition.configSchema.safeParse(definition.defaultConfig);
    if (!parsedDefault.success) {
      throw new PluginRegistryError(
        'INVALID_DEFAULT_CONFIG',
        `Plugin "${id}" defaultConfig failed schema validation: ${parsedDefault.error.message}`,
        id,
      );
    }

    this.records.set(id, {
      definition: definition as AnyPluginDefinition,
      status: 'registered',
      enabled: false,
      config: parsedDefault.data,
    });

    this.logger?.debug('PLUGIN', 'plugin:registered', {
      pluginId: id,
      version: definition.manifest.version,
    });
    return this;
  }

  /**
   * Boots every registered plugin.
   *
   * In topological dependency order, for each plugin this:
   *
   * 1. merges the persisted config over the defaults and validates it (falling back to the
   *    defaults and recording `INVALID_SAVED_CONFIG` if it no longer parses),
   * 2. runs `onInit` (recording `HOOK_FAILED` and skipping the plugin if it throws),
   * 3. enables the plugin when its persisted `enabled` flag (or `manifest.defaultEnabled` on a
   *    fresh install) says so and all dependencies are enabled; otherwise leaves it disabled.
   *
   * Emits one change notification when finished.
   *
   * @param persisted - Saved state keyed by plugin ID, normally `AppSettings.plugins`.
   *   Unknown IDs are ignored.
   * @returns Snapshots of every plugin after initialization.
   * @throws {@link PluginRegistryError} `CIRCULAR_DEPENDENCY` when dependencies form a cycle.
   */
  async initializeAll(
    persisted: Record<string, Partial<PluginPersistedState>> = {},
  ): Promise<PluginRuntimeSnapshot[]> {
    const order = this.resolveDependencyOrder();

    for (const id of order) {
      const rec = this.records.get(id)!;
      const saved = persisted[id];

      // Validate persisted config strictly against this plugin's own Zod schema
      if (saved?.config && typeof saved.config === 'object') {
        const parsed = rec.definition.configSchema.safeParse({
          ...(rec.config as Record<string, unknown>),
          ...saved.config,
        });
        if (parsed.success) {
          rec.config = parsed.data;
        } else {
          recordError(
            rec,
            'INVALID_SAVED_CONFIG',
            `Invalid saved config reset to defaults: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`,
          );
          this.logger?.warn('PLUGIN', 'plugin:config-fallback', {
            pluginId: id,
            error: rec.lastError,
          });
        }
      }

      const ctx = this.createContext(rec);
      try {
        await rec.definition.onInit?.(ctx);
        rec.status = 'initialized';
      } catch (err) {
        rec.status = 'error';
        rec.enabled = false;
        recordError(rec, 'HOOK_FAILED', errorMessage(err));
        this.logger?.error('PLUGIN', 'plugin:init-error', { pluginId: id, error: rec.lastError });
        continue;
      }

      const wantEnabled =
        typeof saved?.enabled === 'boolean' ? saved.enabled : rec.definition.manifest.defaultEnabled;

      if (wantEnabled) {
        await this.enableRecord(rec);
      } else {
        rec.status = 'disabled';
        rec.enabled = false;
      }
    }

    this.initialized = true;
    const snapshots = this.listSnapshots();
    this.emit(snapshots);
    return snapshots;
  }

  /**
   * Enables or disables a plugin at runtime and notifies listeners.
   *
   * - **Enabling** requires every declared dependency to be enabled, then runs `onEnable`.
   *   If the hook throws, the call still resolves; the returned snapshot has
   *   `status: 'error'` and `lastErrorCode: 'HOOK_FAILED'`.
   * - **Disabling** first cascade-disables every enabled plugin that depends on this one,
   *   then runs this plugin's `onDisable`.
   *
   * @param id - ID of the plugin to toggle.
   * @param enabled - Target state.
   * @returns The plugin's snapshot after the transition.
   * @throws {@link PluginRegistryError} `UNKNOWN_PLUGIN` for an unregistered ID, or
   *   `MISSING_DEPENDENCIES` when enabling a plugin whose dependencies are not enabled.
   */
  async setEnabled(id: string, enabled: boolean): Promise<PluginRuntimeSnapshot> {
    const rec = this.requireRecord(id);

    if (enabled) {
      const missing = this.getMissingDependencies(id);
      if (missing.length > 0) {
        const message = `Requires enabled plugin(s): ${missing.join(', ')}`;
        recordError(rec, 'MISSING_DEPENDENCIES', message);
        this.emit(this.listSnapshots());
        throw new PluginRegistryError('MISSING_DEPENDENCIES', message, id);
      }
      await this.enableRecord(rec);
    } else {
      // Cascade disable any currently active dependents first
      for (const depId of this.getDependentIds(id)) {
        const depRec = this.records.get(depId);
        if (depRec?.enabled) {
          await this.disableRecord(depRec);
        }
      }
      await this.disableRecord(rec);
    }

    const snapshots = this.listSnapshots();
    this.emit(snapshots);
    return this.toSnapshot(rec);
  }

  /**
   * Shallow-merges a patch into a plugin's config, validates the result against its schema,
   * stores it, runs `onConfigChange`, and notifies listeners.
   *
   * Invalid patches leave the previous config untouched.
   *
   * @typeParam TConfig - The plugin's configuration type, for a typed return value.
   * @param id - ID of the plugin to configure.
   * @param patch - Top-level keys to overwrite.
   * @returns The plugin's snapshot with the new config.
   * @throws {@link PluginRegistryError} `UNKNOWN_PLUGIN` for an unregistered ID, or
   *   `INVALID_CONFIG` (message lists each failing path) when validation fails.
   */
  async updatePluginConfig<TConfig = Record<string, unknown>>(
    id: string,
    patch: Record<string, unknown>,
  ): Promise<PluginRuntimeSnapshot<TConfig>> {
    const rec = this.requireRecord(id);

    const prevConfig = rec.config;
    const mergedCandidate = {
      ...(typeof prevConfig === 'object' && prevConfig !== null
        ? (prevConfig as Record<string, unknown>)
        : {}),
      ...patch,
    };

    const parsed = rec.definition.configSchema.safeParse(mergedCandidate);
    if (!parsed.success) {
      const msg = parsed.error.issues
        .map((i) => `${i.path.join('.') || 'config'}: ${i.message}`)
        .join('; ');
      throw new PluginRegistryError(
        'INVALID_CONFIG',
        `Invalid configuration for plugin "${id}": ${msg}`,
        id,
      );
    }

    rec.config = parsed.data;
    clearError(rec);

    if (this.initialized) {
      try {
        await rec.definition.onConfigChange?.(rec.config, prevConfig, this.createContext(rec));
      } catch (err) {
        recordError(rec, 'HOOK_FAILED', errorMessage(err));
        this.logger?.error('PLUGIN', 'plugin:config-hook-error', {
          pluginId: id,
          error: rec.lastError,
        });
      }
    }

    this.emit(this.listSnapshots());
    return this.toSnapshot(rec) as PluginRuntimeSnapshot<TConfig>;
  }

  /**
   * Restores a plugin's configuration to its declared `defaultConfig`.
   *
   * Behaves exactly like {@link PluginRegistry.updatePluginConfig} with the defaults as the
   * patch, including running `onConfigChange`.
   *
   * @typeParam TConfig - The plugin's configuration type, for a typed return value.
   * @param id - ID of the plugin to reset.
   * @returns The plugin's snapshot with the default config.
   * @throws {@link PluginRegistryError} `UNKNOWN_PLUGIN` for an unregistered ID.
   */
  async resetPluginConfig<TConfig = Record<string, unknown>>(
    id: string,
  ): Promise<PluginRuntimeSnapshot<TConfig>> {
    const rec = this.requireRecord(id);
    const defaults = rec.definition.configSchema.parse(rec.definition.defaultConfig);
    return this.updatePluginConfig<TConfig>(id, defaults as Record<string, unknown>);
  }

  /**
   * Shuts every plugin down in reverse dependency order: `onDisable` for enabled plugins,
   * then `onDispose`. Hook failures are logged and never abort the shutdown.
   *
   * After this resolves every plugin is `disabled`; call {@link PluginRegistry.initializeAll}
   * to start again.
   *
   * @throws {@link PluginRegistryError} `CIRCULAR_DEPENDENCY` when dependencies form a cycle.
   */
  async disposeAll(): Promise<void> {
    const order = [...this.resolveDependencyOrder()].reverse();
    for (const id of order) {
      const rec = this.records.get(id);
      if (!rec) continue;
      try {
        if (rec.enabled) {
          await rec.definition.onDisable?.(this.createContext(rec));
          rec.enabled = false;
        }
        await rec.definition.onDispose?.(this.createContext(rec));
        rec.status = 'disabled';
      } catch (err) {
        this.logger?.error('PLUGIN', 'plugin:dispose-error', {
          pluginId: id,
          error: errorMessage(err),
        });
      }
    }
    this.initialized = false;
  }

  /**
   * Synchronously checks whether a plugin is enabled. Used on hot paths such as hotkey and
   * `Client.txt` handlers.
   *
   * @param id - Plugin ID.
   * @returns `true` only for a registered plugin whose status is `enabled`.
   */
  isEnabled(id: string): boolean {
    return this.records.get(id)?.enabled === true;
  }

  /**
   * Returns a plugin's current validated configuration.
   *
   * @typeParam TConfig - The plugin's configuration type.
   * @param id - Plugin ID.
   * @returns The live config object (do not mutate it), or `null` for an unknown ID.
   */
  getConfig<TConfig = Record<string, unknown>>(id: string): TConfig | null {
    const rec = this.records.get(id);
    return rec ? (rec.config as TConfig) : null;
  }

  /**
   * Returns an IPC-safe snapshot of one plugin.
   *
   * @param id - Plugin ID.
   * @returns A fresh snapshot, or `null` for an unknown ID.
   */
  getSnapshot(id: string): PluginRuntimeSnapshot | null {
    const rec = this.records.get(id);
    return rec ? this.toSnapshot(rec) : null;
  }

  /**
   * Returns IPC-safe snapshots of every registered plugin, in registration order.
   *
   * @returns One fresh snapshot per plugin.
   */
  listSnapshots(): PluginRuntimeSnapshot[] {
    return Array.from(this.records.values(), (rec) => this.toSnapshot(rec));
  }

  /**
   * Serializes every plugin's `enabled` flag and config for persistence in
   * `AppSettings.plugins`.
   *
   * @returns A map of plugin ID to {@link PluginPersistedState}, suitable for
   *   {@link PluginRegistry.initializeAll} on the next start.
   */
  exportPersistedStates(): Record<string, PluginPersistedState> {
    const out: Record<string, PluginPersistedState> = {};
    for (const [id, rec] of this.records.entries()) {
      out[id] = {
        enabled: rec.enabled,
        config:
          typeof rec.config === 'object' && rec.config !== null
            ? { ...(rec.config as Record<string, unknown>) }
            : {},
      };
    }
    return out;
  }

  /**
   * Subscribes to registry changes. The listener receives fresh snapshots of every plugin after
   * `initializeAll`, `setEnabled`, `updatePluginConfig`, and `resetPluginConfig`.
   *
   * Listener exceptions are swallowed so one faulty subscriber cannot break the registry.
   *
   * @param listener - Called with all snapshots after each change.
   * @returns A function that unsubscribes the listener.
   */
  onChange(listener: PluginRegistryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private requireRecord(id: string): InternalPluginRecord {
    const rec = this.records.get(id);
    if (!rec) {
      throw new PluginRegistryError('UNKNOWN_PLUGIN', `Unknown plugin "${id}".`, id);
    }
    return rec;
  }

  private async enableRecord(rec: InternalPluginRecord): Promise<void> {
    const id = rec.definition.manifest.id;
    const missing = this.getMissingDependencies(id);
    if (missing.length > 0) {
      rec.enabled = false;
      rec.status = 'disabled';
      recordError(rec, 'MISSING_DEPENDENCIES', `Waiting on dependency plugin(s): ${missing.join(', ')}`);
      return;
    }

    try {
      await rec.definition.onEnable?.(this.createContext(rec));
      rec.enabled = true;
      rec.status = 'enabled';
      clearError(rec);
      this.logger?.info('PLUGIN', 'plugin:enabled', { pluginId: id });
    } catch (err) {
      rec.enabled = false;
      rec.status = 'error';
      recordError(rec, 'HOOK_FAILED', errorMessage(err));
      this.logger?.error('PLUGIN', 'plugin:enable-error', { pluginId: id, error: rec.lastError });
    }
  }

  private async disableRecord(rec: InternalPluginRecord): Promise<void> {
    const id = rec.definition.manifest.id;
    try {
      if (rec.enabled) {
        await rec.definition.onDisable?.(this.createContext(rec));
      }
      rec.enabled = false;
      rec.status = 'disabled';
      clearError(rec);
      this.logger?.info('PLUGIN', 'plugin:disabled', { pluginId: id });
    } catch (err) {
      rec.enabled = false;
      rec.status = 'error';
      recordError(rec, 'HOOK_FAILED', errorMessage(err));
      this.logger?.error('PLUGIN', 'plugin:disable-error', { pluginId: id, error: rec.lastError });
    }
  }

  private createContext(rec: InternalPluginRecord): PluginHostContext<unknown> {
    const pluginId = rec.definition.manifest.id;
    return {
      pluginId,
      getConfig: () => rec.config,
      isPluginEnabled: (targetId: string) => this.isEnabled(targetId),
      log: (level, event, meta) => {
        this.logger?.log(level, 'PLUGIN', `plugin:${pluginId}:${event}`, meta);
      },
    };
  }

  private getDependentIds(id: string): string[] {
    const out: string[] = [];
    for (const [otherId, rec] of this.records.entries()) {
      if (rec.definition.manifest.dependencies?.includes(id)) {
        out.push(otherId);
      }
    }
    return out;
  }

  private getMissingDependencies(id: string): string[] {
    const rec = this.records.get(id);
    if (!rec?.definition.manifest.dependencies?.length) return [];
    return rec.definition.manifest.dependencies.filter((depId) => !this.isEnabled(depId));
  }

  private resolveDependencyOrder(): string[] {
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const order: string[] = [];

    const visit = (id: string) => {
      if (visited.has(id)) return;
      if (visiting.has(id)) {
        throw new PluginRegistryError(
          'CIRCULAR_DEPENDENCY',
          `Circular plugin dependency detected involving "${id}".`,
          id,
        );
      }
      visiting.add(id);
      const rec = this.records.get(id);
      for (const depId of rec?.definition.manifest.dependencies ?? []) {
        if (this.records.has(depId)) {
          visit(depId);
        }
      }
      visiting.delete(id);
      visited.add(id);
      order.push(id);
    };

    for (const id of this.records.keys()) {
      visit(id);
    }
    return order;
  }

  private toSnapshot(rec: InternalPluginRecord): PluginRuntimeSnapshot {
    const id = rec.definition.manifest.id;
    return {
      manifest: rec.definition.manifest,
      status: rec.status,
      enabled: rec.enabled,
      config:
        typeof rec.config === 'object' && rec.config !== null
          ? { ...(rec.config as Record<string, unknown>) }
          : (rec.config as Record<string, unknown>),
      lastError: rec.lastError,
      lastErrorCode: rec.lastErrorCode,
      dependentIds: this.getDependentIds(id),
      missingDependencies: this.getMissingDependencies(id),
    };
  }

  private emit(snapshots: PluginRuntimeSnapshot[]): void {
    for (const listener of this.listeners) {
      try {
        listener(snapshots);
      } catch {
        // Listener error must never break registry updates
      }
    }
  }
}
