import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createUpdateTransfer } from './update-transfer.mjs';

test('createUpdateTransfer publishes matching transfers, progress, downloaded release, and resets', () => {
  const events = [];
  const taskbar = [];
  const noted = [];
  const downloaded = [];
  const state = {
    updaterChannel: 'stable',
    pendingUpdate: { version: '2.0.0' },
    updateDownloadVersion: '2.0.0',
  };
  const transfer = createUpdateTransfer({
    state,
    emitToAllWindows: (name, payload) => events.push({ name, payload }),
  });
  const autoUpdater = new EventEmitter();
  transfer.attach({
    autoUpdater,
    log: { info: () => {}, error: () => {} },
    setTaskbarProgress: (value) => taskbar.push(value),
    mapUpdaterProgressEvent: (event) => event,
    idleUpdateController: { noteRelease: (release) => noted.push(release) },
    onDownloaded: (release) => downloaded.push(release),
  });

  transfer.publish({ version: '1.9.0', status: 'downloading' });
  assert.equal(events.length, 0);

  transfer.publish({ version: '2.0.0', status: 'downloading' });
  autoUpdater.emit('download-progress', { transferred: 50, total: 100, bytesPerSecond: 12 });
  assert.deepEqual(transfer.snapshot('2.0.0'), {
    version: '2.0.0',
    status: 'downloading',
    progress: { downloaded: 50, total: 100 },
  });
  assert.equal(taskbar.at(-1), 0.5);
  assert.equal(events.some((entry) => entry.name === 'pialo:update-progress'), true);

  autoUpdater.emit('update-downloaded', { version: '2.0.0', downloadedFile: '/tmp/pialo.zip' });
  assert.equal(state.pendingUpdate.downloaded, true);
  assert.deepEqual(noted, [{ version: '2.0.0', channel: 'stable' }]);
  assert.deepEqual(downloaded, [{ version: '2.0.0', channel: 'stable' }]);
  assert.deepEqual(events.at(-1), {
    name: 'pialo:update-downloaded',
    payload: { version: '2.0.0', channel: 'stable' },
  });
  assert.equal(taskbar.at(-1), -1);

  transfer.reset();
  assert.equal(transfer.snapshot('2.0.0'), null);
});
