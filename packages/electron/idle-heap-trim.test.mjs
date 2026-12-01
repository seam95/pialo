import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createIdleHeapTrim, takeGc } from './idle-heap-trim.mjs';

const MB = 1024 * 1024;

const createHarness = ({ heapTotal = 200 * MB, heapUsed = 100 * MB, onCollect } = {}) => {
  let time = 0;
  let nextTimerId = 1;
  const timers = new Map();
  let pendingRecords = 0;
  let gcListener = null;
  let usage = { heapTotal, heapUsed };
  const collections = [];

  const schedule = (callback, delayMs) => {
    const id = nextTimerId++;
    timers.set(id, { at: time + delayMs, callback });
    return id;
  };
  const cancel = (id) => {
    timers.delete(id);
  };
  const advance = (ms) => {
    const target = time + ms;
    for (;;) {
      let due = null;
      for (const [id, timer] of timers) {
        if (timer.at <= target && (due === null || timer.at < due.timer.at)) due = { id, timer };
      }
      if (due === null) break;
      timers.delete(due.id);
      time = due.timer.at;
      due.timer.callback();
    }
    time = target;
  };

  const observer = {
    takeRecords: () => {
      const count = pendingRecords;
      pendingRecords = 0;
      return new Array(count).fill({});
    },
    disconnect: () => {
      gcListener = null;
    },
  };

  const emitGc = () => {
    // The observer delivered the entry to its callback, so takeRecords is empty.
    pendingRecords = 0;
    gcListener?.();
  };

  // An entry the observer holds but has not delivered to its callback yet.
  const recordGc = () => {
    pendingRecords += 1;
  };

  const memoryUsage = () => ({ ...usage });
  const collect = () => {
    collections.push({ at: time });
    if (onCollect) usage = { ...usage, ...onCollect(collections.length) };
  };

  const trim = createIdleHeapTrim({
    now: () => time,
    schedule,
    cancel,
    memoryUsage,
    collect,
    observe: (onGc) => {
      gcListener = onGc;
      return observer;
    },
  });

  return {
    trim,
    advance,
    emitGc,
    recordGc,
    collections,
    setUsage: (next) => {
      usage = { ...usage, ...next };
    },
    timers,
  };
};

test('trims once the process has been quiet for three seconds with enough slack', () => {
  const harness = createHarness();
  harness.trim.start();
  harness.advance(2_999);
  assert.equal(harness.collections.length, 0);
  harness.advance(1);
  assert.equal(harness.collections.length, 1);
});

test('a GC during the quiet window postpones the trim', () => {
  const harness = createHarness();
  harness.trim.start();
  harness.advance(1_000);
  harness.emitGc();
  harness.advance(2_999);
  assert.equal(harness.collections.length, 0);
  harness.advance(1);
  assert.equal(harness.collections.length, 1);
});

test('an undelivered GC record taken before the check stops a trim', () => {
  const harness = createHarness();
  harness.trim.start();
  harness.advance(2_500);
  harness.recordGc();
  harness.advance(500);
  assert.equal(harness.collections.length, 0);
});

test('less than 16 MB of collectable slack does not trim', () => {
  const harness = createHarness({ heapTotal: 110 * MB, heapUsed: 100 * MB });
  harness.trim.start();
  harness.advance(60_000);
  assert.equal(harness.collections.length, 0);
});

test('a trim waits out the 30 second interval before running again', () => {
  const harness = createHarness({
    // Returns the heap to a 16 MB floor, then leaves room again on the next pass.
    onCollect: (count) => (count === 1 ? { heapTotal: 116 * MB } : {}),
  });
  harness.trim.start();
  harness.advance(3_000);
  assert.equal(harness.collections.length, 1);

  // A GC one tick after the trim must not start a new one.
  harness.advance(1);
  harness.emitGc();
  harness.advance(2_999);
  assert.equal(harness.collections.length, 1);

  // The interval ends at 33 s; the heap is back above the threshold.
  harness.setUsage({ heapUsed: 80 * MB });
  harness.advance(27_000);
  assert.equal(harness.collections.length, 2);
});

test('a baseline V8 cannot return stops the trim from spinning', () => {
  const harness = createHarness();
  harness.trim.start();
  harness.advance(3_000);
  assert.equal(harness.collections.length, 1);
  // Nothing was returned, so the same slack is now the unreturned baseline.
  for (let round = 0; round < 3; round += 1) {
    harness.emitGc();
    harness.advance(30_000);
  }
  assert.equal(harness.collections.length, 1);
});

test('the unreturned baseline drops when the heap watermark falls', () => {
  const harness = createHarness();
  harness.trim.start();
  harness.advance(3_000);
  assert.equal(harness.collections.length, 1);

  // The heap grows into the unreturned baseline: the raw slack falls below it.
  harness.setUsage({ heapUsed: 120 * MB });
  harness.emitGc();
  harness.advance(30_000);
  assert.equal(harness.collections.length, 1);

  // The heap falls back, so the slack above the lowered baseline is large again.
  harness.setUsage({ heapUsed: 60 * MB });
  harness.emitGc();
  harness.advance(30_000);
  assert.equal(harness.collections.length, 2);
});

test('taking gc from a throwaway context leaves no global gc behind', () => {
  assert.equal(typeof globalThis.gc, 'undefined');
  takeGc();
  assert.equal(typeof globalThis.gc, 'undefined');
});
