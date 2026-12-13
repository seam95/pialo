import assert from 'node:assert/strict';
import test from 'node:test';

import { assertMacUpdaterWritable, assertUpdaterCapability, enableMacosDirectContentsUpdates, inspectMacCodeSignature, macAppBundlePath } from './updater-capability.mjs';

test('preserves updater behavior outside packaged Linux', () => {
  assert.doesNotThrow(() => assertUpdaterCapability({ platform: 'darwin', packaged: true }));
  assert.doesNotThrow(() => assertUpdaterCapability({ platform: 'win32', packaged: true }));
  assert.doesNotThrow(() => assertUpdaterCapability({ platform: 'linux', packaged: false }));
});

test('rejects packaged Linux execution outside an AppImage or an installed package', () => {
  assert.throws(
    () => assertUpdaterCapability({ platform: 'linux', packaged: true, appImagePath: '', packageType: '' }),
    /Start Pialo from its \.AppImage file or install a package/,
  );
  assert.throws(
    () => assertUpdaterCapability({ platform: 'linux', packaged: true, appImagePath: '', packageType: 'pacman' }),
    /install a package/,
  );
});

test('accepts installed .deb and .rpm packages', () => {
  for (const packageType of ['deb', 'rpm']) {
    assert.doesNotThrow(() => assertUpdaterCapability({ platform: 'linux', packaged: true, appImagePath: '', packageType }));
  }
});

test('rejects missing and non-writable AppImages with actionable errors', () => {
  assert.throws(
    () => assertUpdaterCapability({
      platform: 'linux',
      packaged: true,
      appImagePath: '/opt/Pialo.AppImage',
      stat: () => { throw new Error('missing'); },
    }),
    /cannot be found.*valid \.AppImage file/,
  );
  assert.throws(
    () => assertUpdaterCapability({
      platform: 'linux',
      packaged: true,
      appImagePath: '/opt/Pialo.AppImage',
      stat: () => ({ isFile: () => true }),
      access: () => { throw new Error('read-only'); },
    }),
    /not writable.*grant write permission/,
  );
});

test('accepts a writable packaged AppImage', () => {
  assert.doesNotThrow(() => assertUpdaterCapability({
    platform: 'linux',
    packaged: true,
    appImagePath: '/home/user/Pialo.AppImage',
    stat: () => ({ isFile: () => true }),
    access: () => {},
  }));
});

test('does not ask for elevation when the app bundle is writable but /Applications is not', () => {
  const accessed = [];
  const bundle = assertMacUpdaterWritable({
    platform: 'darwin',
    packaged: true,
    execPath: '/Applications/Pialo.app/Contents/MacOS/Pialo',
    access: (target) => {
      accessed.push(target);
      if (target === '/Applications') throw new Error('EACCES');
    },
  });

  assert.equal(macAppBundlePath('/Applications/Pialo.app/Contents/MacOS/Pialo'), '/Applications/Pialo.app');
  assert.equal(bundle, '/Applications/Pialo.app');
  assert.deepEqual(accessed, ['/Applications/Pialo.app']);
});

test('refuses a macOS update when the app bundle itself is read-only', () => {
  assert.throws(
    () => assertMacUpdaterWritable({
      platform: 'darwin',
      packaged: true,
      execPath: '/Applications/Pialo.app/Contents/MacOS/Pialo',
      access: () => { throw new Error('EACCES'); },
    }),
    /Pialo\.app is not writable.*grant write permission/,
  );
});

test('requires a bundle path on macOS and leaves other platforms alone', () => {
  assert.throws(
    () => assertMacUpdaterWritable({
      platform: 'darwin',
      packaged: true,
      execPath: '/tmp/Pialo',
      access: () => {},
    }),
    /packaged Pialo\.app bundle/,
  );
  assert.equal(assertMacUpdaterWritable({ platform: 'win32', packaged: true }), null);
  assert.equal(assertMacUpdaterWritable({ platform: 'darwin', packaged: false }), null);
});

test('resolves nested .app bundles instead of an ancestor .app directory name', () => {
  assert.equal(
    macAppBundlePath('/Users/me/Apps.app/Pialo.app/Contents/MacOS/Pialo', '/'),
    '/Users/me/Apps.app/Pialo.app',
  );
  assert.equal(
    macAppBundlePath('/Applications/Pialo.app/Contents/Frameworks/Helper.app/Contents/MacOS/Helper', '/'),
    '/Applications/Pialo.app/Contents/Frameworks/Helper.app',
  );
});

test('enables macOS direct Contents updates only when parent folder is protected and bundle is writable with plain permissions', () => {
  const defaults = new Map();
  const app = { getPath: () => '/Applications/Pialo.app/Contents/MacOS/Pialo' };
  const systemPreferences = {
    getUserDefault: (key) => defaults.get(key) ?? '',
    setUserDefault: (key, _type, value) => defaults.set(key, value),
  };
  const access = (target) => {
    if (target === '/Applications') throw new Error('EACCES');
  };
  const list = () => 'drwxr-xr-x@ 3 root wheel - 96 Pialo.app\ndrwxr-xr-x 6 me staff - 192 Contents\n';

  assert.equal(enableMacosDirectContentsUpdates({
    app,
    systemPreferences,
    platform: 'darwin',
    access,
    realpath: (value) => value,
    list,
  }), true);
  assert.equal(defaults.get('SquirrelMacEnableDirectContentsWrite'), true);

  defaults.set('SquirrelMacEnableDirectContentsWrite', false);
  assert.equal(enableMacosDirectContentsUpdates({
    app,
    systemPreferences,
    platform: 'darwin',
    access,
    realpath: (value) => value,
    list,
  }), false);
  assert.equal(defaults.get('SquirrelMacEnableDirectContentsWrite'), false);

  defaults.clear();
  assert.equal(enableMacosDirectContentsUpdates({
    app,
    systemPreferences,
    platform: 'darwin',
    access,
    realpath: (value) => value,
    list: () => 'drwxrwxrwt 3 root wheel - 96 Pialo.app\ndrwxr-xr-x 6 me staff - 192 Contents\n',
  }), false);
  assert.equal(defaults.has('SquirrelMacEnableDirectContentsWrite'), false);
});

test('classifies macOS ad-hoc, unsigned, and certificate-signed app bundles for auto-update support', () => {
  assert.deepEqual(
    inspectMacCodeSignature({ platform: 'win32', packaged: true }),
    { supported: true, adhoc: false, signed: true },
  );
  assert.deepEqual(
    inspectMacCodeSignature({ platform: 'darwin', packaged: false }),
    { supported: true, adhoc: false, signed: true },
  );
  assert.deepEqual(
    inspectMacCodeSignature({
      platform: 'darwin',
      packaged: true,
      execPath: '/Applications/Pialo.app/Contents/MacOS/Pialo',
      runCodesign: () => ({
        status: 0,
        stdout: '',
        stderr: 'CodeDirectory v=20500 flags=0x10002(adhoc,runtime)\nSignature=adhoc\nTeamIdentifier=not set\n',
      }),
    }),
    { supported: false, adhoc: true, signed: true },
  );
  assert.deepEqual(
    inspectMacCodeSignature({
      platform: 'darwin',
      packaged: true,
      execPath: '/Applications/Pialo.app/Contents/MacOS/Pialo',
      runCodesign: () => ({
        status: 1,
        stdout: '',
        stderr: '/Applications/Pialo.app: code object is not signed at all\n',
      }),
    }),
    { supported: false, adhoc: false, signed: false },
  );
  assert.deepEqual(
    inspectMacCodeSignature({
      platform: 'darwin',
      packaged: true,
      execPath: '/Applications/Pialo.app/Contents/MacOS/Pialo',
      runCodesign: () => ({
        status: 1,
        stdout: '',
        stderr: '/Applications/Pialo.app: invalid signature (code or signature have been modified)\n',
      }),
    }),
    { supported: false, adhoc: false, signed: false },
  );
  assert.deepEqual(
    inspectMacCodeSignature({
      platform: 'darwin',
      packaged: true,
      execPath: '/Applications/Pialo.app/Contents/MacOS/Pialo',
      runCodesign: () => ({
        status: 0,
        stdout: '',
        stderr: 'Authority=Apple Development: Example (TEAM123)\nTeamIdentifier=TEAM123\n',
      }),
    }),
    { supported: true, adhoc: false, signed: true },
  );
});
