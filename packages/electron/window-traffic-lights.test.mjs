import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { setMacTrafficLightHeaderHeight } from './window-traffic-lights.mjs';

test('setMacTrafficLightHeaderHeight rejects untrusted senders and invalid heights and updates button position on macOS', (t) => {
  if (process.platform !== 'darwin') {
    t.skip('macOS-only traffic light positioning');
    return;
  }
  const positions = [];
  const mainFrame = { url: 'pialo-ui://app/index.html' };
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    webContents: { mainFrame },
    setWindowButtonPosition: (pos) => positions.push(pos),
  });
  const allowedUrls = () => ['pialo-ui://app/index.html'];
  assert.throws(() => setMacTrafficLightHeaderHeight(win, { url: 'https://evil.example/' }, 48, allowedUrls), /IPC not available/);
  assert.throws(() => setMacTrafficLightHeaderHeight(win, { url: 'pialo-ui://app/index.html' }, 48, allowedUrls), /IPC not available/);
  assert.throws(() => setMacTrafficLightHeaderHeight(win, mainFrame, 0, allowedUrls), /Invalid header height/);
  assert.throws(() => setMacTrafficLightHeaderHeight(win, mainFrame, 500, allowedUrls), /Invalid header height/);
  setMacTrafficLightHeaderHeight(win, mainFrame, 72, allowedUrls);
  assert.equal(positions.length, 1);
  assert.ok(positions[0].y > 15);
});
