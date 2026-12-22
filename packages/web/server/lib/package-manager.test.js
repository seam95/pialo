import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Mock child_process to prevent real spawnSync calls that would hang in tests
vi.mock('node:child_process', () => ({
  spawn: vi.fn(),
  spawnSync: vi.fn(() => ({ status: 0, stdout: '/usr/local/bin', stderr: '' })),
}));

// The update source is explicit configuration; tests pin a local example source.
process.env.PIALO_UPDATE_API_URL = 'https://api.pialo.dev/v1/update/check';
process.env.PIALO_RELEASE_REPO = 'pialo/pialo';
process.env.PIALO_DOWNLOAD_MIRROR_URL = 'https://downloads.pialo.dev/desktop/canary/';

const {
  checkForUpdates,
  detectPackageManager,
  executeUpdate,
  getCurrentVersion,
  getUpdateCommand,
  readUpdateChannel,
} = await import('./package-manager.js');

/** Helper: create a fetch mock that routes by URL pattern */
function createFetchMock() {
  const handlers = new Map();

  const mock = vi.fn((url, options) => {
    const urlStr = typeof url === 'string' ? url : url.toString();

    for (const [pattern, response] of handlers) {
      if (urlStr.includes(pattern)) {
        return Promise.resolve(response);
      }
    }

    return Promise.reject(new Error(`Unexpected fetch call: ${urlStr}`));
  });

  mock.when = (pattern, response) => {
    handlers.set(pattern, response);
    return mock;
  };

  return mock;
}

describe('checkForUpdates', () => {
  let fetchMock;
  let originalFetch;
  let previousDataDir;

  beforeEach(() => {
    fetchMock = createFetchMock();
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock;
    // No channel picked: these are the release checks, whatever the machine's own settings say.
    previousDataDir = process.env.PIALO_DATA_DIR;
    process.env.PIALO_DATA_DIR = path.join(os.tmpdir(), 'tr-update-check-no-settings');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (previousDataDir === undefined) delete process.env.PIALO_DATA_DIR;
    else process.env.PIALO_DATA_DIR = previousDataDir;
  });

  it('returns a disabled result without fetching when no update source is configured', async () => {
    const savedUrl = process.env.PIALO_UPDATE_API_URL;
    delete process.env.PIALO_UPDATE_API_URL;
    vi.resetModules();
    try {
      const { checkForUpdates: checkWithoutSource } = await import('./package-manager.js');
      await expect(checkWithoutSource({ currentVersion: '2.7.3', appType: 'web' })).resolves.toEqual({
        available: false,
        currentVersion: '2.7.3',
        disabled: true,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      process.env.PIALO_UPDATE_API_URL = savedUrl;
    }
  });

  // --- Scenario: API says update available, npm confirms ---

  it('returns available=true when both API and npm confirm a newer version', async () => {
    fetchMock
      .when('api.pialo.dev', {
        ok: true,
        json: async () => ({
          latestVersion: '1.10.0',
          updateAvailable: true,
          releaseNotes: '## [1.10.0] - 2026-05-01\n\n- Great new feature',
        }),
      })
      .when('registry.npmjs.org', {
        ok: true,
        json: async () => ({
          'dist-tags': { latest: '1.10.0' },
        }),
      })
      .when('raw.githubusercontent.com', {
        ok: true,
        text: async () => '## [1.10.0] - 2026-05-01\n\n- Great new feature',
      });

    const result = await checkForUpdates({ currentVersion: '1.9.10' });

    expect(result.available).toBe(true);
    expect(result.version).toBe('1.10.0');
    expect(result.currentVersion).toBe('1.9.10');
  });

  // --- Scenario: cross-verification uses the configured npm registry ---

  it('cross-verifies against the configured npm registry, not registry.npmjs.org', async () => {
    const previousLower = process.env.npm_config_registry;
    const previous = process.env.NPM_CONFIG_REGISTRY;
    process.env.npm_config_registry = '';
    process.env.NPM_CONFIG_REGISTRY = 'https://mirror.example.com/npm';
    // Only the mirror is mocked. A stray call to registry.npmjs.org would reject,
    // drop npm cross-verification, and flip available to false.
    fetchMock
      .when('api.pialo.dev', {
        ok: true,
        json: async () => ({
          latestVersion: '1.10.0',
          updateAvailable: true,
          releaseNotes: '## [1.10.0]\n\n- New',
        }),
      })
      .when('mirror.example.com/npm/@pialo%2Fweb', {
        ok: true,
        json: async () => ({
          'dist-tags': { latest: '1.10.0' },
        }),
      })
      .when('raw.githubusercontent.com', {
        ok: true,
        text: async () => '## [1.10.0]\n\n- New',
      });

    try {
      const result = await checkForUpdates({ currentVersion: '1.9.10' });

      expect(result.available).toBe(true);
      expect(result.version).toBe('1.10.0');
      expect(
        fetchMock.mock.calls.some(([url]) => String(url) === 'https://mirror.example.com/npm/@pialo%2Fweb'),
      ).toBe(true);
    } finally {
      if (previousLower === undefined) delete process.env.npm_config_registry;
      else process.env.npm_config_registry = previousLower;
      if (previous === undefined) delete process.env.NPM_CONFIG_REGISTRY;
      else process.env.NPM_CONFIG_REGISTRY = previous;
    }
  });

  it('cross-verifies scoped metadata without exposing registry credentials', async () => {
    const previousLower = process.env.npm_config_registry;
    const previous = process.env.NPM_CONFIG_REGISTRY;
    process.env.npm_config_registry = '';
    process.env.NPM_CONFIG_REGISTRY = 'https://test-user:test-password@mirror.example.com/npm/';
    fetchMock
      .when('api.pialo.dev', {
        ok: true,
        json: async () => ({ latestVersion: '1.10.0', updateAvailable: true }),
      })
      .when('mirror.example.com/npm/@pialo%2Fweb', {
        ok: true,
        json: async () => ({ 'dist-tags': { latest: '1.10.0' } }),
      });

    try {
      const result = await checkForUpdates({ currentVersion: '1.9.10' });
      const npmCall = fetchMock.mock.calls.find(([url]) => String(url).includes('mirror.example.com'));

      expect(result.available).toBe(true);
      expect(npmCall[0]).toBe('https://mirror.example.com/npm/@pialo%2Fweb');
      expect(npmCall[0]).not.toContain('test-password');
      expect(npmCall[1].headers.Authorization).toBe(`Basic ${Buffer.from('test-user:test-password').toString('base64')}`);
    } finally {
      if (previousLower === undefined) delete process.env.npm_config_registry;
      else process.env.npm_config_registry = previousLower;
      if (previous === undefined) delete process.env.NPM_CONFIG_REGISTRY;
      else process.env.NPM_CONFIG_REGISTRY = previous;
    }
  });

  // --- Scenario (THE FIX): API says update available, npm does NOT have it ---

  it('returns available=false when API claims update but npm has same version', async () => {
    fetchMock
      .when('api.pialo.dev', {
        ok: true,
        json: async () => ({
          latestVersion: '1.10.0',
          updateAvailable: true,
          releaseNotes: '## [1.10.0] - 2026-05-01\n\n- Great new feature',
        }),
      })
      .when('registry.npmjs.org', {
        ok: true,
        json: async () => ({
          'dist-tags': { latest: '1.9.10' },
        }),
      });

    const result = await checkForUpdates({ currentVersion: '1.9.10' });

    expect(result.available).toBe(false);
  });

  it('returns available=false when npm only has a prerelease of the current version', async () => {
    fetchMock
      .when('api.pialo.dev', Promise.reject(new Error('Network error')))
      .when('registry.npmjs.org', {
        ok: true,
        json: async () => ({
          'dist-tags': { latest: '1.10.0-beta.1' },
        }),
      });

    const result = await checkForUpdates({ currentVersion: '1.10.0' });

    expect(result.available).toBe(false);
  });

  it('accepts electron desktop update claims without npm cross-checking', async () => {
    fetchMock
      .when('api.pialo.dev', {
        ok: true,
        json: async () => ({
          latestVersion: '1.10.0',
          updateAvailable: true,
          releaseNotes: '## [1.10.0] - 2026-05-01\n\n- Great new feature',
        }),
      });

    const result = await checkForUpdates({
      appType: 'desktop-electron',
      currentVersion: '1.9.10',
      platform: 'windows',
      arch: 'arm64',
    });

    expect(result.available).toBe(true);
    expect(result.version).toBe('1.10.0');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload).toMatchObject({
      platform: 'windows',
      arch: 'arm64',
    });
    expect(payload).not.toHaveProperty('installId');
  });

  it('offers a Canary Android app the newest APK of the canary pre-release', async () => {
    fetchMock
      .when('api.pialo.dev', {
        ok: true,
        json: async () => ({ latestVersion: '2.5.3', updateAvailable: false }),
      })
      .when('api.github.com/repos/pialo/pialo/releases/tags/canary', {
        ok: true,
        json: async () => ({
          assets: [
            { name: 'Pialo-2.5.4-canary.20261030.4-29857000-android.apk', browser_download_url: 'https://downloads.example/old.apk' },
            { name: 'Pialo-2.5.4-canary.20261031.5-29858440-android.apk', browser_download_url: 'https://downloads.example/new.apk' },
            { name: 'Pialo-2.5.4-canary.20261031.5-29858440-android.aab', browser_download_url: 'https://downloads.example/new.aab' },
          ],
        }),
      });

    const result = await checkForUpdates({
      appType: 'mobile-capacitor',
      platform: 'android',
      currentVersion: '2.5.4-canary.20261030.4',
    });

    expect(result).toMatchObject({
      available: true,
      version: '2.5.4-canary.20261031.5',
      downloadUrl: 'https://downloads.example/new.apk',
    });

    // An APK from a release, whose releases carry no APK any more, moves to Canary.
    const fromRelease = await checkForUpdates({
      appType: 'mobile-capacitor',
      platform: 'android',
      currentVersion: '2.5.3',
    });
    expect(fromRelease.available).toBe(true);
    expect(fromRelease.downloadUrl).toBe('https://downloads.example/new.apk');

    const upToDate = await checkForUpdates({
      appType: 'mobile-capacitor',
      platform: 'android',
      currentVersion: '2.5.4-canary.20261031.5',
    });
    expect(upToDate.available).toBe(false);
    expect(upToDate.downloadUrl).toBeUndefined();
  });

  it('offers the Canary APK from the R2 mirror once the mirror has it', async () => {
    fetchMock
      .when('api.pialo.dev', {
        ok: true,
        json: async () => ({ latestVersion: '2.5.3', updateAvailable: false }),
      })
      .when('api.github.com/repos/pialo/pialo/releases/tags/canary', {
        ok: true,
        json: async () => ({
          assets: [{ name: 'Pialo-2.5.4-canary.20261031.5-29858440-android.apk', browser_download_url: 'https://downloads.example/new.apk' }],
        }),
      })
      .when('downloads.pialo.dev/desktop/canary/Pialo-2.5.4-canary.20261031.5-29858440-android.apk', { ok: true });

    const result = await checkForUpdates({
      appType: 'mobile-capacitor',
      platform: 'android',
      currentVersion: '2.5.4-canary.20261030.4',
    });
    expect(result.downloadUrl).toBe('https://downloads.pialo.dev/desktop/canary/Pialo-2.5.4-canary.20261031.5-29858440-android.apk');
  });

  it('reports an unreadable canary pre-release as an error for a Canary Android app', async () => {
    fetchMock
      .when('api.pialo.dev', {
        ok: true,
        json: async () => ({ latestVersion: '2.5.3', updateAvailable: false }),
      })
      .when('api.github.com/repos/pialo/pialo/releases/tags/canary', { ok: false, status: 503 });

    const result = await checkForUpdates({
      appType: 'mobile-capacitor',
      platform: 'android',
      currentVersion: '2.5.4-canary.20261030.4',
    });

    expect(result.available).toBe(false);
    expect(result.error).toBe('Unable to determine versions');
  });

  it('returns available=false when API claims update but npm is behind', async () => {
    fetchMock
      .when('api.pialo.dev', {
        ok: true,
        json: async () => ({
          latestVersion: '1.10.0',
          updateAvailable: true,
          releaseNotes: '## [1.10.0] - 2026-05-01\n\n- Great new feature',
        }),
      })
      .when('registry.npmjs.org', {
        ok: true,
        json: async () => ({
          'dist-tags': { latest: '1.9.9' },
        }),
      });

    const result = await checkForUpdates({ currentVersion: '1.9.10' });

    expect(result.available).toBe(false);
  });

  // --- Scenario: API says no update, npm agrees ---

  it('returns available=false when API says no update and versions match', async () => {
    fetchMock.when('api.pialo.dev', {
      ok: true,
      json: async () => ({
        latestVersion: '1.9.10',
        updateAvailable: false,
      }),
    });

    const result = await checkForUpdates({ currentVersion: '1.9.10' });

    expect(result.available).toBe(false);
  });

  // --- Scenario: API unreachable, npm fallback ---

  it('returns available=true from npm fallback when API is unreachable and npm has newer version', async () => {
    fetchMock
      .when('api.pialo.dev', Promise.reject(new Error('Network error')))
      .when('registry.npmjs.org', {
        ok: true,
        json: async () => ({
          'dist-tags': { latest: '1.10.0' },
        }),
      })
      .when('raw.githubusercontent.com', {
        ok: true,
        text: async () => '## [1.10.0] - 2026-05-01\n\n- Great new feature',
      });

    const result = await checkForUpdates({ currentVersion: '1.9.10' });

    expect(result.available).toBe(true);
    expect(result.version).toBe('1.10.0');
  });

  it('returns available=false from npm fallback when API is unreachable and versions match', async () => {
    fetchMock
      .when('api.pialo.dev', Promise.reject(new Error('Network error')))
      .when('registry.npmjs.org', {
        ok: true,
        json: async () => ({
          'dist-tags': { latest: '1.9.10' },
        }),
      });

    const result = await checkForUpdates({ currentVersion: '1.9.10' });

    expect(result.available).toBe(false);
  });

  // --- Scenario: API returns null (bad response), npm fallback ---

  it('returns available=false when API returns non-ok status and versions match on npm', async () => {
    fetchMock
      .when('api.pialo.dev', {
        ok: false,
        status: 500,
        json: async () => ({}),
      })
      .when('registry.npmjs.org', {
        ok: true,
        json: async () => ({
          'dist-tags': { latest: '1.9.10' },
        }),
      });

    const result = await checkForUpdates({ currentVersion: '1.9.10' });

    expect(result.available).toBe(false);
  });

  // --- Scenario: Both API and npm are unreachable ---

  it('returns available=false when both sources are unreachable', async () => {
    fetchMock
      .when('api.pialo.dev', Promise.reject(new Error('Network error')))
      .when('registry.npmjs.org', Promise.reject(new Error('Registry unreachable')));

    const result = await checkForUpdates({ currentVersion: '1.9.10' });

    expect(result.available).toBe(false);
  });

  it.each([7, true, ['2.7.2'], { version: '2.7.2' }])('preserves a truthy registry tag %j in the fallback result', async (latest) => {
    fetchMock
      .when('api.pialo.dev', { ok: false })
      .when('registry.npmjs.org', { ok: true, json: async () => ({ 'dist-tags': { latest } }) });
    const result = await checkForUpdates({ currentVersion: '1.0.0' });
    expect(result.version).toEqual(latest);
  });

  it.each([7, true, ['2.7.2-canary.1.2'], { version: '2.7.2' }])('retains the unchecked current version %j in the API payload', async (currentVersion) => {
    fetchMock.when('api.pialo.dev', {
      ok: true,
      json: async () => ({ latestVersion: '1.0.0', updateAvailable: false }),
    });
    const result = await checkForUpdates({ appType: 'desktop-electron', currentVersion });
    expect(result.currentVersion).toEqual(currentVersion);
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.currentVersion).toEqual(currentVersion);
    expect(payload.channel).toBe(/-canary\./.test(currentVersion) ? 'canary' : 'stable');
  });
});

describe('checkForUpdates on the update channels', () => {
  let fetchMock;
  let originalFetch;
  let dataDir;
  let previousDataDir;

  const pickChannel = (channel) => {
    fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ serverUpdateChannel: channel }));
  };
  const serveDistTags = (distTags) => {
    fetchMock
      .when('api.pialo.dev', { ok: true, json: async () => ({ latestVersion: '2.5.3', updateAvailable: true }) })
      .when('registry.npmjs.org', { ok: true, json: async () => ({ 'dist-tags': distTags }) });
  };

  beforeEach(() => {
    fetchMock = createFetchMock();
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock;
    previousDataDir = process.env.PIALO_DATA_DIR;
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-update-channel-'));
    process.env.PIALO_DATA_DIR = dataDir;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (previousDataDir === undefined) delete process.env.PIALO_DATA_DIR;
    else process.env.PIALO_DATA_DIR = previousDataDir;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('offers the Canary build once Canary is picked', async () => {
    pickChannel('canary');
    serveDistTags({ latest: '2.5.3', canary: '2.5.4-canary.20261031.7' });

    const result = await checkForUpdates({ currentVersion: '2.5.3' });

    expect(result).toMatchObject({ available: true, version: '2.5.4-canary.20261031.7', updateCommand: 'pialo update' });
    // The website still counts the check-in.
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('api.pialo.dev'))).toBe(true);
  });

  it('offers the next night and not the same or an earlier one', async () => {
    pickChannel('canary');
    serveDistTags({ latest: '2.5.3', canary: '2.5.4-canary.20261031.7' });

    expect((await checkForUpdates({ currentVersion: '2.5.4-canary.20261030.6' })).available).toBe(true);
    expect((await checkForUpdates({ currentVersion: '2.5.4-canary.20261031.7' })).available).toBe(false);
    expect((await checkForUpdates({ currentVersion: '2.5.4-canary.20261101.8' })).available).toBe(false);
  });

  it('is up to date on Canary before the first Canary is published', async () => {
    pickChannel('canary');
    serveDistTags({ latest: '2.5.3' });

    const result = await checkForUpdates({ currentVersion: '2.5.3' });

    expect(result.available).toBe(false);
    expect(result.error).toBeUndefined();
  });

  it('reports an unreadable registry as a failed check, not as up to date', async () => {
    pickChannel('canary');
    fetchMock
      .when('api.pialo.dev', { ok: true, json: async () => ({ latestVersion: '2.5.3', updateAvailable: false }) })
      .when('registry.npmjs.org', Promise.reject(new Error('Registry unreachable')));

    const result = await checkForUpdates({ currentVersion: '2.5.3' });

    expect(result.available).toBe(false);
    expect(result.error).toBe('Unable to determine versions');
  });

  it('offers the older release on Stable from a Canary build', async () => {
    pickChannel('stable');
    serveDistTags({ latest: '2.5.3', canary: '2.5.4-canary.20261031.7' });

    const result = await checkForUpdates({ currentVersion: '2.5.4-canary.20261031.7' });

    expect(result).toMatchObject({ available: true, version: '2.5.3' });
  });

  it('keeps a Canary build installed from the terminal on Canary until a channel is picked', async () => {
    serveDistTags({ latest: '2.5.3', canary: '2.5.4-canary.20261031.7' });

    expect(readUpdateChannel('2.5.4-canary.20261031.7')).toBe('canary');
    expect(readUpdateChannel('2.5.3')).toBe('stable');
    expect((await checkForUpdates({ currentVersion: '2.5.4-canary.20261031.7' })).available).toBe(false);
  });

  it('leaves the desktop app, VS Code and phones on releases', async () => {
    pickChannel('canary');
    serveDistTags({ latest: '2.5.3', canary: '2.5.4-canary.20261031.7' });

    const result = await checkForUpdates({ currentVersion: '2.5.3', appType: 'vscode' });

    expect(result.version).toBe('2.5.3');
    expect(result.available).toBe(false);
  });
});

describe('getCurrentVersion', () => {
  it('is exported for the CLI update command', () => {
    expect(typeof getCurrentVersion).toBe('function');
    expect(getCurrentVersion()).toMatch(/^\d+\.\d+\.\d+|unknown$/);
  });

  it.each([7, true, ['2.7.2'], { version: '2.7.2' }])('passes through a truthy unchecked manifest version %j', (version) => {
    const readFile = fs.readFileSync;
    const manifest = path.resolve(import.meta.dirname, '../../package.json');
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) =>
      file === manifest ? JSON.stringify({ version }) : readFile(file, ...args));
    try {
      expect(getCurrentVersion()).toEqual(version);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('getUpdateCommand', () => {
  it('pins the exact target version instead of re-resolving the latest dist-tag', () => {
    expect(getUpdateCommand('npm', { targetVersion: '1.24.1' })).toBe('npm install -g @pialo/web@1.24.1');
    expect(getUpdateCommand('pnpm', { targetVersion: 'v1.24.1' })).toBe('pnpm add -g @pialo/web@1.24.1');
    expect(getUpdateCommand('yarn', { targetVersion: '1.24.1' })).toBe('yarn global add @pialo/web@1.24.1');
    expect(getUpdateCommand('bun', { targetVersion: '1.25.0-beta.1' })).toContain('add -g @pialo/web@1.25.0-beta.1');
  });

  describe('pnpm build approvals', () => {
    function stubPnpmVersion(stdout, status = 0) {
      spawnSync.mockImplementation((command, args) => (
        Array.isArray(args) && args[0] === '--version'
          ? { status, stdout, stderr: '' }
          : { status: 0, stdout: '', stderr: '' }
      ));
    }

    afterEach(() => {
      spawnSync.mockReset();
    });

    it('pre-approves the dependency builds on pnpm 10.4 and newer', () => {
      for (const version of ['10.4.0', '10.34.6', '11.28.2', '12.11.2']) {
        stubPnpmVersion(`${version}\n`);
        expect(getUpdateCommand('pnpm', { targetVersion: '1.24.1' })).toBe(
          'pnpm add -g --allow-build=msgpackr-extract --allow-build=node-pty @pialo/web@1.24.1',
        );
      }
    });

    it('leaves the flag out where pnpm rejects it or the version is unknown', () => {
      for (const version of ['9.15.9', '10.3.0', '']) {
        stubPnpmVersion(`${version}\n`);
        expect(getUpdateCommand('pnpm', { targetVersion: '1.24.1' })).toBe('pnpm add -g @pialo/web@1.24.1');
      }
      stubPnpmVersion('', 1);
      expect(getUpdateCommand('pnpm', { targetVersion: '1.24.1' })).toBe('pnpm add -g @pialo/web@1.24.1');
    });
  });

  it('falls back to the latest dist-tag when no target version is given', () => {
    expect(getUpdateCommand('npm')).toBe('npm install -g @pialo/web@latest');
  });

  it('rejects a target version that is not a concrete version', () => {
    expect(() => getUpdateCommand('npm', { targetVersion: 'latest; rm -rf /' })).toThrow(/Invalid target version/);
  });
});

describe('executeUpdate', () => {
  function stubSpawnSync({ installStatus = 0, listingStdout = '', listingStatus = 0 } = {}) {
    spawnSync.mockImplementation((command, args) => {
      if (!Array.isArray(args)) {
        return { status: installStatus, stdout: '', stderr: '' };
      }
      if (args.includes('--version')) {
        return { status: 0, stdout: '10.0.0', stderr: '' };
      }
      if (args[0] === 'list' || args[0] === 'pm' || args[0] === 'global') {
        return { status: listingStatus, stdout: listingStdout, stderr: '' };
      }
      return { status: 0, stdout: '', stderr: '' };
    });
  }

  afterEach(() => {
    spawnSync.mockReset();
  });

  it('reports success when the installed version matches the target', () => {
    stubSpawnSync({ listingStdout: '└── @pialo/web@1.24.1' });
    const result = executeUpdate('npm', { targetVersion: '1.24.1' });
    expect(result.success).toBe(true);
    expect(result.installedVersion).toBe('1.24.1');
  });

  it('fails when the package manager exits non-zero', () => {
    stubSpawnSync({ installStatus: 1 });
    const result = executeUpdate('npm', { targetVersion: '1.24.1' });
    expect(result.success).toBe(false);
    expect(result.error).toContain('exited with code 1');
  });

  it('fails when the package manager exits successfully but installed the wrong version', () => {
    stubSpawnSync({ listingStdout: '└── @pialo/web@1.19.0' });
    const result = executeUpdate('npm', { targetVersion: '1.24.1' });
    expect(result.success).toBe(false);
    expect(result.error).toContain('1.19.0');
    expect(result.error).toContain('1.24.1');
  });

  it('fails loudly when the installed version cannot be verified', () => {
    stubSpawnSync({ listingStdout: '', listingStatus: 1 });
    const result = executeUpdate('npm', { targetVersion: '1.24.1' });
    expect(result.success).toBe(false);
    expect(result.error).toContain('Could not determine');
  });

  it('keeps the previous behavior when no target version is given', () => {
    stubSpawnSync();
    const result = executeUpdate('npm');
    expect(result.success).toBe(true);
    expect(result.installedVersion).toBeNull();
  });
});

describe('detectPackageManagerDetails', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    spawnSync.mockReset();
    vi.unstubAllEnvs();
  });

  it.skipIf(process.platform === 'win32')('finds global-bin ownership when the CLI is nested under build', async () => {
    const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-global-bin-owner-')));
    const root = path.join(directory, 'package');
    const bin = path.join(directory, 'bin');
    fs.mkdirSync(path.join(root, 'build/bin'), { recursive: true });
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
      name: '@pialo/web',
      main: './build/server/index.js',
      bin: { pialo: './build/bin/cli.js' },
    }));
    fs.writeFileSync(path.join(root, 'build/bin/cli.js'), '');
    fs.symlinkSync(path.join(root, 'build/bin/cli.js'), path.join(bin, 'pialo'));
    try {
      vi.stubEnv('PIALO_RUNTIME', '');
      vi.stubEnv('PIALO_PACKAGE_MANAGER', '');
      spawnSync.mockImplementation((command, args) => {
        if (command !== 'npm') return { status: 1, stdout: '', stderr: '' };
        if (args[0] === '--version') return { status: 0, stdout: '10.0.0', stderr: '' };
        if (args[0] === 'prefix') return { status: 0, stdout: directory, stderr: '' };
        return { status: 1, stdout: '', stderr: '' };
      });
      vi.resetModules();
      const { detectPackageManagerDetails } = await import('./package-manager.js');
      const packagePaths = await import('./web-package-paths.js');
      const resolvePaths = packagePaths.getWebPackagePaths;
      vi.spyOn(packagePaths, 'getWebPackagePaths').mockImplementation((url) =>
        url ? resolvePaths(url) : { ...packagePaths.webPackagePaths, root });
      expect(detectPackageManagerDetails()).toMatchObject({
        packageManager: 'npm',
        packagePath: root,
        reason: 'global-root-owner',
      });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([
    ['Windows pnpm store', String.raw`D:\pnpm-store\v11\links\@pialo\web\2.5.1\hash\node_modules\@pialo\web`, 'pnpm'],
    ['POSIX pnpm store', '/home/user/.local/share/pnpm-store/v11/links/@pialo/web/2.5.1/hash/node_modules/@pialo/web', 'pnpm'],
    ['case-insensitive Windows pnpm store', String.raw`D:\PNPM-STORE\v11\links\@pialo\web\2.5.1\hash\node_modules\@pialo\web`, 'pnpm'],
    ['pnpm virtual store', '/opt/global/node_modules/.pnpm/@pialo+web@2.5.1/node_modules/@pialo/web', 'pnpm'],
    ['npm install', '/usr/local/lib/node_modules/@pialo/web', 'npm'],
    ['unrelated store name', '/opt/pnpm-store-backup/node_modules/@pialo/web', 'npm'],
  ])('uses the install path for %s when global roots cannot establish ownership', async (_name, packagePath, packageManager) => {
    vi.stubEnv('PIALO_RUNTIME', '');
    vi.stubEnv('PIALO_PACKAGE_MANAGER', '');
    vi.stubEnv('npm_config_user_agent', '');
    vi.stubEnv('npm_execpath', '');
    spawnSync.mockImplementation((command, args) => {
      if (command !== 'npm' && command !== 'pnpm') {
        return { status: 1, stdout: '', stderr: '' };
      }
      if (args[0] === '--version') {
        return { status: 0, stdout: '10.0.0', stderr: '' };
      }
      if (args[0] === 'list') {
        return { status: 0, stdout: '@pialo/web 2.5.1', stderr: '' };
      }
      return { status: 1, stdout: '', stderr: '' };
    });
    vi.resetModules();
    const { detectPackageManagerDetails, getUpdateCommand } = await import('./package-manager.js');
    const packagePaths = await import('./web-package-paths.js');
    vi.spyOn(packagePaths, 'getWebPackagePaths').mockReturnValue({
      ...packagePaths.webPackagePaths,
      root: packagePath,
    });

    const expectedCustomPrefix = _name === 'npm install' && process.platform !== 'win32' ? '/usr/local' : null;
    expect(detectPackageManagerDetails()).toMatchObject({
      packageManager,
      packagePath,
      reason: expectedCustomPrefix ? 'install-path-owner' : 'hinted-visible-install',
      globalNodeModulesRoot: expectedCustomPrefix ? `${expectedCustomPrefix}/lib/node_modules` : null,
    });
    expect(getUpdateCommand()).toBe(packageManager === 'pnpm'
      ? 'pnpm add -g @pialo/web@latest'
      : expectedCustomPrefix
        ? `npm install -g --prefix ${expectedCustomPrefix} @pialo/web@latest`
        : 'npm install -g @pialo/web@latest');
  });

  it('keeps reporting a copy no package manager installed after the first detection', async () => {
    vi.stubEnv('PIALO_RUNTIME', '');
    vi.stubEnv('PIALO_PACKAGE_MANAGER', '');
    // No package manager answers, as on a server where an unpacked tarball runs.
    spawnSync.mockImplementation(() => ({ status: 1, stdout: '', stderr: '' }));
    vi.resetModules();
    const { detectPackageManagerDetails, isUnmanagedInstall } = await import('./package-manager.js');

    expect(detectPackageManagerDetails().reason).toBe('unmanaged-install');
    expect(detectPackageManagerDetails().reason).toBe('unmanaged-install');
    expect(isUnmanagedInstall()).toBe(true);
  });

  it('answers a repeated detection without running a package manager', async () => {
    vi.stubEnv('PIALO_RUNTIME', '');
    vi.stubEnv('PIALO_PACKAGE_MANAGER', 'npm');
    spawnSync.mockImplementation(() => ({ status: 0, stdout: '/usr/local/lib/node_modules', stderr: '' }));
    vi.resetModules();
    const { detectPackageManager: detectCachedPackageManager } = await import('./package-manager.js');
    expect(detectCachedPackageManager()).toBe('npm');
    expect(spawnSync).toHaveBeenCalled();
    spawnSync.mockClear();

    expect(detectCachedPackageManager()).toBe('npm');
    expect(spawnSync).not.toHaveBeenCalled();
  });

  it('targets the running custom npm prefix and caches full detection details', async () => {
    if (process.platform === 'win32') return;
    vi.stubEnv('PIALO_RUNTIME', '');
    vi.stubEnv('PIALO_PACKAGE_MANAGER', 'npm');
    const customPrefix = '/opt/custom-pialo';
    const packagePath = `${customPrefix}/lib/node_modules/@pialo/web`;
    spawnSync.mockImplementation((_cmd, args) => {
      if (args[0] === '--version') return { status: 0, stdout: '10.0.0', stderr: '' };
      if (args[0] === 'prefix' && args[1] === '-g') return { status: 0, stdout: '/usr/local', stderr: '' };
      if (args[0] === 'root' && args[1] === '-g') return { status: 0, stdout: '/usr/local/lib/node_modules', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    });
    vi.resetModules();
    const packagePaths = await import('./web-package-paths.js');
    vi.spyOn(packagePaths, 'getWebPackagePaths').mockReturnValue({
      ...packagePaths.webPackagePaths,
      root: packagePath,
    });
    const { detectPackageManagerDetails, getUpdateCommand: getCustomUpdateCommand } = await import('./package-manager.js');

    const first = detectPackageManagerDetails();
    expect(first.globalNodeModulesRoot).toBe(`${customPrefix}/lib/node_modules`);
    spawnSync.mockClear();

    const second = detectPackageManagerDetails();
    expect(second).toEqual(first);
    expect(spawnSync).not.toHaveBeenCalled();
    expect(getCustomUpdateCommand('npm')).toBe(`npm install -g --prefix ${customPrefix} @pialo/web@latest`);
  });

  it('detects custom npm prefix ownership without PIALO_PACKAGE_MANAGER set', async () => {
    if (process.platform === 'win32') return;
    vi.stubEnv('PIALO_RUNTIME', '');
    vi.stubEnv('PIALO_PACKAGE_MANAGER', '');
    vi.stubEnv('npm_config_user_agent', '');
    vi.stubEnv('npm_execpath', '');
    const customPrefix = '/opt/custom-pialo-owner';
    const packagePath = `${customPrefix}/lib/node_modules/@pialo/web`;
    spawnSync.mockImplementation((command, args) => {
      if (command !== 'npm') return { status: 1, stdout: '', stderr: '' };
      if (args[0] === '--version') return { status: 0, stdout: '10.0.0', stderr: '' };
      if (args[0] === 'prefix' && args[1] === '-g') return { status: 0, stdout: '/usr/local', stderr: '' };
      if (args[0] === 'root' && args[1] === '-g') return { status: 0, stdout: '/usr/local/lib/node_modules', stderr: '' };
      return { status: 1, stdout: '', stderr: '' };
    });
    vi.resetModules();
    const packagePaths = await import('./web-package-paths.js');
    vi.spyOn(packagePaths, 'getWebPackagePaths').mockReturnValue({
      ...packagePaths.webPackagePaths,
      root: packagePath,
    });
    const { detectPackageManagerDetails } = await import('./package-manager.js');
    expect(detectPackageManagerDetails()).toMatchObject({
      packageManager: 'npm',
      reason: 'install-path-owner',
      globalNodeModulesRoot: `${customPrefix}/lib/node_modules`,
    });
  });
});

describe('CLI update exports', () => {
  it('exports package-manager helpers used by the update command', () => {
    expect(typeof detectPackageManager).toBe('function');
    expect(typeof executeUpdate).toBe('function');
  });
});
