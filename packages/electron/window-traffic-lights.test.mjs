import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { setMacTrafficLightHeaderHeight } from './window-traffic-lights.mjs';

test('setMacTrafficLightHeaderHeight rejects invalid heights and updates window button position on macOS', (t) => {
  if (process.platform !== 'darwin') {
    t.skip('macOS-only traffic light positioning');
    return;
  }
  const positions = [];
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    setWindowButtonPosition: (pos) => positions.push(pos),
  });
  assert.throws(() => setMacTrafficLightHeaderHeight(win, 0), /Invalid header height/);
  assert.throws(() => setMacTrafficLightHeaderHeight(win, 500), /Invalid header height/);
  setMacTrafficLightHeaderHeight(win, 72);
  assert.equal(positions.length, 1);
  assert.ok(positions[0].y > 15);
});
