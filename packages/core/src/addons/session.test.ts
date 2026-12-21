import { expect, it } from 'vitest';
import { applySession, type Session, type SessionEvent } from './session.js';

it('keeps a map across repeated zones, counts confirmed runs once and freezes summaries', () => {
  let s: Session | null = null;
  function send(event: SessionEvent, now = 100) {
    return s = applySession(s, event, now);
  }
  expect(send({ type: 'player.died' })).toBeNull();
  send({ type: 'session.started', zone: null });
  expect(send({ type: 'map.started' })?.map).toBeUndefined();
  send({ type: 'zone.entered', zone: 'A' });
  send({ type: 'map.started' });
  send({ type: 'zone.entered', zone: 'A' });
  send({ type: 'map.started' }, 120);
  send({ type: 'zone.entered', zone: 'B' });
  send({ type: 'session.started', zone: 'C' });
  expect(send({ type: 'session.stopped' })?.end).toBeUndefined();
  send({ type: 'player.levelled', level: 70 });
  send({ type: 'map.completed' }, 400);
  send({ type: 'map.completed' }, 410);
  send({ type: 'map.started' }, 420);
  send({ type: 'map.abandoned' }, 430);
  send({ type: 'map.abandoned' }, 440);
  const end = send({ type: 'session.stopped' }, 500);
  expect(end).toMatchObject({ completed: 1, abandoned: 1, totalMs: 300, level: 70,
    runs: [{ zone: 'A', start: 100, duration: 300 }], end: 500 });
  expect(send({ type: 'player.died' }, 510)).toBe(end);
  expect(send({ type: 'session.started', zone: 'A' }, 600)?.completed).toBe(0);
});

it('bounds both histories while preserving totals and undoing only recorded deaths', () => {
  let s = applySession(null, { type: 'session.started', zone: 'A' }, 1);
  expect(applySession(s, { type: 'death.undo' }, 1)).toBe(s);
  for (let at = 2; at <= 60; at += 2) {
    s = applySession(s, { type: 'player.died' }, at);
    s = applySession(s, { type: 'map.started' }, at);
    s = applySession(s, { type: 'map.completed' }, at + 1);
  }
  expect(s?.runs).toHaveLength(25);
  expect(s?.history).toHaveLength(25);
  expect(s).toMatchObject({ completed: 30, totalMs: 30, deaths: 30 });
  expect(applySession(s, { type: 'death.undo' }, 61)?.deaths).toBe(29);
});
