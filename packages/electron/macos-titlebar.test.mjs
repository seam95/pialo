import assert from 'node:assert/strict';
import test from 'node:test';
import { macTrafficLightPositionForHeader } from './macos-titlebar.mjs';

test('macTrafficLightPositionForHeader centers traffic lights when header height scales', () => {
  assert.deepEqual(macTrafficLightPositionForHeader(48, 26), { x: 14, y: 15 });
  assert.deepEqual(macTrafficLightPositionForHeader(72, 26), { x: 14, y: 27 });
  assert.deepEqual(macTrafficLightPositionForHeader(56, 15), { x: 16, y: 17 });
  assert.deepEqual(macTrafficLightPositionForHeader(76, 15), { x: 16, y: 27 });
  assert.deepEqual(macTrafficLightPositionForHeader(24, 26), { x: 14, y: 15 });
});
