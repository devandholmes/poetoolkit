import type { DebugLogger } from '../logging/debug-logger.js';
import type {
  PluginDefinition,
  PluginHostContext,
  PluginLifecycleStatus,
  PluginPersistedState,
  PluginRuntimeSnapshot,
} from './types.js';

interface InternalPluginRecord {
  definition: PluginDefinition<unknown>;
  status: PluginLifecycleStatus;
  enabled: boolean;
  config: unknown;
  lastError?: string;
}

const VALID_PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;

/**
 * Decoupled, fault-isolated Plugin Registry managing registration, dependency resolution,
 * lifecycle hooks (`onInit`, `onEnable`, `onDisable`, `onConfigChange`, `onDispose`),
 * isolated per-plugin Zod configuration validation, and live runtime toggling.
 *
 * Host stability invariant: any exception thrown inside a plugin's lifecycle hook is caught,
 * recorded in `snapshot.lastError`, and isolated so the host application and all other plugins
 * continue operating uninterrupted.
 */
export class PluginRegistry {
  private readonly records = new Map<string, InternalPluginRecord>();
  private readonly listeners = new Set<(snapshots: PluginRuntimeSnapshot[]) => void>();
  private initialized = false;

  constructor(private readonly logger?: DebugLogger) {}

  register<TConfig>(definition: PluginDefinition<TConfig>): this {
    const id = definition.manifest.id;
    if (!VALID_PLUGIN_ID_RE.test(id)) {
      throw new Error(
        `Invalid plugin ID "${id}". Use 2-49 lowercase letters, digits, or hyphens.`,
      );
    }
    if (this.records.has(id)) {
      throw new Error(`Plugin "${id}" is already registered.`);
    }

    const parsedDefault = definition.configSchema.safeParse(definition.defaultConfig);
    if (!parsedDefault.success) {
      throw new Error(
        `Plugin "${id}" defaultConfig failed schema validation: ${parsedDefault.error.message}`,
      );
    }

    this.records.set(id, {
      definition: definition as PluginDefinition<unknown>,
      status: 'registered',
      enabled: false,
      config: parsedDefault.data,
    });

    this.logger?.debug('APP', 'plugin:registered', {
      pluginId: id,
      version: definition.manifest.version,
    });
    return this;
  }

  /**
   * Resolves plugin dependency order via topological sort, validates persisted configs,
   * runs `onInit` on every registered plugin, and activates enabled plugins safely.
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
          rec.lastError = `Invalid saved config reset to defaults: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`;
          this.logger?.warn('APP', 'plugin:config-fallback', {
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
        rec.lastError = err instanceof Error ? err.message : String(err);
        this.logger?.error('APP', 'plugin:init-error', { pluginId: id, error: rec.lastError });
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
   * Dynamically enables or disables a plugin at runtime.
   * - Enabling verifies all declared `dependencies` are installed and enabled.
   * - Disabling automatically cascades `onDisable` to any active plugins that depend on it.
   */
  async setEnabled(id: string, enabled: boolean): Promise<PluginRuntimeSnapshot> {
    const rec = this.records.get(id);
    if (!rec) {
      throw new Error(`Unknown plugin "${id}".`);
    }

    if (enabled) {
      const missing = this.getMissingDependencies(id);
      if (missing.length > 0) {
        rec.lastError = `Requires enabled plugin(s): ${missing.join(', ')}`;
        this.emit(this.listSnapshots());
        throw new Error(rec.lastError);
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
   * Merges and validates a partial configuration patch strictly against the plugin's Zod schema.
   */
  async updatePluginConfig<TConfig = Record<string, unknown>>(
    id: string,
    patch: Record<string, unknown>,
  ): Promise<PluginRuntimeSnapshot<TConfig>> {
    const rec = this.records.get(id);
    if (!rec) {
      throw new Error(`Unknown plugin "${id}".`);
    }

    const prevConfig = rec.config;
    const mergedCandidate = {
      ...(typeof prevConfig === 'object' && prevConfig !== null
        ? (prevConfig as Record<string, unknown>)
        : {}),
      ...patch,
    };

    const parsed = rec.definition.configSchema.safeParse(mergedCandidate);
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join('.') || 'config'}: ${i.message}`).join('; ');
      throw new Error(`Invalid configuration for plugin "${id}": ${msg}`);
    }

    rec.config = parsed.data;
    rec.lastError = undefined;

    if (this.initialized) {
      try {
        await rec.definition.onConfigChange?.(rec.config, prevConfig, this.createContext(rec));
      } catch (err) {
        rec.lastError = err instanceof Error ? err.message : String(err);
        this.logger?.error('APP', 'plugin:config-hook-error', {
          pluginId: id,
          error: rec.lastError,
        });
      }
    }

    this.emit(this.listSnapshots());
    return this.toSnapshot(rec) as PluginRuntimeSnapshot<TConfig>;
  }

  /**
   * Resets a single plugin's configuration back to its declared `defaultConfig`.
   */
  async resetPluginConfig<TConfig = Record<string, unknown>>(
    id: string,
  ): Promise<PluginRuntimeSnapshot<TConfig>> {
    const rec = this.records.get(id);
    if (!rec) {
      throw new Error(`Unknown plugin "${id}".`);
    }
    const defaults = rec.definition.configSchema.parse(rec.definition.defaultConfig);
    return this.updatePluginConfig<TConfig>(id, defaults as Record<string, unknown>);
  }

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
        this.logger?.error('APP', 'plugin:dispose-error', {
          pluginId: id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    this.initialized = false;
  }

  isEnabled(id: string): boolean {
    return this.records.get(id)?.enabled === true;
  }

  getConfig<TConfig = Record<string, unknown>>(id: string): TConfig | null {
    const rec = this.records.get(id);
    return rec ? (rec.config as TConfig) : null;
  }

  getSnapshot(id: string): PluginRuntimeSnapshot | null {
    const rec = this.records.get(id);
    return rec ? this.toSnapshot(rec) : null;
  }

  listSnapshots(): PluginRuntimeSnapshot[] {
    return Array.from(this.records.values(), (rec) => this.toSnapshot(rec));
  }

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

  onChange(listener: (snapshots: PluginRuntimeSnapshot[]) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async enableRecord(rec: InternalPluginRecord): Promise<void> {
    const id = rec.definition.manifest.id;
    const missing = this.getMissingDependencies(id);
    if (missing.length > 0) {
      rec.enabled = false;
      rec.status = 'disabled';
      rec.lastError = `Waiting on dependency plugin(s): ${missing.join(', ')}`;
      return;
    }

    try {
      await rec.definition.onEnable?.(this.createContext(rec));
      rec.enabled = true;
      rec.status = 'enabled';
      rec.lastError = undefined;
      this.logger?.info('APP', 'plugin:enabled', { pluginId: id });
    } catch (err) {
      rec.enabled = false;
      rec.status = 'error';
      rec.lastError = err instanceof Error ? err.message : String(err);
      this.logger?.error('APP', 'plugin:enable-error', { pluginId: id, error: rec.lastError });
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
      rec.lastError = undefined;
      this.logger?.info('APP', 'plugin:disabled', { pluginId: id });
    } catch (err) {
      rec.enabled = false;
      rec.status = 'error';
      rec.lastError = err instanceof Error ? err.message : String(err);
      this.logger?.error('APP', 'plugin:disable-error', { pluginId: id, error: rec.lastError });
    }
  }

  private createContext(rec: InternalPluginRecord): PluginHostContext<unknown> {
    const pluginId = rec.definition.manifest.id;
    return {
      pluginId,
      getConfig: () => rec.config,
      isPluginEnabled: (targetId: string) => this.isEnabled(targetId),
      log: (level, event, meta) => {
        this.logger?.log(level, 'APP', `plugin:${pluginId}:${event}`, meta);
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
        throw new Error(`Circular plugin dependency detected involving "${id}".`);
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
