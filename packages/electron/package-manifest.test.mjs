import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { expectedLipoArchitecture, isolatedEnvironment, parsePlistUrlSchemes, readDesktopLocalPort } from './scripts/smoke-packaged-app.mjs';

const packageRoot = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
const RETIRED_RUNTIME = new RegExp(`${'open'}${'code'}`, 'i');

test('desktop packaging carries no retired agent runtime', () => {
  for (const section of ['dependencies', 'devDependencies']) {
    const names = Object.keys(manifest[section] || {});
    assert.deepEqual(names.filter((name) => RETIRED_RUNTIME.test(name)), [], section);
  }

  const resourceSources = (manifest.build?.extraResources || []).map((entry) => entry.from);
  assert.deepEqual(resourceSources.filter((source) => RETIRED_RUNTIME.test(source)), []);

  const packagingScripts = Object.entries(manifest.scripts || {})
    .filter(([name, command]) => RETIRED_RUNTIME.test(name) || RETIRED_RUNTIME.test(command));
  assert.deepEqual(packagingScripts, []);
});

test('desktop packaging still builds and bundles the Pialo UI and server', () => {
  assert.match(manifest.scripts.package, /build:web-assets/);
  assert.match(manifest.scripts.package, /bundle:main/);
  assert.deepEqual(
    (manifest.build?.extraResources || []).map((entry) => entry.from),
    ['resources/web-dist', 'resources/built-in-skills', 'resources/icons/icon.ico', 'resources/icons/icon.png', 'resources/icons/tray', 'resources/ripgrep'],
  );
});

test('desktop packaging declares the pialo URL scheme', () => {
  assert.deepEqual(manifest.build?.protocols, [{ name: 'Pialo', schemes: ['pialo'] }]);
});

test('desktop packaging configures GitHub Releases as the publish provider', () => {
  assert.deepEqual(manifest.build?.publish, [{
    provider: 'github',
    owner: 'seam95',
    repo: 'pialo',
    releaseType: 'release',
  }]);
});

test('Linux package metadata carries a maintainer address', () => {
  assert.match(manifest.build?.linux?.maintainer ?? '', /^[^<>]+(?:\s+[^<>]+)*\s+<[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+>$/);
});

test('Linux package metadata carries a homepage for fpm', () => {
  assert.match(manifest.homepage ?? '', /^https?:\/\/\S+$/);
});

test('packaged smoke helpers read the bundle and isolation values', () => {
  assert.deepEqual(parsePlistUrlSchemes([
    { CFBundleURLSchemes: ['pialo'] },
    { CFBundleURLSchemes: ['pialo', 3, null] },
    {},
  ]), ['pialo', 'pialo']);
  assert.deepEqual(parsePlistUrlSchemes(null), []);

  assert.equal(readDesktopLocalPort({ desktopLocalPort: 57223 }), 57223);
  assert.equal(readDesktopLocalPort({ desktopLocalPort: '57223' }), 57223);
  assert.equal(readDesktopLocalPort({ desktopLocalPort: 0 }), null);
  assert.equal(readDesktopLocalPort({ desktopLocalPort: 65_536 }), null);
  assert.equal(readDesktopLocalPort({ desktopLocalPort: 42.5 }), null);
  assert.equal(readDesktopLocalPort({}), null);

  assert.equal(expectedLipoArchitecture('x64'), 'x86_64');
  assert.equal(expectedLipoArchitecture('arm64'), 'arm64');

  const env = isolatedEnvironment({
    home: '/tmp/smoke/home',
    data: '/tmp/smoke/data',
    piAgent: '/tmp/smoke/pi',
    userData: '/tmp/smoke/user-data',
    tmp: '/tmp/smoke/tmp',
  });
  assert.equal(env.HOME, '/tmp/smoke/home');
  assert.equal(env.PIALO_DATA_DIR, '/tmp/smoke/data');
  assert.equal(env.PI_CODING_AGENT_DIR, '/tmp/smoke/pi');
  assert.equal(env.PIALO_DESKTOP_USER_DATA_DIR, '/tmp/smoke/user-data');
  assert.equal(env.PIALO_DISABLE_UPDATER, '1');
  assert.equal(env.HOME !== process.env.HOME || env.PIALO_DATA_DIR !== process.env.PIALO_DATA_DIR, true);
  assert.equal('NODE_OPTIONS' in env, false);
});
