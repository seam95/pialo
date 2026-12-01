import { expect, test } from 'bun:test';

import { internSessionRecord } from './session-record-intern';

// SAFETY: the intern only reads JSON-shaped fields, so a minimal record stands in.
const record = (id: string, title = 'A', extra: object = {}) => ({
  id,
  title,
  time: { created: 1, updated: 2 },
  tokens: { input: 1 },
  ...extra,
} as never);

test('an equal record reuses the previous object', () => {
  const first = internSessionRecord('runtime', record('s1'));
  const second = internSessionRecord('runtime', record('s1'));
  expect(second).toBe(first);
});

test('a changed field returns the new record', () => {
  const first = internSessionRecord('runtime', record('s1', 'A'));
  const second = internSessionRecord('runtime', record('s1', 'B'));
  expect(second).not.toBe(first);
  expect(second.title).toBe('B');
});

test('different runtimes never share a record', () => {
  const first = internSessionRecord('a', record('s1'));
  const second = internSessionRecord('b', record('s1'));
  expect(second).not.toBe(first);
});

test('nested changes replace the record and arrays compare in order', () => {
  const first = internSessionRecord('runtime', record('s1', 'A', { parts: [1, 2] }));
  const reordered = internSessionRecord('runtime', record('s1', 'A', { parts: [2, 1] }));
  expect(reordered).not.toBe(first);
  const nested = internSessionRecord('runtime', record('s1', 'A', { parts: [1, 2], metadata: { pialo: { turn: 1 } } }));
  expect(internSessionRecord('runtime', record('s1', 'A', { parts: [1, 2], metadata: { pialo: { turn: 1 } } }))).toBe(nested);
});
