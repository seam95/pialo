import assert from 'node:assert/strict';
import test from 'node:test';

import { assertMacUpdaterWritable, assertUpdaterCapability, macAppBundlePath } from './updater-capability.mjs';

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
