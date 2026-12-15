import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { definePlugin } from './define.js';
import {
  isPluginRegistryError,
  PLUGIN_ERROR_CODES,
  PluginRegistryError,
  type PluginErrorCode,
} from './errors.js';
import { PluginRegistry } from './registry.js';

function makePlugin(id: string, extra: Partial<Parameters<typeof definePlugin>[0]> = {}) {
  return definePlugin({
    manifest: {
      id,
      name: id,
      shortLabel: id,
      version: '1.0.0',
      description: 'test plugin',
      author: 'test',
      category: 'utility',
      defaultEnabled: true,
    },
    configSchema: z.object({ limit: z.number().int().min(1).default(5) }),
    defaultConfig: { limit: 5 },
    ...extra,
  });
}

async function codeOf(fn: () => unknown): Promise<PluginErrorCode | undefined> {
  try {
    await fn();
  } catch (err) {
    return isPluginRegistryError(err) ? err.code : undefined;
  }
  return undefined;
}

describe('PluginRegistryError & error codes', () => {
  it('throws a coded PluginRegistryError for every caller mistake', async () => {
    const registry = new PluginRegistry().register(makePlugin('alpha'));

    expect(await codeOf(() => registry.register(makePlugin('Bad ID!')))).toBe('INVALID_PLUGIN_ID');
    expect(await codeOf(() => registry.register(makePlugin('alpha')))).toBe('DUPLICATE_PLUGIN');
    expect(
      await codeOf(() =>
        registry.register(
          makePlugin('beta', { defaultConfig: { limit: 0 } as unknown as { limit: number } }),
        ),
      ),
    ).toBe('INVALID_DEFAULT_CONFIG');

    await registry.initializeAll();
    expect(await codeOf(() => registry.setEnabled('ghost', true))).toBe('UNKNOWN_PLUGIN');
    expect(await codeOf(() => registry.updatePluginConfig('ghost', {}))).toBe('UNKNOWN_PLUGIN');
    expect(await codeOf(() => registry.resetPluginConfig('ghost'))).toBe('UNKNOWN_PLUGIN');
    expect(await codeOf(() => registry.updatePluginConfig('alpha', { limit: 0 }))).toBe(
      'INVALID_CONFIG',
    );

    const err = await registry.updatePluginConfig('alpha', { limit: -1 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PluginRegistryError);
    expect(err).toBeInstanceOf(Error);
    expect((err as PluginRegistryError).pluginId).toBe('alpha');
    expect((err as PluginRegistryError).name).toBe('PluginRegistryError');
    expect((err as Error).message).toMatch(/^Invalid configuration for plugin "alpha": limit:/);
  });

  it('throws CIRCULAR_DEPENDENCY and MISSING_DEPENDENCIES', async () => {
    const cyclic = new PluginRegistry()
      .register(makePlugin('cyc-a', { manifest: { ...makePlugin('cyc-a').manifest, dependencies: ['cyc-b'] } }))
      .register(makePlugin('cyc-b', { manifest: { ...makePlugin('cyc-b').manifest, dependencies: ['cyc-a'] } }));
    expect(await codeOf(() => cyclic.initializeAll())).toBe('CIRCULAR_DEPENDENCY');
    expect(await codeOf(() => cyclic.disposeAll())).toBe('CIRCULAR_DEPENDENCY');

    const registry = new PluginRegistry()
      .register(makePlugin('base'))
      .register(makePlugin('child', { manifest: { ...makePlugin('child').manifest, dependencies: ['base'] } }));
    await registry.initializeAll({ base: { enabled: false } });
    // Startup records the failure instead of throwing
    expect(registry.getSnapshot('child')?.lastErrorCode).toBe('MISSING_DEPENDENCIES');
    expect(await codeOf(() => registry.setEnabled('child', true))).toBe('MISSING_DEPENDENCIES');
  });

  it('records HOOK_FAILED and INVALID_SAVED_CONFIG on snapshots and clears them on recovery', async () => {
    let failEnable = true;
    let failConfigHook = true;
    const registry = new PluginRegistry()
      .register(
        makePlugin('flaky', {
          onEnable: () => {
            if (failEnable) throw new Error('enable boom');
          },
          onConfigChange: () => {
            if (failConfigHook) throw new Error('config boom');
          },
        }),
      )
      .register(makePlugin('saved'))
      .register(
        makePlugin('init-crash', {
          onInit: () => {
            throw new Error('init boom');
          },
        }),
      )
      .register(
        makePlugin('disable-crash', {
          onDisable: () => {
            throw new Error('disable boom');
          },
        }),
      );

    await registry.initializeAll({ saved: { enabled: false, config: { limit: -5 } } });

    expect(registry.getSnapshot('flaky')).toMatchObject({
      status: 'error',
      lastErrorCode: 'HOOK_FAILED',
      lastError: 'enable boom',
    });
    expect(registry.getSnapshot('saved')).toMatchObject({
      enabled: false,
      lastErrorCode: 'INVALID_SAVED_CONFIG',
      config: { limit: 5 },
    });
    expect(registry.getSnapshot('init-crash')?.lastErrorCode).toBe('HOOK_FAILED');

    const disabled = await registry.setEnabled('disable-crash', false);
    expect(disabled).toMatchObject({ status: 'error', enabled: false, lastErrorCode: 'HOOK_FAILED' });

    failEnable = false;
    const recovered = await registry.setEnabled('flaky', true);
    expect(recovered.status).toBe('enabled');
    expect(recovered.lastError).toBeUndefined();
    expect(recovered.lastErrorCode).toBeUndefined();

    const afterHook = await registry.updatePluginConfig('flaky', { limit: 9 });
    expect(afterHook.config).toEqual({ limit: 9 });
    expect(afterHook.lastErrorCode).toBe('HOOK_FAILED');

    failConfigHook = false;
    const clean = await registry.updatePluginConfig('flaky', { limit: 10 });
    expect(clean.lastErrorCode).toBeUndefined();
  });

  it('documents every error code and narrows with isPluginRegistryError', () => {
    const codes = Object.keys(PLUGIN_ERROR_CODES) as PluginErrorCode[];
    expect(codes).toHaveLength(9);
    for (const code of codes) {
      const info = PLUGIN_ERROR_CODES[code];
      expect(info.description.length).toBeGreaterThan(10);
      expect(info.resolution.length).toBeGreaterThan(10);
      expect(info.raisedBy.length).toBeGreaterThan(0);
      expect(['thrown', 'recorded']).toContain(info.kind);
    }

    const err = new PluginRegistryError('UNKNOWN_PLUGIN', 'nope', 'x');
    expect(isPluginRegistryError(err)).toBe(true);
    expect(isPluginRegistryError(err, 'UNKNOWN_PLUGIN')).toBe(true);
    expect(isPluginRegistryError(err, 'INVALID_CONFIG')).toBe(false);
    expect(isPluginRegistryError(new Error('plain'))).toBe(false);
    expect(isPluginRegistryError('string')).toBe(false);
  });
});
