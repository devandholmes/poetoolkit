import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, afterAll, expect, it, vi } from 'vitest';
import { createDefaultPluginRegistry } from '@poetoolkit/core';
import { App } from './App.js';
import { useToolkitStore as store } from './store/useToolkitStore.js';

// Static rendering normally reads Zustand's immutable initial state. Use the
// current test fixture for selectors without starting Electron subscriptions.
vi.mock('./store/useToolkitStore.js', async (importOriginal) => {
  const { useToolkitStore } = await importOriginal<typeof import('./store/useToolkitStore.js')>();
  const select = (selector = (state: ReturnType<typeof useToolkitStore.getState>) => state) =>
    selector(useToolkitStore.getState());
  return { useToolkitStore: Object.assign(select, useToolkitStore) };
});

beforeAll(() => { vi.stubGlobal('React', React); });
afterAll(() => { vi.unstubAllGlobals(); });
afterEach(() => store.setState(store.getInitialState(), true));

const plugins = createDefaultPluginRegistry().listSnapshots().map((plugin) => ({
  ...plugin, enabled: true,
}));

it.each([
  ['price-check', 'Load sample PoE 2 item'],
  ['regex-builder', 'Find base items'],
  ['item-lookup', 'Search the wiki'],
  ['pob', 'No saved builds yet'],
  ['community-addons', 'Campaign Navigator'],
  ['settings', 'Settings sections'],
] as const)('renders %s with one current navigation item', (activeTab, label) => {
  store.setState({ initialized: true, plugins, activeTab });
  const html = renderToStaticMarkup(<App />);
  expect(html).toContain(label);
  expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  if (activeTab === 'settings') {
    expect(html).toContain('aria-labelledby="settings-tab-general"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('aria-label="Overlay opacity"');
  }
});

it('keeps Settings reachable when every plugin is disabled', () => {
  store.setState({ initialized: true, plugins: plugins.map(p => ({ ...p, enabled: false })) });
  const html = renderToStaticMarkup(<App />);
  expect(html).toContain('Manage plugins');
  expect(html).toContain('aria-label="Settings"');
  expect(html).not.toContain('aria-label="Price Check"');
});

it('announces warnings and leaves the click-through HUD free of window controls', () => {
  store.setState({
    initialized: true,
    plugins: plugins.map(p => ({ ...p, enabled: false })),
    overlayStatus: { ...store.getState().overlayStatus, gameAttached: true, mode: 'hud-passthrough' },
    currentZone: 'Clearfell',
    toast: { id: 1, tone: 'warn', message: 'Offline' },
  });
  const html = renderToStaticMarkup(<App />);
  expect(html).toContain('Clearfell');
  expect(html).toContain('role="alert"');
  expect(html).not.toContain('<button');
});
