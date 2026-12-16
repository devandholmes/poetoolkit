import { describe, expect, it } from 'vitest';
import { parseClientLogLine } from './client-log-watcher.js';

describe('parseClientLogLine', () => {
  it('parses PoE 2 zone entry lines', () => {
    const line =
      '2026/12/14 18:27:00 2316728953 b46 [INFO Client 7124] : You have entered Volcanic Warrens.';
    expect(parseClientLogLine(line)).toEqual({
      type: 'zone-entered',
      timestamp: '2026/12/14 18:27:00',
      zoneName: 'Volcanic Warrens',
    });
  });

  it('parses incoming and outgoing whispers including guild tags', () => {
    const incoming =
      '2026/12/14 18:29:10 2316799111 c12 [INFO Client 7124] @From <POE> ExileTrader: Hi, I would like to buy your Ingenuity Utility Belt listed for 18 divine';
    expect(parseClientLogLine(incoming)).toEqual({
      type: 'whisper',
      timestamp: '2026/12/14 18:29:10',
      direction: 'from',
      player: 'ExileTrader',
      message: 'Hi, I would like to buy your Ingenuity Utility Belt listed for 18 divine',
    });

    const outgoing =
      '2026/12/14 18:30:01 2316801234 c12 [INFO Client 7124] @To ExileTrader: On my way!';
    expect(parseClientLogLine(outgoing)).toEqual({
      type: 'whisper',
      timestamp: '2026/12/14 18:30:01',
      direction: 'to',
      player: 'ExileTrader',
      message: 'On my way!',
    });
  });

  it('parses PoE 2 character level-up lines', () => {
    const line =
      '2026/12/14 19:04:12 2316999111 d14 [INFO Client 7124] : Kael (Sorceress) is now level 38';
    expect(parseClientLogLine(line)).toEqual({
      type: 'level-up',
      timestamp: '2026/12/14 19:04:12',
      characterName: 'Kael',
      className: 'Sorceress',
      level: 38,
    });
    expect(
      parseClientLogLine(
        '2026/12/14 19:04:12 2316999111 d14 [INFO Client 7124] : Kael (Sorceress) is now level 999',
      ),
    ).toBeNull();
  });

  it('ignores non-event engine log lines', () => {
    expect(
      parseClientLogLine('2026/12/14 18:25:00 100 a1 [DEBUG Client 7124] Shader cache warmed'),
    ).toBeNull();
  });
});
