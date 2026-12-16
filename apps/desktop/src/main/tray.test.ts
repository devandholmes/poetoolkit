import { afterEach, describe, expect, it, vi } from 'vitest';
import { POETOOLKIT_VERSION } from '@poetoolkit/core';
import type { MenuItemConstructorOptions } from 'electron';
import { app } from './testing/electron-mock.js';
import { createTestContext, type TestContext } from './testing/fake-context.js';
import { buildTrayMenuTemplate, createTray } from './tray.js';

vi.mock('electron', () => import('./testing/electron-mock.js'));

let t: TestContext;
afterEach(() => t?.cleanup());

function click(item: MenuItemConstructorOptions | undefined): void {
  (item?.click as (() => void) | undefined)?.();
}

describe('tray menu', () => {
  it('generates one entry per hotkey-owning plugin from its manifest', async () => {
    t = await createTestContext({ plugins: { 'regex-builder': { enabled: false } } });
    const dispatch = vi.fn();
    const template = buildTrayMenuTemplate(t.ctx, dispatch);

    expect(template.map((item) => item.label ?? item.type)).toEqual([
      `Open PoEToolkit v${POETOOLKIT_VERSION}`,
      'Settings & Plugins',
      'separator',
      'Price Check',
      'Stash & Vendor Regex',
      'Wiki, Boss & Guide Search',
      'Path of Building (PoE 2)',
      'PoB Passive Tree Overlay',
      'separator',
      'Check for Updates',
      'Quit PoEToolkit',
    ]);
    expect(template.slice(3, 8).map((item) => item.enabled)).toEqual([
      true,
      false,
      true,
      true,
      true,
    ]);

    click(template[4]);
    expect(dispatch).toHaveBeenCalledWith('regexBuilder');
    click(template[7]);
    expect(dispatch).toHaveBeenCalledWith('pobTreeOverlay');
    click(template[1]);
    expect(dispatch).toHaveBeenCalledWith('openSettings');
  });

  it('wires the host entries', async () => {
    t = await createTestContext({ overlay: { gameAttached: true, mode: 'hud-passthrough' } });
    const template = buildTrayMenuTemplate(t.ctx, vi.fn());
    click(template[0]);
    expect(t.overlayStatus.mode).toBe('interactive');
    click(template[9]);
    expect(t.services.updater.checkForUpdates).toHaveBeenCalledTimes(1);
    click(template[10]);
    expect(app.quit).toHaveBeenCalled();
  });

  it('rebuilds the menu on refresh', async () => {
    t = await createTestContext();
    const controller = createTray(t.ctx, vi.fn());
    expect(controller).not.toBeNull();
    await t.ctx.registry.setEnabled('price-check', false);
    controller!.refresh();
    controller!.destroy();
  });
});
