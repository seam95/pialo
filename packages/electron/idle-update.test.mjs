import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIdleUpdateQueue } from './idle-update.mjs';

const createManualTimers = () => {
  let nextId = 1;
  const timers = new Map();
  return {
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id);
    },
    runNext: async () => {
      const first = timers.entries().next();
      if (first.done) return false;
      const [id, entry] = first.value;
      timers.delete(id);
      entry.fn();
      await Promise.resolve();
      return true;
    },
    count: () => timers.size,
  };
};

test('createIdleUpdateQueue counts down while idle, resets when busy, and installs once idle completes', async () => {
  const timers = createManualTimers();
  let idle = false;
  let installed = 0;
  let closed = 0;
  const queue = createIdleUpdateQueue({
    readIdle: async () => ({ state: idle ? 'idle' : 'busy' }),
    install: async () => { installed += 1; },
    closeCountdown: () => { closed += 1; },
    countdownMs: 1000,
    pollMs: 2000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  await queue.queue({ version: '2.0.0', channel: 'stable' });
  assert.equal(queue.snapshot().phase, 'waiting');

  idle = true;
  await timers.runNext();
  await queue.settled();
  assert.equal(queue.snapshot().phase, 'counting');
  assert.equal(queue.snapshot().remainingMs, 1000);

  idle = false;
  await timers.runNext();
  await queue.settled();
  assert.equal(queue.snapshot().phase, 'waiting');
  assert.equal(closed, 1);

  idle = true;
  await timers.runNext();
  await queue.settled();
  assert.equal(queue.snapshot().phase, 'counting');

  await timers.runNext();
  await queue.settled();
  assert.equal(installed, 1);
  assert.equal(queue.snapshot().phase, 'idle');
});

test('createIdleUpdateQueue handles suspend/resume, release changes, and stop', async () => {
  const timers = createManualTimers();
  const queue = createIdleUpdateQueue({
    readIdle: async () => ({ state: 'idle' }),
    install: async () => {},
    countdownMs: 1000,
    pollMs: 2000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  await queue.queue({ version: '2.0.0', channel: 'stable' });
  assert.equal(queue.snapshot().phase, 'counting');
  queue.noteSuspend();
  assert.equal(queue.snapshot().phase, 'waiting');
  assert.equal(timers.count(), 0);
  await queue.noteResume();
  assert.equal(queue.snapshot().phase, 'counting');

  queue.noteRelease({ version: '2.1.0', channel: 'stable' });
  assert.equal(queue.snapshot().phase, 'idle');
  assert.equal(queue.snapshot().version, null);

  queue.stop();
  await assert.rejects(() => queue.beginInstall(), /Pialo is quitting/);
});
