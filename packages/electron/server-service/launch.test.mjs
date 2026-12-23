import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildServiceLaunchEnv, launchKeyFor, readServiceLaunch } from './launch.mjs';

test('buildServiceLaunchEnv transfers login shell env in a one-shot file and readServiceLaunch clears env keys', async () => {
  const runDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-launch-'));
  try {
    const env = buildServiceLaunchEnv({}, {
      userDataDir: runDir,
      settingsPath: path.join(runDir, 'settings.json'),
      appVersion: '0.3.0',
      buildId: '0.3.0+abc',
      packaged: true,
      resourcesPath: '/res',
      webDistDir: '/dist',
      builtInSkillsDir: '/skills',
      loginShellEnv: { FOO: 'bar' },
      keepRunning: true,
      leaseGraceMs: 2500,
    }, runDir);
    const snapshotPath = env.PIALO_SERVICE_LOGIN_SHELL_ENV;
    assert.ok(snapshotPath);

    const parsed = readServiceLaunch(env);
    assert.deepEqual(parsed.loginShellEnv, { FOO: 'bar' });
    assert.equal(parsed.keepRunning, true);
    assert.equal(parsed.leaseGraceMs, 2500);
    assert.equal(env.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(env.PIALO_SERVICE_USER_DATA, undefined);
    await assert.rejects(() => fs.access(snapshotPath));

    const keyA = launchKeyFor('/a/settings.json', { bindHost: '127.0.0.1', uiPassword: null, lanActive: false });
    const keyB = launchKeyFor('/a/settings.json', { bindHost: '0.0.0.0', uiPassword: 'pw', lanActive: true });
    assert.notEqual(keyA, keyB);
  } finally {
    await fs.rm(runDir, { recursive: true, force: true });
  }
});
