import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  createRequestGate,
  installedAppIdentity,
  isServerServiceEnabled,
  resolveServiceEntry,
  serverServiceSwitch,
  serviceBuildId,
  serviceBuildIdForInstall,
} from './desktop.mjs';

test('server service runs by default only in packaged non-AppImage builds', () => {
  assert.equal(isServerServiceEnabled({ env: {}, packaged: true, platform: 'darwin' }), true);
  assert.equal(isServerServiceEnabled({ env: {}, packaged: true, platform: 'win32' }), true);
  assert.equal(isServerServiceEnabled({ env: {}, packaged: true, platform: 'linux' }), true);
  assert.equal(isServerServiceEnabled({ env: { APPIMAGE: '/tmp/Pialo.AppImage' }, packaged: true, platform: 'linux' }), false);
  assert.equal(isServerServiceEnabled({ env: {}, packaged: false, platform: 'darwin' }), false);
});

test('PIALO_DESKTOP_SERVICE overrides the default server service selection', () => {
  assert.equal(isServerServiceEnabled({ env: { PIALO_DESKTOP_SERVICE: '0' }, packaged: true, platform: 'darwin' }), false);
  assert.equal(isServerServiceEnabled({ env: { PIALO_DESKTOP_SERVICE: '1' }, packaged: false, platform: 'darwin' }), true);
  assert.equal(serverServiceSwitch({ PIALO_DESKTOP_SERVICE: '0' }), 'off');
  assert.equal(serverServiceSwitch({ PIALO_DESKTOP_SERVICE: '1' }), 'on');
  assert.equal(serverServiceSwitch({ PIALO_DESKTOP_SERVICE: 'yes' }), 'default');
});

test('resolveServiceEntry prefers bundled service.mjs over source layout', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-entry-'));
  try {
    assert.equal(resolveServiceEntry(dir), path.join(dir, 'server-service', 'service.mjs'));
    const bundled = path.join(dir, 'service.mjs');
    fs.writeFileSync(bundled, 'export {};');
    assert.equal(resolveServiceEntry(dir), bundled);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('serviceBuildId changes with server-build.json and falls back when invalid', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-build-id-'));
  try {
    const entry = path.join(dir, 'service.mjs');
    fs.writeFileSync(entry, 'export {};');
    const withoutServerBuild = serviceBuildId('0.3.0', entry);
    fs.writeFileSync(path.join(dir, 'server-build.json'), JSON.stringify({ server: 'aaaa' }));
    const first = serviceBuildId('0.3.0', entry);
    fs.writeFileSync(path.join(dir, 'server-build.json'), JSON.stringify({ server: 'bbbb' }));
    const second = serviceBuildId('0.3.0', entry);
    assert.notEqual(first, withoutServerBuild);
    assert.notEqual(second, first);
    assert.equal(second.startsWith(withoutServerBuild), true);
    fs.writeFileSync(path.join(dir, 'server-build.json'), '{"server":7}');
    assert.equal(serviceBuildId('0.3.0', entry), withoutServerBuild);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('installedAppIdentity tracks app.asar and main executable replacement', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-install-id-'));
  try {
    assert.equal(installedAppIdentity('', ''), null);
    assert.equal(installedAppIdentity(dir, ''), null);

    const asar = path.join(dir, 'app.asar');
    const executable = path.join(dir, 'Pialo');
    fs.writeFileSync(asar, 'asar-v1');
    fs.writeFileSync(executable, 'exec-v1');

    const initial = installedAppIdentity(dir, executable);
    assert.equal(typeof initial, 'string');
    assert.equal(installedAppIdentity(dir, executable), initial);

    const nextAsar = path.join(dir, 'app.asar.next');
    fs.writeFileSync(nextAsar, 'asar-v2');
    fs.renameSync(nextAsar, asar);
    const afterAsarReplace = installedAppIdentity(dir, executable);
    assert.notEqual(afterAsarReplace, initial);

    const nextExecutable = path.join(dir, 'Pialo.next');
    fs.writeFileSync(nextExecutable, 'exec-v2');
    fs.renameSync(nextExecutable, executable);
    const afterExecReplace = installedAppIdentity(dir, executable);
    assert.notEqual(afterExecReplace, afterAsarReplace);

    assert.equal(installedAppIdentity(dir, path.join(dir, 'missing')), afterExecReplace.split('|')[0]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('serviceBuildIdForInstall folds install identity into buildId deterministically', () => {
  assert.equal(serviceBuildIdForInstall('0.3.0+abc', null), '0.3.0+abc');
  assert.equal(serviceBuildIdForInstall('0.3.0+abc', ''), '0.3.0+abc');

  const first = serviceBuildIdForInstall('0.3.0+abc', '1:2:100|1:3:100');
  assert.match(first, /^0\.3\.0\+abc@[0-9a-f]{12}$/);
  assert.equal(serviceBuildIdForInstall('0.3.0+abc', '1:2:100|1:3:100'), first);
  assert.notEqual(serviceBuildIdForInstall('0.3.0+abc', '1:2:100|1:4:200'), first);
});

test('createRequestGate releases held requests on open and cancels after close', async () => {
  const calls = [];
  let listener = null;
  const webRequest = {
    onBeforeRequest: (...args) => {
      calls.push(args);
      listener = args.length === 1 ? args[0] : args[1];
    },
  };
  const openGate = createRequestGate(webRequest, 4567);
  const allowed = await new Promise((resolve) => {
    listener({}, resolve);
    openGate.open();
  });
  assert.deepEqual(allowed, {});
  assert.equal(calls.at(-1)?.[0], null);

  const closeGate = createRequestGate(webRequest, 4567);
  const closeListener = listener;
  const verdict = await new Promise((resolve) => {
    closeListener({}, resolve);
    closeGate.close();
  });
  assert.deepEqual(verdict, { cancel: true });
  assert.equal(calls.at(-1)?.[0], null);
  const late = await new Promise((resolve) => closeListener({}, resolve));
  assert.deepEqual(late, { cancel: true });
  const countAfterClose = calls.length;
  closeGate.close();
  assert.equal(calls.length, countAfterClose);
});
