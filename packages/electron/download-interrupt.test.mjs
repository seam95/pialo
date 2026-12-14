import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { cancelInterruptedDownloads } from './download-interrupt.mjs';

test('cancels interrupted downloads on the default and created sessions', () => {
  const app = new EventEmitter();
  const defaultSession = new EventEmitter();
  const createdSession = new EventEmitter();
  const scheduled = [];
  cancelInterruptedDownloads(app, { defaultSession }, { schedule: (fn) => scheduled.push(fn) });
  app.emit('session-created', createdSession);

  for (const target of [defaultSession, createdSession]) {
    let state = 'progressing';
    let cancelled = 0;
    const item = Object.assign(new EventEmitter(), {
      getState: () => state,
      cancel: () => { cancelled += 1; state = 'cancelled'; },
    });
    target.emit('will-download', {}, item);
    item.emit('updated', {}, 'progressing');
    assert.equal(scheduled.length, 0);
    assert.equal(cancelled, 0);

    state = 'interrupted';
    item.emit('updated', {}, 'interrupted');
    assert.equal(scheduled.length, 1);
    assert.equal(cancelled, 0);

    scheduled.shift()();
    assert.equal(cancelled, 1);
  }
});
