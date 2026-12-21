import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginAutoOpenEventType } from '@poetoolkit/core';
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
  it('only accepts auto-open event types that Client.txt events can have', () => {
    // Core cannot import native-os, so its PluginAutoOpenEventType is declared by hand. This
    // assignment stops type-checking if it names a type GameLogEvent does not have, which
    // would otherwise make an auto-open trigger silently never fire.
    const autoOpenTypes: PluginAutoOpenEventType[] = [
      'zone-entered',
      'vendor-interaction',
      'whisper',
      'level-up',
    ];
    const gameLogTypes: GameLogEvent['type'][] = autoOpenTypes;
    expect(gameLogTypes).toHaveLength(4);
  });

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

  it('tracks character level-up events and notifies PobService', async () => {
    await setup();
    const levelEvent: GameLogEvent = {
      type: 'level-up',
      characterName: 'ArrowQueen',
      className: 'Deadeye',
      level: 47,
      timestamp: '2026/12/15 10:05:00',
    };
    t.emitGameLog(levelEvent);
    expect(t.ctx.state.characterLevel).toMatchObject({
      characterName: 'ArrowQueen',
      className: 'Deadeye',
      level: 47,
    });
    expect(t.services.pob.handleLevelUp).toHaveBeenCalledWith(levelEvent);
    expect(t.sent()).toContainEqual(['event:gameLog', { ...levelEvent, isOwnCharacter: true }]);
  });

  it("ignores party members' level-ups for the tracked character level", async () => {
    await setup();
    vi.mocked(t.services.pob.handleLevelUp).mockReturnValueOnce(false);
    const partyEvent: GameLogEvent = {
      type: 'level-up',
      characterName: 'PartyFriend',
      className: 'Titan',
      level: 60,
      timestamp: '2026/12/15 10:06:00',
    };
    t.emitGameLog(partyEvent);
    expect(t.ctx.state.characterLevel).toBeNull();
    expect(t.sent()).toContainEqual(['event:gameLog', { ...partyEvent, isOwnCharacter: false }]);
  });
});

it('forwards whispers without logging the sender or private message', async () => {
  await setup();
  const event: GameLogEvent = { type: 'whisper', direction: 'from', player: 'PrivatePlayer', message: 'PrivateText', timestamp: 't' };
  t.emitGameLog(event);
  expect(t.sent()).toContainEqual(['event:gameLog', event]);
  expect(JSON.stringify(vi.mocked(t.ctx.log).mock.calls)).not.toMatch(/PrivatePlayer|PrivateText/);
});
