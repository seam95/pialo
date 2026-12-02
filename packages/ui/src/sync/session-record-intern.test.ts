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

test('caps retained distinct versions per session and continues interning cleanly across evictions', () => {
  const first = internSessionRecord('runtime-cap', record('s_cap', 'v1'));
  for (let idx = 2; idx <= 6; idx += 1) {
    internSessionRecord('runtime-cap', record('s_cap', `v${idx}`));
  }
  const latest = internSessionRecord('runtime-cap', record('s_cap', 'v6'));
  expect(latest.title).toBe('v6');
  // v1 was evicted past MAX_VERSIONS (4), so re-interning v1 creates a new instance.
  expect(internSessionRecord('runtime-cap', record('s_cap', 'v1'))).not.toBe(first);
});
