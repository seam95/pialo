import { expect, test } from 'bun:test';

import { internSessionRecord } from './session-record-intern';

// SAFETY: the intern only reads JSON-shaped fields, so a minimal record stands in.
const record = (id: string, title = 'A') => ({
  id,
  title,
  time: { created: 1, updated: 2 },
  tokens: { input: 1 },
} as never);

const recordWith = (id: string, parts: number[], turn?: number) => {
  const base = { id, title: 'A', time: { created: 1, updated: 2 }, tokens: { input: 1 }, parts };
  const value = turn === undefined ? base : { ...base, metadata: { pialo: { turn } } };
  // SAFETY: the intern only reads JSON-shaped fields, so a minimal record stands in.
  return value as never;
};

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
  const first = internSessionRecord('runtime', recordWith('s1', [1, 2]));
  const reordered = internSessionRecord('runtime', recordWith('s1', [2, 1]));
  expect(reordered).not.toBe(first);
  const nested = internSessionRecord('runtime', recordWith('s1', [1, 2], 1));
  expect(internSessionRecord('runtime', recordWith('s1', [1, 2], 1))).toBe(nested);
});
