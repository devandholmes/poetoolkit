import { afterEach, expect, it, vi } from 'vitest';
import { useToolkitStore as store } from './useToolkitStore.js';

afterEach(() => {
  vi.unstubAllGlobals();
  store.setState(store.getInitialState(), true);
});

function bridge() {
  const initial = store.getInitialState();
  const handlers = new Map<string, Set<(value: unknown) => void>>();
  const getInitialState = vi.fn(async () => initial);
  const parseItemText = vi.fn(async () => null);
  const api = new Proxy({ getInitialState, parseItemText }, {
    get(target, key: string) {
      if (!key.startsWith('on')) return Reflect.get(target, key);
      return (cb: (value: unknown) => void) => {
        const set = handlers.get(key) ?? new Set();
        handlers.set(key, set);
        set.add(cb);
        return () => set.delete(cb);
      };
    },
  });
  vi.stubGlobal('window', { poetoolkit: api });
  const emit = (name: string, value: unknown) => handlers.get(name)?.forEach(cb => cb(value));
  const zone = (zoneName: string) => emit('onGameLogEvent', { type: 'zone-entered', zoneName });
  return { api, handlers, emit, zone };
}

it('subscribes only once when StrictMode starts the store twice', async () => {
  const { api, handlers } = bridge();
  const { initialize } = store.getState();
  await Promise.all([initialize(), initialize()]);
  expect(api.getInitialState).toHaveBeenCalledTimes(1);
  expect(handlers.get('onHotkeyTriggered')?.size).toBe(1);
});

it('keeps fresh zone and attachment events while loading the initial snapshot', async () => {
  const { emit, zone } = bridge();
  const loading = store.getState().initialize();
  zone('Clearfell');
  emit('onGameLogEvent', {
    type: 'level-up', characterName: 'Player', className: 'Monk', level: 42, isOwnCharacter: true,
  });
  emit('onOverlayStatus', { ...store.getState().overlayStatus, gameAttached: true, mode: 'hud-passthrough' });
  await loading;
  expect(store.getState().currentZone).toBe('Clearfell');
  expect(store.getState().characterLevel).toMatchObject({ characterName: 'Player', level: 42 });
  expect(store.getState().overlayStatus.gameAttached).toBe(true);
});

it('preserves the stash search on repeated reports of the same zone', async () => {
  const { zone } = bridge();
  await store.getState().initialize();
  zone('Hideout');
  store.getState().setActiveStashRegex('boots');
  zone('Hideout');
  expect(store.getState().activeStashRegex).toBe('boots');
  zone('Clearfell');
  expect(store.getState().activeStashRegex).toBe('');
});

it('retries failed startup without leaving listeners behind', async () => {
  const { api, handlers } = bridge();
  api.getInitialState.mockRejectedValueOnce(new Error('unavailable'));
  await expect(store.getState().initialize()).rejects.toThrow('unavailable');
  expect([...handlers.values()].every(set => set.size === 0)).toBe(true);
  await store.getState().initialize();
  expect(handlers.get('onGameLogEvent')?.size).toBe(1);
});

it('ignores unclassified party levels when the build plugin is disabled', async () => {
  const { emit } = bridge();
  await store.getState().initialize();
  const before = store.getState().characterLevel;
  emit('onGameLogEvent', { type: 'level-up', characterName: 'Other', className: 'Monk', level: 99 });
  expect(store.getState().characterLevel).toEqual(before);
  expect(store.getState().pobLevelUpPulse).toBeNull();
});
