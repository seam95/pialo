import assert from 'node:assert/strict';
import test from 'node:test';
import {
  KEEP_RUNNING_SETTING,
  backgroundServerBlockedReason,
  createBackgroundServer,
  createServerServiceCommands,
} from './background.mjs';

test('desktopKeepServerRunning defaults to false and respects AppImage block', async () => {
  const settings = {};
  const bg = createBackgroundServer({
    isServiceEnabled: () => true,
    readSettingsRoot: () => settings,
    mutateSettingsRoot: async (mutator) => mutator(settings),
    env: {},
  });
  assert.equal(bg.blockedReason(), null);
  assert.equal(bg.keepsRunning(), false);

  await bg.setKeepsRunning(true);
  assert.equal(settings[KEEP_RUNNING_SETTING], true);
  assert.equal(bg.keepsRunning(), true);

  assert.equal(backgroundServerBlockedReason({ serviceEnabled: false, env: {} }), 'unsupported');
  assert.equal(backgroundServerBlockedReason({ serviceEnabled: true, env: { APPIMAGE: '/tmp/Pialo.AppImage' } }), 'appimage');

  const appImageBg = createBackgroundServer({
    isServiceEnabled: () => true,
    readSettingsRoot: () => ({ [KEEP_RUNNING_SETTING]: true }),
    mutateSettingsRoot: async () => {},
    env: { APPIMAGE: '/tmp/Pialo.AppImage' },
  });
  assert.equal(appImageBg.keepsRunning(), false);

  let quitCalls = 0;
  let notifyCalls = 0;
  const invoke = createServerServiceCommands({
    background: bg,
    getHandle: () => ({
      getServiceStatus: async () => ({ startedAt: 42 }),
      restart: async () => true,
    }),
    quitAndStopServer: () => { quitCalls += 1; },
    onKeepRunningChanged: () => { notifyCalls += 1; },
  });
  assert.deepEqual(await invoke('desktop_server_service_status'), {
    supported: true,
    keepRunning: true,
    blockedReason: null,
    running: true,
    startedAt: 42,
  });
  assert.deepEqual(await invoke('desktop_server_set_keep_running', { enabled: false }), { keepRunning: false });
  assert.equal(notifyCalls, 1);
  assert.equal(await invoke('desktop_server_restart'), true);
  assert.equal(await invoke('desktop_server_quit_and_stop'), true);
  assert.equal(quitCalls, 1);
});
