import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildGitHubReleaseUrl,
  DEFAULT_GITHUB_RELEASE_OWNER,
  DEFAULT_GITHUB_RELEASE_REPO,
  isCanaryVersion,
  isUpdateChannel,
  normalizeUpdateChannel,
  parseGitHubReleaseRepo,
  parseLoopbackUpdaterUrl,
  resolveUpdaterFeed,
} from './updater-feed.mjs';

const overrideEnvironment = {
  PIALO_E2E: '1',
  PIALO_UPDATER_E2E_URL: 'http://127.0.0.1:49152/updates/',
};

test('an installation with no override defaults to the GitHub Releases feed', () => {
  assert.deepEqual(resolveUpdaterFeed({ environment: {} }), {
    provider: 'github',
    owner: DEFAULT_GITHUB_RELEASE_OWNER,
    repo: DEFAULT_GITHUB_RELEASE_REPO,
    releaseType: 'release',
  });
  assert.deepEqual(resolveUpdaterFeed({ environment: {}, channel: 'canary' }), {
    provider: 'generic',
    url: `https://github.com/${DEFAULT_GITHUB_RELEASE_OWNER}/${DEFAULT_GITHUB_RELEASE_REPO}/releases/download/canary/`,
  });
});

test('PIALO_DISABLE_UPDATER disables the updater regardless of defaults or overrides', () => {
  assert.equal(resolveUpdaterFeed({ environment: { PIALO_DISABLE_UPDATER: '1' } }), null);
  assert.equal(resolveUpdaterFeed({
    environment: { PIALO_DISABLE_UPDATER: '1', PIALO_UPDATER_URL: 'https://updates.example.com/pialo/' },
  }), null);
  assert.equal(resolveUpdaterFeed({
    environment: { ...overrideEnvironment, PIALO_DISABLE_UPDATER: '1' },
    testBuild: true,
  }), null);
});

test('PIALO_RELEASE_REPO selects another GitHub repository and rejects invalid slugs', () => {
  assert.deepEqual(resolveUpdaterFeed({ environment: { PIALO_RELEASE_REPO: 'acme/desktop-app' } }), {
    provider: 'github',
    owner: 'acme',
    repo: 'desktop-app',
    releaseType: 'release',
  });
  for (const invalid of ['only-owner', 'a/b/c', '../repo', 'owner/..', 'owner/repo with space', 'https://github.com/a/b']) {
    assert.equal(parseGitHubReleaseRepo(invalid), null, invalid);
    assert.equal(resolveUpdaterFeed({ environment: { PIALO_RELEASE_REPO: invalid } }), null, invalid);
  }
});

test('an explicit update URL becomes the generic feed', () => {
  assert.deepEqual(resolveUpdaterFeed({
    environment: { PIALO_UPDATER_URL: 'https://updates.example.com/pialo/' },
  }), {
    provider: 'generic',
    url: 'https://updates.example.com/pialo/',
  });
});

test('invalid or non-HTTP explicit update URLs stay disabled instead of falling back to GitHub', () => {
  for (const value of ['not-a-url', 'ftp://updates.example.com/feed', 'file:///tmp/feed', 'https://user:secret@updates.example.com/feed']) {
    assert.equal(resolveUpdaterFeed({ environment: { PIALO_UPDATER_URL: value } }), null, value);
  }
  for (const empty of ['', '   ']) {
    assert.deepEqual(resolveUpdaterFeed({ environment: { PIALO_UPDATER_URL: empty } }), {
      provider: 'github',
      owner: DEFAULT_GITHUB_RELEASE_OWNER,
      repo: DEFAULT_GITHUB_RELEASE_REPO,
      releaseType: 'release',
    });
  }
});

test('the E2E loopback feed wins over the default and configured URL only in an explicit test build', () => {
  assert.deepEqual(resolveUpdaterFeed({
    environment: overrideEnvironment,
    testBuild: true,
  }), {
    provider: 'generic',
    url: 'http://127.0.0.1:49152/updates/',
  });

  assert.deepEqual(resolveUpdaterFeed({ environment: overrideEnvironment }), {
    provider: 'github',
    owner: DEFAULT_GITHUB_RELEASE_OWNER,
    repo: DEFAULT_GITHUB_RELEASE_REPO,
    releaseType: 'release',
  });
  assert.deepEqual(resolveUpdaterFeed({ environment: { ...overrideEnvironment, PIALO_E2E: '0' }, testBuild: true }), {
    provider: 'github',
    owner: DEFAULT_GITHUB_RELEASE_OWNER,
    repo: DEFAULT_GITHUB_RELEASE_REPO,
    releaseType: 'release',
  });
  assert.deepEqual(resolveUpdaterFeed({ environment: { PIALO_UPDATER_E2E_URL: overrideEnvironment.PIALO_UPDATER_E2E_URL }, testBuild: true }), {
    provider: 'github',
    owner: DEFAULT_GITHUB_RELEASE_OWNER,
    repo: DEFAULT_GITHUB_RELEASE_REPO,
    releaseType: 'release',
  });
});

test('an invalid E2E URL in E2E mode falls back to the configured feed, never to GitHub', () => {
  for (const url of ['https://example.com/feed', 'http://localhost/feed', '']) {
    assert.equal(resolveUpdaterFeed({
      environment: { ...overrideEnvironment, PIALO_UPDATER_E2E_URL: url },
      testBuild: true,
    }), null);

    assert.deepEqual(resolveUpdaterFeed({
      environment: {
        ...overrideEnvironment,
        PIALO_UPDATER_E2E_URL: url,
        PIALO_UPDATER_URL: 'https://updates.example.com/pialo/',
      },
      testBuild: true,
    }), {
      provider: 'generic',
      url: 'https://updates.example.com/pialo/',
    });
  }
});

test('builds GitHub release URLs for default and custom repositories and omits them for generic feeds', () => {
  assert.equal(
    buildGitHubReleaseUrl('0.2.4', {}),
    `https://github.com/${DEFAULT_GITHUB_RELEASE_OWNER}/${DEFAULT_GITHUB_RELEASE_REPO}/releases/tag/v0.2.4`,
  );
  assert.equal(
    buildGitHubReleaseUrl('0.2.4-canary.20261206.1', {}),
    `https://github.com/${DEFAULT_GITHUB_RELEASE_OWNER}/${DEFAULT_GITHUB_RELEASE_REPO}/releases/tag/canary`,
  );
  assert.equal(
    buildGitHubReleaseUrl('0.2.4', { PIALO_RELEASE_REPO: 'acme/pialo' }),
    'https://github.com/acme/pialo/releases/tag/v0.2.4',
  );
  assert.equal(
    buildGitHubReleaseUrl('0.2.4', { PIALO_UPDATER_URL: 'https://updates.example.com/pialo/' }),
    null,
  );
  assert.equal(
    buildGitHubReleaseUrl('0.2.4', overrideEnvironment, { testBuild: true }),
    null,
  );
});

test('accepts only credential-free loopback HTTP(S) URLs', () => {
  assert.equal(parseLoopbackUpdaterUrl('http://127.0.0.1:8080/feed'), 'http://127.0.0.1:8080/feed');
  assert.equal(parseLoopbackUpdaterUrl('https://127.255.0.1/feed/'), 'https://127.255.0.1/feed/');
  assert.equal(parseLoopbackUpdaterUrl('http://[::1]:8080/feed'), 'http://[::1]:8080/feed');

  for (const value of [
    'http://localhost:8080/feed',
    'http://0.0.0.0:8080/feed',
    'http://192.168.1.5:8080/feed',
    'https://example.com/feed',
    'file:///tmp/feed',
    'ftp://127.0.0.1/feed',
    'http://user:secret@127.0.0.1/feed',
    'http://127.0.0.1/feed?token=secret',
    'http://127.0.0.1/feed#fragment',
    'not-a-url',
  ]) assert.equal(parseLoopbackUpdaterUrl(value), null, value);
});

test('the Canary channel reads the canary pre-release; on a release build every other stored value is Stable', () => {
  assert.equal(normalizeUpdateChannel('canary', '2.6.1'), 'canary');
  for (const value of ['stable', undefined, null, 'beta', 'Canary', 1]) assert.equal(normalizeUpdateChannel(value, '2.6.1'), 'stable');
  assert.deepEqual(['stable', 'canary', 'beta', undefined].map(isUpdateChannel), [true, true, false, false]);
});

test('a Canary build nobody picked a channel for stays on Canary; a stored pick wins', () => {
  const canaryBuild = '2.6.2-canary.20261105.7';
  for (const value of [undefined, null, 'beta']) assert.equal(normalizeUpdateChannel(value, canaryBuild), 'canary');
  assert.equal(normalizeUpdateChannel('stable', canaryBuild), 'stable');
});

test('a Canary build is told by the canary pre-release part of its version', () => {
  assert.equal(isCanaryVersion('2.5.4-canary.20261030.123'), true);
  for (const version of ['2.5.4', '2.5.4-beta.1', 'canary', undefined]) assert.equal(isCanaryVersion(version), false);
});
