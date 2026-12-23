import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_DESKTOP_PORT,
  LAN_BIND_HOST,
  LOOPBACK_BIND_HOST,
  applyLocalServerEnv,
  chooseLocalServerPort,
  lanBlockedWarning,
  resolveLocalServerConfig,
} from './local-server-config.mjs';

test('resolveLocalServerConfig defaults to loopback and blocks LAN without a password', () => {
  const local = resolveLocalServerConfig({});
  assert.equal(local.bindHost, LOOPBACK_BIND_HOST);
  assert.equal(local.lanActive, false);
  assert.equal(local.lanBlockedReason, null);
  assert.equal(local.storedPort, null);

  const blocked = resolveLocalServerConfig({ desktopLanAccessEnabled: true, desktopUiPassword: '   ' });
  assert.equal(blocked.bindHost, LOOPBACK_BIND_HOST);
  assert.equal(blocked.lanActive, false);
  assert.equal(blocked.lanBlockedReason, 'missing-password');
  assert.match(lanBlockedWarning(blocked.lanBlockedReason), /without a desktop UI password/);

  const lan = resolveLocalServerConfig({ desktopLanAccessEnabled: true, desktopUiPassword: 'secret', desktopLocalPort: 59001 });
  assert.equal(lan.bindHost, LAN_BIND_HOST);
  assert.equal(lan.lanActive, true);
  assert.equal(lan.uiPassword, 'secret');
  assert.equal(lan.storedPort, 59001);
});

test('applyLocalServerEnv clears stale password and blocked flags', () => {
  const env = {
    PIALO_DESKTOP_LAN_ACCESS_BLOCKED_REASON: 'missing-password',
    PIALO_UI_PASSWORD: 'old',
  };
  applyLocalServerEnv(env, resolveLocalServerConfig({}), {
    webDistDir: '/dist',
    builtInSkillsDir: '/skills',
  });
  assert.equal(env.PIALO_HOST, LOOPBACK_BIND_HOST);
  assert.equal(env.PIALO_DESKTOP_LAN_ACCESS_BLOCKED_REASON, undefined);
  assert.equal(env.PIALO_UI_PASSWORD, undefined);
  assert.equal(env.PIALO_DIST_DIR, '/dist');
  assert.equal(env.PIALO_BUILTIN_SKILLS_DIR, '/skills');
});

test('chooseLocalServerPort returns an available port', async () => {
  const port = await chooseLocalServerPort(null, LOOPBACK_BIND_HOST);
  assert.equal(Number.isInteger(port) && port > 0, true);
  assert.equal(DEFAULT_DESKTOP_PORT, 57223);
});
