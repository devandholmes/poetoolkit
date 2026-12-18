import { afterEach, describe, expect, it, vi } from 'vitest';
import { POE2_SAMPLE_ITEMS } from '@poetoolkit/core';
import type { HotkeyRegistration, LogicalHotkeyAction } from '@poetoolkit/native-os';
import { handleHotkeyAction, registerHotkeys } from './hotkeys.js';
import type { HotkeyTriggeredEvent } from './ipc-contract.js';
import { createTestContext, type TestContext, type TestContextOptions } from './testing/fake-context.js';

vi.mock('electron', () => import('./testing/electron-mock.js'));

let t: TestContext;
async function setup(options: TestContextOptions = {}) {
  t = await createTestContext(options);
  return t;
}
afterEach(() => {
  t?.cleanup();
  vi.useRealTimers();
});

function triggered(): HotkeyTriggeredEvent[] {
  return t
    .sent()
    .filter(([channel]) => channel === 'event:hotkeyTriggered')
    .map(([, payload]) => payload as HotkeyTriggeredEvent);
}

describe('registerHotkeys', () => {
  it('binds enabled plugin hotkeys plus host hotkeys and dispatches them', async () => {
    await setup({ plugins: { 'regex-builder': { enabled: false } } });
    registerHotkeys(t.ctx);

    const [bindings, onTrigger] = t.bridge.input.setBindings.mock.calls[0] as unknown as [
      HotkeyRegistration[],
      (action: LogicalHotkeyAction) => void,
    ];
    expect(bindings).toEqual([
      { action: 'priceCheck', accelerator: 'Ctrl+D', requireGameFocus: false },
      { action: 'itemLookup', accelerator: 'Ctrl+K', requireGameFocus: false },
      { action: 'pobPanel', accelerator: 'Ctrl+B', requireGameFocus: false },
      { action: 'pobTreeOverlay', accelerator: 'Ctrl+Shift+T', requireGameFocus: false },
      { action: 'toggleOverlayMode', accelerator: 'Shift+F9', requireGameFocus: false },
      { action: 'openSettings', accelerator: 'Shift+F10', requireGameFocus: false },
    ]);

    onTrigger('openSettings');
    await vi.waitFor(() => expect(triggered()).toHaveLength(1));
    expect(triggered()[0]).toMatchObject({ action: 'openSettings', activeModule: 'settings' });
  });
});

describe('handleHotkeyAction', () => {
  it('does nothing without a window', async () => {
    await setup({ noWindow: true });
    await handleHotkeyAction(t.ctx, 'itemLookup');
    expect(t.bridge.overlay.setMode).not.toHaveBeenCalled();
  });

  it('toggles the overlay between hidden and companion when the game is not attached', async () => {
    await setup();
    await handleHotkeyAction(t.ctx, 'toggleOverlayMode');
    expect(t.overlayStatus.mode).toBe('hidden');
    await handleHotkeyAction(t.ctx, 'toggleOverlayMode');
    expect(t.overlayStatus.mode).toBe('companion');
    expect(triggered()).toEqual([]);
  });

  it('toggles between the game and interactive mode when attached', async () => {
    await setup({ overlay: { gameAttached: true, mode: 'hud-passthrough' } });
    await handleHotkeyAction(t.ctx, 'toggleOverlayMode');
    expect(t.overlayStatus.mode).toBe('interactive');
    await handleHotkeyAction(t.ctx, 'toggleOverlayMode');
    expect(t.bridge.overlay.focusGameTarget).toHaveBeenCalledTimes(1);
  });

  it('shows a toast instead of opening a disabled plugin', async () => {
    await setup({ plugins: { 'item-lookup': { enabled: false } } });
    await handleHotkeyAction(t.ctx, 'itemLookup');
    expect(triggered()).toEqual([
      {
        action: 'itemLookup',
        toastMessage: 'Plugin "item-lookup" is currently disabled. Enable it in Settings → General.',
      },
    ]);
    expect(t.bridge.overlay.setMode).not.toHaveBeenCalled();
  });

  it("opens the owning plugin's panel at the cursor in Companion mode", async () => {
    await setup();
    await handleHotkeyAction(t.ctx, 'itemLookup');
    // Cursor (150, 130) relative to window origin (100, 100)
    expect(triggered()).toEqual([
      { action: 'itemLookup', activeModule: 'item-lookup', anchorPoint: { x: 50, y: 30 } },
    ]);
    expect(t.overlayStatus.mode).toBe('companion');
  });

  it('switches to interactive mode and focuses the window when attached', async () => {
    vi.useFakeTimers();
    await setup({ overlay: { gameAttached: true, mode: 'hud-passthrough' } });
    await handleHotkeyAction(t.ctx, 'regexBuilder');
    expect(triggered()[0]).toMatchObject({ activeModule: 'regex-builder' });
    expect(t.overlayStatus.mode).toBe('interactive');
    expect(t.window.focus).not.toHaveBeenCalled();
    vi.advanceTimersByTime(25);
    expect(t.window.focus).toHaveBeenCalledTimes(1);
    expect(t.window.webContents.focus).toHaveBeenCalledTimes(1);
  });

  it('price-checks the hovered item', async () => {
    await setup();
    t.bridge.input.captureHoveredItemText.mockResolvedValueOnce(POE2_SAMPLE_ITEMS[0].clipboardText);
    await handleHotkeyAction(t.ctx, 'priceCheck');
    const [payload] = triggered();
    expect(payload).toMatchObject({ action: 'priceCheck', activeModule: 'price-check' });
    expect(payload.capturedItem?.item?.baseType).toBe('Dualstring Bow');
  });

  it('asks the user to hover an item when nothing was captured in game', async () => {
    await setup({ overlay: { gameAttached: true, mode: 'hud-passthrough' } });
    await handleHotkeyAction(t.ctx, 'priceCheck');
    expect(triggered()).toEqual([
      { action: 'priceCheck', toastMessage: 'Hover an item in Path of Exile 2 before pressing Ctrl+D.' },
    ]);
    expect(t.overlayStatus.mode).toBe('hud-passthrough');
  });

  it('toggles the PoB translucent passive tree overlay via secondary hotkey', async () => {
    await setup({ overlay: { gameAttached: true, mode: 'hud-passthrough' } });
    await handleHotkeyAction(t.ctx, 'pobTreeOverlay');
    expect(triggered()[0]).toMatchObject({
      action: 'pobTreeOverlay',
      activeModule: 'pob',
      openFullViewportOverlay: true,
    });
    expect(t.overlayStatus.mode).toBe('interactive');
  });
});
