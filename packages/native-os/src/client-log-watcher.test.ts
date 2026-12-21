import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IncrementalClientLogWatcher, parseClientLogLine } from './client-log-watcher.js';
import type { GameLogEvent } from './interfaces.js';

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

describe('live log boundaries', () => {
  let dir: string;
  let file: string;
  let watcher: IncrementalClientLogWatcher;
  let events: GameLogEvent[];
  const zone = (name: string) => '2026/12/14 18:27:00 100 b46 [INFO Client 1] : You have entered ' + name + '.\r\n';
  const poll = () => watcher['pollNewBytes']();
  const zones = () => events.filter(e => e.type === 'zone-entered').map(e => e.zoneName);

  beforeEach(() => {
    vi.useFakeTimers();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poe-tail-'));
    file = path.join(dir, 'Client.txt');
    fs.writeFileSync(file, '');
    watcher = new IncrementalClientLogWatcher();
    events = [];
    watcher.onEvent(e => events.push(e));
  });
  afterEach(() => {
    watcher.stop();
    vi.useRealTimers();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('finishes a partial zone already being written at startup', async () => {
    const line = zone('Clearfell');
    fs.writeFileSync(file, zone('Town') + line.slice(0, -5));
    await watcher.start(file);
    fs.appendFileSync(file, line.slice(-5));
    await poll();
    expect(zones()).toEqual(['Town', 'Clearfell']);
  });

  it('decodes a multibyte character split between polls', async () => {
    const line = Buffer.from(zone('Caf\u00e9'));
    const split = line.indexOf(0xc3) + 1;
    await watcher.start(file);
    fs.appendFileSync(file, line.subarray(0, split));
    await poll();
    fs.appendFileSync(file, line.subarray(split));
    await poll();
    expect(zones()).toEqual(['Caf\u00e9']);
  });

  it('detects replacement by a different file of the same size', async () => {
    fs.writeFileSync(file, zone('East'));
    await watcher.start(file);
    fs.renameSync(file, file + '.old');
    fs.writeFileSync(file, zone('West'));
    await poll();
    expect(zones()).toEqual(['East', 'West']);
  });

  it('does not attach or leak a timer if stopped during startup', async () => {
    fs.writeFileSync(file, zone('Old'));
    const start = watcher.start(file);
    watcher.stop();
    await start;
    expect(events).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('handles a large append across buffer boundaries without replaying records', async () => {
    await watcher.start(file);
    const padding = 'x'.repeat(128 * 1024 - 10) + '\n';
    fs.appendFileSync(file, padding + zone('East') + padding + zone('West'));
    await poll();
    await poll();
    expect(zones()).toEqual(['East', 'West']);
  });

  it('can stop from an event listener during bootstrap', async () => {
    fs.writeFileSync(file, zone('East'));
    watcher.onEvent(() => watcher.stop());
    await watcher.start(file);
    expect(events.map(e => e.type)).toEqual(['zone-entered']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores an obsolete read when switching logs', async () => {
    const next = file + '.next';
    fs.writeFileSync(next, zone('New'));
    await watcher.start(file);
    fs.appendFileSync(file, zone('Old'));
    const old = poll();
    await Promise.all([old, watcher.start(next)]);
    expect(zones()).toEqual(['New']);
  });
});
