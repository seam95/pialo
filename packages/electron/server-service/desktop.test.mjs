import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequestGate, isServerServiceEnabled, resolveServiceEntry, serverServiceSwitch, serviceBuildId } from './desktop.mjs';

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

test('createRequestGate clears the webRequest hook on close', async () => {
  const calls = [];
  let listener = null;
  const webRequest = {
    onBeforeRequest: (...args) => {
      calls.push(args);
      listener = args.length === 1 ? args[0] : args[1];
    },
  };
  const gate = createRequestGate(webRequest, 4567);
  assert.equal(typeof listener, 'function');
  const verdict = await new Promise((resolve) => {
    listener({}, resolve);
    gate.close();
  });
  assert.deepEqual(verdict, { cancel: true });
  assert.equal(calls.at(-1)?.[0], null);
  gate.close();
  assert.equal(calls.length, 2);
});
