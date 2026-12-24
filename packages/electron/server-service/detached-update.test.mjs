import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { checkDetachedDesktopUpdate } from './detached-update.mjs';

const STABLE_GITHUB = 'https://github.com/seam95/pialo/releases/latest/download/';
const CANARY_GITHUB = 'https://github.com/seam95/pialo/releases/download/canary/';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const serve = (manifests) => {
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push({ url, method: init?.method ?? 'GET' });
    const version = manifests[url];
    return version
      ? new Response(`version: ${version}\nfiles: []\nreleaseDate: '2026-12-18T20:17:09.683Z'\n`)
      : new Response('', { status: 404 });
  };
  return requests;
};

const linux = { platform: 'linux', architecture: 'x64', environment: {} };

test('checkDetachedDesktopUpdate returns disabled when updater feed is disabled or invalid', async () => {
  const requests = serve({});
  const disabled = await checkDetachedDesktopUpdate({
    ...linux,
    currentVersion: '0.3.0',
    environment: { PIALO_DISABLE_UPDATER: '1' },
  });
  assert.deepEqual(disabled, {
    available: false,
    currentVersion: '0.3.0',
    version: null,
    body: null,
    date: null,
    disabled: true,
  });
  assert.equal(requests.length, 0);
});

test('checkDetachedDesktopUpdate reads the release manifest and marks desktop-host install blocked', async () => {
  const requests = serve({ [`${STABLE_GITHUB}latest-linux.yml`]: '0.4.0' });
  const result = await checkDetachedDesktopUpdate({ ...linux, currentVersion: '0.3.0' });
  assert.equal(result.available, true);
  assert.equal(result.currentVersion, '0.3.0');
  assert.equal(result.version, '0.4.0');
  assert.equal(result.date, '2026-12-18T20:17:09.683Z');
  assert.equal(result.installBlocked, 'desktop-host');
  assert.deepEqual(requests.map((entry) => entry.url), [`${STABLE_GITHUB}latest-linux.yml`]);
});

test('checkDetachedDesktopUpdate supports canary upgrades and canary-to-stable downgrades', async () => {
  serve({
    [`${STABLE_GITHUB}latest-linux.yml`]: '0.4.0',
    [`${CANARY_GITHUB}latest-linux.yml`]: '0.4.1-canary.20261219.64',
  });
  const offered = async (currentVersion, savedChannel) => (
    await checkDetachedDesktopUpdate({ ...linux, currentVersion, savedChannel })
  ).version;
  assert.equal(await offered('0.4.0', 'canary'), '0.4.1-canary.20261219.64');
  assert.equal(await offered('0.4.0', 'stable'), null);
  assert.equal(await offered('0.4.1-canary.20261218.63'), '0.4.1-canary.20261219.64');
  assert.equal(await offered('0.4.1-canary.20261219.64'), null);
  assert.equal(await offered('0.4.1-canary.20261219.64', 'stable'), '0.4.0');
  assert.equal(await offered('0.5.0', 'stable'), null);
});

test('checkDetachedDesktopUpdate selects the manifest for every platform and architecture', async () => {
  const requests = serve({});
  for (const [platform, architecture, manifest] of [
    ['linux', 'x64', 'latest-linux.yml'],
    ['linux', 'arm64', 'latest-linux-arm64.yml'],
    ['darwin', 'arm64', 'latest-mac.yml'],
    ['win32', 'x64', 'latest.yml'],
    ['win32', 'arm64', 'latest-arm64.yml'],
  ]) {
    requests.length = 0;
    await assert.rejects(
      checkDetachedDesktopUpdate({ platform, architecture, currentVersion: '0.3.0', environment: {} }),
      /^Error: Unable to check for updates \(HTTP 404\)$/,
    );
    assert.deepEqual(requests.map((entry) => entry.url), [`${STABLE_GITHUB}${manifest}`]);
  }
});

test('checkDetachedDesktopUpdate rejects manifests missing a version field', async () => {
  globalThis.fetch = async () => new Response('<html>Sign in</html>');
  await assert.rejects(
    checkDetachedDesktopUpdate({ ...linux, currentVersion: '0.3.0' }),
    /no version/,
  );
});
