export const DEFAULT_GITHUB_RELEASE_OWNER = 'seam95';
export const DEFAULT_GITHUB_RELEASE_REPO = 'pialo';
export const DEFAULT_GITHUB_RELEASE_SLUG = `${DEFAULT_GITHUB_RELEASE_OWNER}/${DEFAULT_GITHUB_RELEASE_REPO}`;

export const isUpdateChannel = (value) => value === 'stable' || value === 'canary';

export const isCanaryVersion = (version) => /-canary\./.test(String(version ?? ''));

export const normalizeUpdateChannel = (value, appVersion) => {
  if (isUpdateChannel(value)) return value;
  return isCanaryVersion(appVersion) ? 'canary' : 'stable';
};

const isLoopbackHostname = (hostname) => {
  if (hostname === '::1' || hostname === '[::1]') return true;
  const octets = hostname.split('.');
  if (octets.length !== 4 || octets.some((octet) => !/^\d{1,3}$/.test(octet))) return false;
  const values = octets.map(Number);
  return values[0] === 127 && values.every((value) => value <= 255);
};

export const parseLoopbackUpdaterUrl = (value) => {
  if (!value) return null;
  try {
    const url = new URL(value);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:')
      || !isLoopbackHostname(url.hostname)
      || url.username
      || url.password
      || url.search
      || url.hash) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
};

const parseConfiguredUpdaterUrl = (value) => {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
};

const GITHUB_SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/;

export const parseGitHubReleaseRepo = (value) => {
  const raw = String(value ?? '').trim().replace(/^\/+|\/+$/g, '');
  if (!raw) return null;
  const parts = raw.split('/');
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  if (!owner || !repo || owner === '.' || owner === '..' || repo === '.' || repo === '..') return null;
  if (!GITHUB_SEGMENT_PATTERN.test(owner) || !GITHUB_SEGMENT_PATTERN.test(repo)) return null;
  return { owner, repo, slug: `${owner}/${repo}` };
};

export const resolveGitHubReleaseTarget = (environment = process.env) => {
  const configured = environment.PIALO_RELEASE_REPO;
  if (configured !== undefined && String(configured).trim() !== '') {
    return parseGitHubReleaseRepo(configured);
  }
  return {
    owner: DEFAULT_GITHUB_RELEASE_OWNER,
    repo: DEFAULT_GITHUB_RELEASE_REPO,
    slug: DEFAULT_GITHUB_RELEASE_SLUG,
  };
};

export const buildGitHubReleaseUrl = (version, environment = process.env, { testBuild = false } = {}) => {
  if (environment.PIALO_E2E === '1' && testBuild === true) return null;
  const rawCustomUrl = environment.PIALO_UPDATER_URL;
  if (rawCustomUrl !== undefined && String(rawCustomUrl).trim() !== '') return null;
  const target = resolveGitHubReleaseTarget(environment);
  if (!target) return null;
  const normalized = String(version ?? '').trim();
  if (!normalized) return `https://github.com/${target.slug}/releases`;
  const tag = isCanaryVersion(normalized) ? 'canary' : `v${normalized.replace(/^v/, '')}`;
  return `https://github.com/${target.slug}/releases/tag/${tag}`;
};

export const describeDisabledUpdaterReason = (environment = process.env) => (
  environment.PIALO_DISABLE_UPDATER === '1'
    ? 'PIALO_DISABLE_UPDATER=1'
    : 'no valid updater feed configured'
);

export const describeUpdaterFeedTarget = (feed) => (
  feed.provider === 'github' ? `${feed.owner}/${feed.repo}` : feed.url
);

export const resolveUpdaterFeed = ({
  environment = process.env,
  testBuild = false,
  channel = 'stable',
} = {}) => {
  if (environment.PIALO_DISABLE_UPDATER === '1') {
    return null;
  }

  if (environment.PIALO_E2E === '1' && testBuild === true) {
    const e2eUrl = parseLoopbackUpdaterUrl(environment.PIALO_UPDATER_E2E_URL);
    if (e2eUrl) return { provider: 'generic', url: e2eUrl };
    const fallbackUrl = parseConfiguredUpdaterUrl(environment.PIALO_UPDATER_URL);
    return fallbackUrl ? { provider: 'generic', url: fallbackUrl } : null;
  }

  const rawCustomUrl = environment.PIALO_UPDATER_URL;
  if (rawCustomUrl !== undefined && String(rawCustomUrl).trim() !== '') {
    const url = parseConfiguredUpdaterUrl(rawCustomUrl);
    return url ? { provider: 'generic', url } : null;
  }

  const target = resolveGitHubReleaseTarget(environment);
  if (!target) return null;
  if (channel === 'canary') {
    return {
      provider: 'generic',
      url: `https://github.com/${target.slug}/releases/download/canary/`,
    };
  }
  return {
    provider: 'github',
    owner: target.owner,
    repo: target.repo,
    releaseType: 'release',
  };
};
