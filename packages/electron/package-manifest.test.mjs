import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { expectedLipoArchitecture, isolatedEnvironment, parsePlistUrlSchemes, readDesktopLocalPort } from './scripts/smoke-packaged-app.mjs';

const require = createRequire(import.meta.url);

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

test('electron-builder file matchers keep stray project files out of app.asar and exclude foreign speech packages', async () => {
  const builderRequire = createRequire(require.resolve('electron-builder/package.json'));
  const { getConfig } = builderRequire('app-builder-lib/out/util/config/config');
  const { getMainFileMatchers, getNodeModuleFileMatcher } = builderRequire('app-builder-lib/out/fileMatcher');
  const { expandMacro } = builderRequire('app-builder-lib/out/util/macroExpander');
  const config = await getConfig(packageRoot, null, null);
  const packager = {
    info: {
      projectDir: packageRoot,
      buildResourcesDir: 'resources/icons',
      isPrepackedAppAsar: false,
      config,
      debugLogger: { isEnabled: false },
    },
  };
  const fileStat = { isDirectory: () => false };

  for (const [osKey, expectedSpeechOs] of [
    ['mac', 'darwin'],
    ['win', 'win'],
    ['linux', 'linux'],
  ]) {
    for (const arch of ['arm64', 'x64']) {
      const macroExpander = (pattern) => expandMacro(
        pattern,
        arch,
        { productFilename: 'Pialo', name: '@pialo/electron', version: manifest.version },
        { '/*': '{,/**/*}', os: osKey },
      );
      const platformConfig = config[osKey] ?? {};
      const matchers = getMainFileMatchers(
        packageRoot,
        path.join(packageRoot, 'dist', 'app'),
        macroExpander,
        platformConfig,
        packager,
        path.join(packageRoot, 'dist'),
        false,
      );
      const matchesAnyMain = (relPath) => matchers.some((matcher) => (
        matcher.createFilter()(path.join(packageRoot, relPath), fileStat)
      ));
      for (const expected of ['package.json', 'preload.cjs', 'dist-bundle/entry.mjs', 'dist-bundle/main.mjs', 'dist-bundle/early-startup.mjs']) {
        assert.equal(matchesAnyMain(expected), true, `${osKey}-${arch} should include ${expected}`);
      }
      for (const stray of ['.cache/builder-config.json', 'DOCUMENTATION.md', 'main.mjs', 'scripts/package.mjs']) {
        assert.equal(matchesAnyMain(stray), false, `${osKey}-${arch} must exclude ${stray}`);
      }

      const nmMatcher = getNodeModuleFileMatcher(
        packageRoot,
        path.join(packageRoot, 'dist', 'app'),
        macroExpander,
        platformConfig,
        packager.info,
      );
      const nmFilter = nmMatcher.createFilter();
      for (const speechOs of ['darwin', 'win', 'linux']) {
        for (const speechArch of ['ia32', 'x64', 'arm64']) {
          const expectedIncluded = speechOs === expectedSpeechOs && speechArch === arch;
          for (const addon of [
            `sherpa-onnx-${speechOs}-${speechArch}/sherpa-onnx.node`,
            `piper-phonemize-${speechOs}-${speechArch}/piper-phonemize.node`,
          ]) {
            assert.equal(
              nmFilter(path.join(packageRoot, 'node_modules', addon), fileStat),
              expectedIncluded,
              `${osKey}-${arch}: ${addon}`,
            );
          }
        }
      }
    }
  }
});
