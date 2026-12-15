import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameLogEvent, OverlayStatus } from '@poetoolkit/native-os';
import { subscribeBridgeEvents } from './bridge-events.js';
import { createTestContext, type TestContext, type TestContextOptions } from './testing/fake-context.js';

vi.mock('electron', () => import('./testing/electron-mock.js'));

const vendorDialogue: GameLogEvent = {
  type: 'vendor-interaction',
  npcName: 'Renly',
  timestamp: '2026/12/15 10:00:00',
};
const inGameHud: TestContextOptions['overlay'] = { gameAttached: true, mode: 'hud-passthrough' };

let t: TestContext;
async function setup(options: TestContextOptions = {}) {
  t = await createTestContext(options);
  subscribeBridgeEvents(t.ctx);
  return t;
}
afterEach(() => t?.cleanup());

const channels = () => t.sent().map(([channel]) => channel);

describe('subscribeBridgeEvents', () => {
  it('forwards overlay status and game-log events, tracking the current zone', async () => {
    await setup();
    t.emitOverlayStatus({ ...t.overlayStatus, mode: 'hidden' } as OverlayStatus);
    const zone: GameLogEvent = { type: 'zone-entered', zoneName: 'Clearfell Encampment', timestamp: 't' };
    t.emitGameLog(zone);

    expect(t.ctx.state.currentZone).toBe('Clearfell Encampment');
    expect(t.sent()).toEqual([
      ['event:overlayStatus', expect.objectContaining({ mode: 'hidden' })],
      ['event:gameLog', zone],
    ]);
  });

  it("opens the regex builder in vendor mode on NPC dialogue, from the plugin's trigger", async () => {
    await setup({ overlay: inGameHud });
    t.emitGameLog(vendorDialogue);

    expect(t.sent()).toContainEqual([
      'event:hotkeyTriggered',
      { preferredRegexTarget: 'vendor', action: 'regexBuilder', activeModule: 'regex-builder' },
    ]);
    expect(t.overlayStatus.mode).toBe('interactive');
  });

  it('does not open a panel when the game is not attached or a panel is already open', async () => {
    await setup();
    t.emitGameLog(vendorDialogue);
    t.overlayStatus.gameAttached = true;
    t.overlayStatus.mode = 'interactive';
    t.emitGameLog(vendorDialogue);
    expect(channels()).toEqual(['event:gameLog', 'event:gameLog']);
  });

  it('respects the plugin toggle and enabled state', async () => {
    await setup({ overlay: inGameHud });
    await t.ctx.registry.updatePluginConfig('regex-builder', { autoOpenOnVendorDialogue: false });
    t.emitGameLog(vendorDialogue);
    await t.ctx.registry.updatePluginConfig('regex-builder', { autoOpenOnVendorDialogue: true });
    await t.ctx.registry.setEnabled('regex-builder', false);
    t.emitGameLog(vendorDialogue);
    expect(channels()).toEqual(['event:gameLog', 'event:gameLog']);
    expect(t.overlayStatus.mode).toBe('hud-passthrough');
  });

  it('only tracks the zone while there is no window', async () => {
    await setup({ noWindow: true, overlay: inGameHud });
    t.emitGameLog({ type: 'zone-entered', zoneName: 'Hideout', timestamp: 't' });
    t.emitGameLog(vendorDialogue);
    expect(t.ctx.state.currentZone).toBe('Hideout');
    expect(t.sent()).toEqual([]);
  });
});
