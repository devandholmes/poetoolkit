import { expect, it } from 'vitest';
import sample from '../../../../examples/routes/essentials.json';
import fast from '../../../../examples/routes/fast.json';
import { compareVersions, decodeRoute, matchingCards, reconcile, ROUTE_LIMIT } from './routes.js';

const parse = (raw: string) => decodeRoute(new TextEncoder().encode(raw));
const read = (obj: unknown) => parse(JSON.stringify(obj));
const card = sample.cards[0];

it('keeps route progress independent across authors and repeated transitions', () => {
  const a = read(sample);
  const b = read(fast);
  const progress = reconcile(a);
  progress.done.push('clearfell:beira', 'clearfell:reward');
  progress.hidden.push('clearfell:beira');
  progress.positions = { clearfell: [0, 1], gone: [1, 1] };
  expect(matchingCards(a, null)).toEqual([]);
  expect(matchingCards(a, ' Clearfell ')).toEqual(matchingCards(a, 'Clearfell'));
  expect(matchingCards(a, 'Clearfell Encampment')).toEqual([]);
  expect(reconcile(b).done).toEqual([]);
  expect(reconcile(b, progress)).toEqual({
    done: ['clearfell:beira'], hidden: ['clearfell:beira'], positions: { clearfell: [0, 1] },
  });
  expect(progress.done).toHaveLength(2);
});

it('rejects ambiguous, oversized and invalid UTF-8 input', () => {
  const raw = JSON.stringify(sample);
  for (const text of [raw.replace('"id"', '"\\u0069d":"other","id"'),
    raw.replace('"zone"', '"zone":"other","zone"'), '['.repeat(9), '{}', '"oops']) {
    expect(() => parse(text)).toThrow('INVALID_PACKAGE');
  }
  expect(() => decodeRoute(new Uint8Array([255]))).toThrow();
  expect(() => decodeRoute(new Uint8Array(ROUTE_LIMIT + 1))).toThrow();
  expect(read({ ...sample, name: 'Say "hi" {here}' }).name).toContain('"hi"');
});

it('checks strict keys, unique IDs, permissions and version boundaries', () => {
  for (const patch of [{ id: 'pob' }, { id: '../etc' }, { permissions: ['network'] },
    { permissions: [] }, { schemaVersion: 2 }, { requiresHostApi: 2 }, { script: '' },
    { version: '01.0.0' }, { version: '65536.0.0' }, { name: 'x'.repeat(81) },
    { name: 'x\ny' }, { cards: [card, card] }, { cards: [{ ...card, css: '' }] },
    { cards: [{ ...card, items: [card.items[0], card.items[0]] }] }]) {
    expect(() => read({ ...sample, ...patch })).toThrow('INVALID_PACKAGE');
  }
  expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
  expect(compareVersions('0.0.0', '1.0.0')).toBeLessThan(0);
  expect(compareVersions('1.0.1', '1.0.1')).toBe(0);
});
