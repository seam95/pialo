import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import {
  createSystemShutdownTracker,
  downloadDesktopUpdateWithProgress,
  handleDesktopUpdatePreferenceCommand,
  isAutoUpdateSupported,
  planQuitUpdate,
  readAutoUpdateEnabled,
  startBackgroundDesktopUpdateDownload,
  tryInstallUpdateOnQuit,
} from './auto-update.mjs';

const noopLog = { info: () => {}, warn: () => {}, error: () => {} };

test('createSystemShutdownTracker tracks platform shutdown signals', () => {
  let clock = 1000;
  let committedCount = 0;
  const winTracker = createSystemShutdownTracker({
    platform: 'win32',
    graceMs: 5000,
    now: () => clock,
    onCommitted: () => { committedCount += 1; },
    log: noopLog,
  });
  const win = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  winTracker.attachWindow(win);
  assert.equal(winTracker.isActive(), false);
  win.emit('query-session-end');
  assert.equal(winTracker.isActive(), true);
  clock = 7000;
  assert.equal(winTracker.isActive(), false);
  win.emit('session-end');
  assert.equal(winTracker.isActive(), true);
  assert.equal(committedCount, 1);

  const macPower = new EventEmitter();
  const macTracker = createSystemShutdownTracker({ platform: 'darwin', graceMs: 5000, now: () => clock, log: noopLog });
  macTracker.attachApp({ powerMonitor: macPower });
  macPower.emit('shutdown');
  assert.equal(macTracker.isActive(), true);

  const linuxPower = new EventEmitter();
  let linuxCommitted = 0;
  const linuxTracker = createSystemShutdownTracker({ platform: 'linux', onCommitted: () => { linuxCommitted += 1; }, log: noopLog });
  linuxTracker.attachApp({ powerMonitor: linuxPower });
  linuxPower.emit('shutdown');
  assert.equal(linuxTracker.isActive(), true);
  assert.equal(linuxCommitted, 1);
});

test('readAutoUpdateEnabled defaults to true and isAutoUpdateSupported enforces mac signature and linux package rules', () => {
  assert.equal(readAutoUpdateEnabled(() => ({})), true);
  assert.equal(readAutoUpdateEnabled(() => ({ desktopAutoUpdateEnabled: false })), false);
  assert.equal(isAutoUpdateSupported({ app: { isPackaged: false }, platform: 'darwin' }), false);
  assert.equal(isAutoUpdateSupported({ app: { isPackaged: true, isInApplicationsFolder: () => false }, platform: 'darwin' }), false);
  assert.equal(isAutoUpdateSupported({ app: { isPackaged: true, isInApplicationsFolder: () => true }, isMacSignatureSupported: () => false, platform: 'darwin' }), false);
  assert.equal(isAutoUpdateSupported({ app: { isPackaged: true, isInApplicationsFolder: () => true }, isMacSignatureSupported: () => true, platform: 'darwin' }), true);
  assert.equal(isAutoUpdateSupported({ app: { isPackaged: true }, isLinuxPackageInstall: () => true, platform: 'linux' }), false);
  assert.equal(isAutoUpdateSupported({ app: { isPackaged: true }, isLinuxPackageInstall: () => false, platform: 'linux' }), true);
});

test('planQuitUpdate skips undownloaded, installs when not keep-running or idle, and defers when busy or unreachable', async () => {
  assert.equal(await planQuitUpdate({ release: null, keepRunning: false }), 'skip');
  assert.equal(await planQuitUpdate({ release: { downloaded: true }, keepRunning: false }), 'install');
  assert.equal(await planQuitUpdate({ release: { downloaded: true }, keepRunning: true, server: { getUpdateIdleStatus: async () => ({ state: 'idle' }) } }), 'install');
  assert.equal(await planQuitUpdate({ release: { downloaded: true }, keepRunning: true, server: { getUpdateIdleStatus: async () => ({ state: 'busy' }) } }), 'defer');
  assert.equal(await planQuitUpdate({ release: { downloaded: true }, keepRunning: true, server: { getUpdateIdleStatus: async () => { throw new Error('down'); } } }), 'defer');
});

test('startBackgroundDesktopUpdateDownload downloads once and queues recheck when pending version changes', async () => {
  let resolveFirst;
  let resolveSecond;
  const secondDone = new Promise((resolve) => { resolveSecond = resolve; });
  const downloadedVersions = [];
  const transfers = [];
  const state = {
    pendingUpdate: { version: '1.1.0', electronUpdate: {} },
    updateDownloadPromise: null,
    updateDownloadVersion: null,
  };
  const autoUpdater = {
    downloadUpdate: () => new Promise((resolve) => {
      const version = state.pendingUpdate.version;
      downloadedVersions.push(version);
      if (downloadedVersions.length === 1) {
        resolveFirst = () => resolve([`/tmp/${version}.zip`]);
      } else {
        resolve([`/tmp/${version}.zip`]);
      }
    }),
  };

  const first = startBackgroundDesktopUpdateDownload({
    app: { isPackaged: true },
    autoUpdater,
    state,
    log: noopLog,
    readAutoUpdateEnabled: () => true,
    isLinuxPackageInstall: () => false,
    platform: 'linux',
    onTransfer: (event) => {
      transfers.push(event);
      if (event.version === '1.2.0' && event.status === 'ready') resolveSecond();
    },
  });
  state.pendingUpdate = { version: '1.2.0', electronUpdate: {} };
  startBackgroundDesktopUpdateDownload({
    app: { isPackaged: true },
    autoUpdater,
    state,
    log: noopLog,
    readAutoUpdateEnabled: () => true,
    isLinuxPackageInstall: () => false,
    platform: 'linux',
    onTransfer: (event) => {
      transfers.push(event);
      if (event.version === '1.2.0' && event.status === 'ready') resolveSecond();
    },
  });
  resolveFirst();
  await first;
  await secondDone;
  assert.deepEqual(downloadedVersions, ['1.1.0', '1.2.0']);
  assert.deepEqual(transfers, [
    { version: '1.1.0', status: 'downloading' },
    { version: '1.2.0', status: 'downloading' },
    { version: '1.2.0', status: 'ready' },
  ]);
});

test('tryInstallUpdateOnQuit disables auto-relaunch and falls back if quitAndInstall does not exit', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const autoUpdater = Object.assign(new EventEmitter(), {
    autoRunAppAfterInstall: true,
    calls: [],
    quitAndInstall(silent, forceRunAfter) {
      this.calls.push([silent, forceRunAfter]);
    },
  });
  let fallbackCalls = 0;
  const state = { pendingUpdate: { version: '1.1.0', downloaded: true }, installingUpdate: false };
  const started = tryInstallUpdateOnQuit({
    app: { isPackaged: true },
    autoUpdater,
    state,
    log: noopLog,
    readAutoUpdateEnabled: () => true,
    isLinuxPackageInstall: () => false,
    platform: 'linux',
    fallbackMs: 25,
    onFallbackExit: () => { fallbackCalls += 1; },
  });
  assert.equal(started, true);
  assert.equal(autoUpdater.autoRunAppAfterInstall, false);
  assert.deepEqual(autoUpdater.calls, [[true, false]]);
  t.mock.timers.tick(30);
  assert.equal(fallbackCalls, 1);
  assert.equal(state.installingUpdate, false);
});

test('downloadDesktopUpdateWithProgress emits progress boundaries and resets taskbar progress', async () => {
  const events = [];
  const taskbar = [];
  const state = { pendingUpdate: { version: '1.1.0', electronUpdate: {} } };
  await downloadDesktopUpdateWithProgress({
    app: { isPackaged: true },
    autoUpdater: { downloadUpdate: async () => ['/tmp/pialo.AppImage'] },
    state,
    assertUpdaterCapability: () => {},
    setTaskbarProgress: (value) => taskbar.push(value),
    emitToAllWindows: (name, payload) => events.push({ name, payload }),
    mapUpdaterProgressEvent: (event) => event,
  });
  assert.deepEqual(taskbar, [0.01, -1]);
  assert.equal(events[0].name, 'pialo:update-progress');
  assert.equal(events[0].payload.event, 'Started');
  assert.equal(events[1].payload.event, 'Finished');
  assert.equal(state.pendingUpdate.downloaded, true);
});

test('handleDesktopUpdatePreferenceCommand validates channel and auto-update flags', async () => {
  const settings = { desktopUpdateChannel: 'stable', desktopAutoUpdateEnabled: true };
  let enabledHook = 0;
  let disabledHook = 0;
  const changedChannels = [];
  const run = (command, args) => handleDesktopUpdatePreferenceCommand({
    command,
    args,
    readUpdateChannel: () => settings.desktopUpdateChannel,
    isUpdateChannel: (value) => value === 'stable' || value === 'canary',
    readAutoUpdateEnabled: () => settings.desktopAutoUpdateEnabled !== false,
    isSupported: () => true,
    mutateSettingsRoot: async (mutate) => { mutate(settings); },
    onChannelChanged: (channel) => { changedChannels.push(channel); },
    onAutoUpdateEnabled: () => { enabledHook += 1; },
    onAutoUpdateDisabled: () => { disabledHook += 1; },
  });
  assert.deepEqual(await run('desktop_get_update_channel'), { channel: 'stable' });
  assert.deepEqual(await run('desktop_set_update_channel', { channel: 'canary' }), { channel: 'canary' });
  assert.deepEqual(changedChannels, ['canary']);
  await assert.rejects(() => run('desktop_set_update_channel', { channel: 'nightly' }), /Unknown update channel/);
  assert.deepEqual(await run('desktop_get_auto_update'), { enabled: true, supported: true });
  assert.deepEqual(await run('desktop_set_auto_update', { enabled: false }), { enabled: false, supported: true });
  assert.equal(enabledHook, 0);
  assert.equal(disabledHook, 1);
  assert.deepEqual(await run('desktop_set_auto_update', { enabled: true }), { enabled: true, supported: true });
  assert.equal(enabledHook, 1);
  assert.equal(disabledHook, 1);
  await assert.rejects(() => run('desktop_set_auto_update', { enabled: 'yes' }), /Invalid auto-update flag/);
  assert.equal(await run('desktop_other'), undefined);
});
