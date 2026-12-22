import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';

const gitLibraries = {
  getPathDiff: vi.fn(),
  getPathDiffs: vi.fn(),
  getFileDiff: vi.fn(),
  getLog: vi.fn(),
  stageFiles: vi.fn(),
  unstageFiles: vi.fn(),
  isGitRepository: vi.fn(),
  getStatus: vi.fn(),
  createWorktree: vi.fn(),
  seedBranchTaskTitle: vi.fn(),
  setWorktreeTaskTitle: vi.fn(),
  markGeneratedBranchName: vi.fn(),
  validateWorktreeCreate: vi.fn(),
  getWorktrees: vi.fn(),
  resolvePrimaryWorktreeRoot: vi.fn(),
  getGlobalIdentity: vi.fn(),
  getCurrentIdentity: vi.fn(),
  getRemoteUrl: vi.fn(),
  getRemotes: vi.fn(),
  getRepositoryRemoteUrls: vi.fn(),
  getProfiles: vi.fn(),
  createProfile: vi.fn(),
  updateProfile: vi.fn(),
  getProfile: vi.fn(),
  setLocalIdentity: vi.fn(),
  clearLocalIdentity: vi.fn(),
  observeWorktreeTopology: vi.fn(),
  subscribeWorktreeTopologyChanges: vi.fn(),
  removeWorktree: vi.fn(),
  teardownWorktree: vi.fn(),
  archiveWorktree: vi.fn(),
  listWorktreeArchives: vi.fn(),
  deleteWorktreeArchive: vi.fn(),
  deleteBranch: vi.fn(),
};

vi.mock('./index.js', () => ({
  getPathDiff: gitLibraries.getPathDiff,
  getPathDiffs: gitLibraries.getPathDiffs,
  getFileDiff: gitLibraries.getFileDiff,
  getLog: gitLibraries.getLog,
  stageFiles: gitLibraries.stageFiles,
  unstageFiles: gitLibraries.unstageFiles,
  isGitRepository: gitLibraries.isGitRepository,
  getStatus: gitLibraries.getStatus,
  createWorktree: gitLibraries.createWorktree,
  seedBranchTaskTitle: gitLibraries.seedBranchTaskTitle,
  setWorktreeTaskTitle: gitLibraries.setWorktreeTaskTitle,
  markGeneratedBranchName: gitLibraries.markGeneratedBranchName,
  validateWorktreeCreate: gitLibraries.validateWorktreeCreate,
  getWorktrees: gitLibraries.getWorktrees,
  resolvePrimaryWorktreeRoot: gitLibraries.resolvePrimaryWorktreeRoot,
  getGlobalIdentity: gitLibraries.getGlobalIdentity,
  getCurrentIdentity: gitLibraries.getCurrentIdentity,
  getRemoteUrl: gitLibraries.getRemoteUrl,
  getRemotes: gitLibraries.getRemotes,
  getRepositoryRemoteUrls: gitLibraries.getRepositoryRemoteUrls,
  getProfiles: gitLibraries.getProfiles,
  createProfile: gitLibraries.createProfile,
  updateProfile: gitLibraries.updateProfile,
  getProfile: gitLibraries.getProfile,
  setLocalIdentity: gitLibraries.setLocalIdentity,
  clearLocalIdentity: gitLibraries.clearLocalIdentity,
  observeWorktreeTopology: gitLibraries.observeWorktreeTopology,
  subscribeWorktreeTopologyChanges: gitLibraries.subscribeWorktreeTopologyChanges,
  removeWorktree: gitLibraries.removeWorktree,
  teardownWorktree: gitLibraries.teardownWorktree,
  archiveWorktree: gitLibraries.archiveWorktree,
  listWorktreeArchives: gitLibraries.listWorktreeArchives,
  deleteWorktreeArchive: gitLibraries.deleteWorktreeArchive,
  deleteBranch: gitLibraries.deleteBranch,
}));

const { registerGitRoutes } = await import('./routes.js');

const createRouteRegistry = () => {
  const routes = new Map();

  return {
    app: {
      get(routePath, handler) {
        routes.set(`GET ${routePath}`, handler);
      },
      post(routePath, handler) {
        routes.set(`POST ${routePath}`, handler);
      },
      put(routePath, handler) {
        routes.set(`PUT ${routePath}`, handler);
      },
      delete(routePath, handler) {
        routes.set(`DELETE ${routePath}`, handler);
      },
    },
    getRoute(method, routePath) {
      return routes.get(`${method} ${routePath}`);
    },
  };
};

const createMockResponse = () => {
  let statusCode = 200;
  let body = null;

  return {
    status(code) {
      statusCode = code;
      return this;
    },
    set() {
      return this;
    },
    json(payload) {
      body = payload;
    },
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
  };
};

it('streams a complete non-repository status beside valid repository statuses', async () => {
  const { app, getRoute } = createRouteRegistry();
  registerGitRoutes(app);
  gitLibraries.isGitRepository.mockImplementation(async directory => directory !== '/plain-folder');
  const status = { current: 'main', tracking: null, ahead: 0, behind: 0, files: [], isClean: true };
  gitLibraries.getStatus.mockResolvedValue(status);
  // Resolve the route registry's lazy import before its concurrent workers.
  await getRoute('GET', '/api/git/check')({ query: { directory: '/plain-folder' } }, createMockResponse());
  gitLibraries.isGitRepository.mockClear();
  const lines = [];
  const response = Object.assign(new EventEmitter(), {
    setHeader() {}, flushHeaders() {}, end() {},
    write(line) { lines.push(JSON.parse(line)); return true; },
  });
  await getRoute('POST', '/api/git/status/batch')({ body: { directories: ['/plain-folder', '/repo'] } }, response);
  expect(lines).toEqual([
    { directory: '/plain-folder', isGitRepository: false, status: { ...status, current: '' } },
    { directory: '/repo', isGitRepository: true, status },
  ]);
});

describe('worktree title ownership', () => {
  it.each([[undefined, 'user'], ['user', 'user'], ['agent', 'agent']])('accepts %s ownership as %s', async (by, expected) => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    gitLibraries.setWorktreeTaskTitle.mockResolvedValueOnce({ title: 'Task', branch: 'fix/task', applied: true });
    const response = createMockResponse();
    await getRoute('PUT', '/api/git/worktrees/title')({ query: { directory: '/wt' }, body: { title: 'Task', by } }, response);
    expect(response.statusCode).toBe(200);
    expect(gitLibraries.setWorktreeTaskTitle).toHaveBeenLastCalledWith('/wt', { title: 'Task', by: expected });
  });

  it('refuses unknown ownership', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();
    const calls = gitLibraries.setWorktreeTaskTitle.mock.calls.length;
    await getRoute('PUT', '/api/git/worktrees/title')({ query: { directory: '/wt' }, body: { title: 'Task', by: 'unknown' } }, response);
    expect(response.statusCode).toBe(400);
    expect(gitLibraries.setWorktreeTaskTitle.mock.calls.length).toBe(calls);
  });
});

describe('git diff failures', () => {
  it.each([
    ['GET', 'diff', 'getPathDiff'],
    ['GET', 'file-diff', 'getFileDiff'],
    ['POST', 'diffs', 'getPathDiffs'],
  ])('keeps unexpected %s %s failures as 500', async (method, endpoint, operation) => {
    gitLibraries[operation].mockRejectedValueOnce(new Error('permission denied'));
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await getRoute(method, `/api/git/${endpoint}`)({ query: { directory: '/repo', path: 'file.txt' }, body: { paths: ['file.txt'] } }, response);
      expect(response.statusCode).toBe(500);
      expect(response.body).toEqual({ error: 'permission denied' });
      expect(error).toHaveBeenCalledOnce();
    } finally {
      error.mockRestore();
    }
  });

  it.each([['path_not_found', 404], ['nested_repository', 422], ['untracked_directory', 422]])('preserves %s path errors', async (code, status) => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    for (const [endpoint, operation] of [['diff', 'getPathDiff'], ['file-diff', 'getFileDiff']]) {
      gitLibraries[operation].mockRejectedValueOnce(Object.assign(new Error('Path unavailable'), { code }));
      const response = createMockResponse();
      await getRoute('GET', `/api/git/${endpoint}`)({ query: { directory: '/repo', path: 'file.txt' } }, response);
      expect(response.statusCode).toBe(status);
      expect(response.body).toEqual({ code, error: 'Path unavailable' });
    }
  });
});

describe('git route renderer DTOs', () => {
  beforeEach(() => {
    gitLibraries.getGlobalIdentity.mockReset();
    gitLibraries.getCurrentIdentity.mockReset();
    gitLibraries.getRemoteUrl.mockReset();
    gitLibraries.getRemotes.mockReset();
    gitLibraries.getRepositoryRemoteUrls.mockReset();
    gitLibraries.getRepositoryRemoteUrls.mockResolvedValue([]);
    gitLibraries.getProfiles.mockReset();
    gitLibraries.createProfile.mockReset();
    gitLibraries.updateProfile.mockReset();
    gitLibraries.getProfile.mockReset();
    gitLibraries.setLocalIdentity.mockReset();
  });

  it('omits SSH transport configuration from identity summaries', async () => {
    gitLibraries.getGlobalIdentity.mockResolvedValue({
      userName: 'Global Author', userEmail: 'global@example.com', sshCommand: 'ssh -i /private/global-key',
    });
    gitLibraries.getCurrentIdentity.mockResolvedValue({
      userName: 'Local Author', userEmail: 'local@example.com', sshCommand: 'ssh -i /private/local-key',
    });
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const globalResponse = createMockResponse();
    const currentResponse = createMockResponse();

    await getRoute('GET', '/api/git/global-identity')({ query: {} }, globalResponse);
    await getRoute('GET', '/api/git/current-identity')({ query: { directory: '/repo' } }, currentResponse);

    expect(globalResponse.body).toEqual({ userName: 'Global Author', userEmail: 'global@example.com' });
    expect(currentResponse.body).toEqual({ userName: 'Local Author', userEmail: 'local@example.com' });
  });

  it('redacts remote credentials, query parameters, and fragments', async () => {
    const rawUrl = 'https://token:password@Example.com/team/repo.git?access=secret#fragment';
    gitLibraries.getRemoteUrl.mockResolvedValue(rawUrl);
    gitLibraries.getRemotes.mockResolvedValue([{ name: 'origin', fetchUrl: rawUrl, pushUrl: rawUrl }]);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const urlResponse = createMockResponse();
    const remotesResponse = createMockResponse();

    await getRoute('GET', '/api/git/remote-url')({ query: { directory: '/repo' } }, urlResponse);
    await getRoute('GET', '/api/git/remotes')({ query: { directory: '/repo' } }, remotesResponse);

    expect(urlResponse.body).toEqual({ url: 'https://example.com/team/repo.git' });
    expect(remotesResponse.body).toEqual([{
      name: 'origin', fetchUrl: 'https://example.com/team/repo.git', pushUrl: 'https://example.com/team/repo.git',
    }]);
  });

  it('drops malformed URL-like remotes instead of exposing their raw text', async () => {
    gitLibraries.getRemoteUrl.mockResolvedValue('https://token:secret@');
    gitLibraries.getRemotes.mockResolvedValue([{
      name: 'origin', fetchUrl: 'https://token:secret@', pushUrl: 'https://token:secret@',
    }]);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const urlResponse = createMockResponse();
    const remotesResponse = createMockResponse();

    await getRoute('GET', '/api/git/remote-url')({ query: { directory: '/repo' } }, urlResponse);
    await getRoute('GET', '/api/git/remotes')({ query: { directory: '/repo' } }, remotesResponse);

    expect(urlResponse.body).toEqual({ url: null });
    expect(remotesResponse.body).toEqual([{ name: 'origin', fetchUrl: '', pushUrl: '' }]);
  });

  it('does not offer a remote that is a path on disk', async () => {
    gitLibraries.getRemotes.mockResolvedValue([
      // A path with a space reads as empty here, the way simple-git splits it.
      { name: 'backup', fetchUrl: '', pushUrl: '' },
      { name: 'mirror', fetchUrl: 'https://example.com/team/mirror.git', pushUrl: 'file:///srv/git/mirror.git' },
      { name: 'origin', fetchUrl: 'git@example.com:team/repo.git', pushUrl: 'git@example.com:team/repo.git' },
    ]);
    gitLibraries.getRepositoryRemoteUrls.mockResolvedValue([
      { name: 'backup', fetchUrl: '/srv/My Drive/project.git', pushUrl: '/srv/My Drive/project.git' },
      { name: 'mirror', fetchUrl: 'https://example.com/team/mirror.git', pushUrl: 'file:///srv/git/mirror.git' },
      { name: 'origin', fetchUrl: 'git@example.com:team/repo.git', pushUrl: 'git@example.com:team/repo.git' },
    ]);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('GET', '/api/git/remotes')({ query: { directory: '/repo' } }, response);

    expect(response.body).toEqual([
      { name: 'origin', fetchUrl: 'git@example.com:team/repo.git', pushUrl: 'git@example.com:team/repo.git' },
    ]);
  });

  it('projects stored profiles to the public author DTO', async () => {
    gitLibraries.getProfiles.mockReturnValue([{
      id: 'author-one', name: 'Work', userName: 'Author', userEmail: 'author@example.com',
      authType: 'ssh', sshKey: '/private/key', host: 'legacy.example',
      signCommits: true, signingKey: '/public/signing.pub', color: 'string', icon: 'briefcase',
    }]);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('GET', '/api/git/identities')({ query: {} }, response);

    expect(response.body).toEqual([{
      id: 'author-one', name: 'Work', userName: 'Author', userEmail: 'author@example.com',
      // The legacy transport fields name no credential this build can resolve,
      // so the identity reads as System Git with no account.
      transport: 'system',
      signCommits: true, signingKey: '/public/signing.pub', color: 'string', icon: 'briefcase',
    }]);
  });

  it('rejects legacy profile fields before create or update', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const createResponse = createMockResponse();
    const updateResponse = createMockResponse();
    const profile = { id: 'author-one', name: 'Work', userName: 'Author', userEmail: 'author@example.com' };

    await getRoute('POST', '/api/git/identities')({ body: { ...profile, sshKey: '/client/key' } }, createResponse);
    await getRoute('PUT', '/api/git/identities/:id')({
      params: { id: profile.id }, body: { ...profile, authType: 'token', host: 'legacy.example' },
    }, updateResponse);

    expect(createResponse.statusCode).toBe(400);
    expect(updateResponse.statusCode).toBe(400);
    expect(gitLibraries.createProfile).not.toHaveBeenCalled();
    expect(gitLibraries.updateProfile).not.toHaveBeenCalled();
  });

  it('applies the global author by removing the repository own, never copying it in', async () => {
    gitLibraries.getGlobalIdentity.mockResolvedValue({
      userName: 'Global Author', userEmail: 'global@example.com', sshCommand: 'ssh -i /private/global-key',
    });
    gitLibraries.clearLocalIdentity.mockResolvedValue(true);
    gitLibraries.setLocalIdentity.mockResolvedValue(undefined);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/set-identity')({
      query: { directory: '/repo' }, body: { profileId: 'global' },
    }, response);

    // The global identity is the machine's own setup: System Git, no account.
    const globalProfile = {
      id: 'global', name: 'Global Author', userName: 'Global Author', userEmail: 'global@example.com',
      transport: 'system',
    };
    // Choosing it means no override applies here, so the repository stops
    // naming an author rather than pinning the machine's current one.
    expect(gitLibraries.clearLocalIdentity).toHaveBeenCalledWith('/repo');
    expect(gitLibraries.setLocalIdentity).not.toHaveBeenCalled();
    expect(response.body).toEqual({ success: true, profile: globalProfile });
  });

  it('applies the global author on a machine that has none of its own', async () => {
    // A fresh install has no user.name anywhere. "No override applies here" is
    // still a true thing to say about a repository, and refusing it left the
    // provider and transport applied with the author half-written.
    gitLibraries.getGlobalIdentity.mockResolvedValue({ userName: null, userEmail: null, sshCommand: null });
    gitLibraries.clearLocalIdentity.mockResolvedValue(true);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/set-identity')({
      query: { directory: '/repo' }, body: { profileId: 'global' },
    }, response);

    expect(gitLibraries.clearLocalIdentity).toHaveBeenCalledWith('/repo');
    expect(gitLibraries.setLocalIdentity).not.toHaveBeenCalled();
    expect(response.body).toEqual({ success: true, profile: null });
    expect(response.statusCode).toBe(200);
  });

  it('does not pass retained migration fields into author application', async () => {
    gitLibraries.getProfile.mockReturnValue({
      id: 'author-one', name: 'Work', userName: 'Author', userEmail: 'author@example.com',
      authType: 'ssh', sshKey: '/private/key', host: 'legacy.example',
      signCommits: true, signingKey: '/public/signing.pub',
    });
    gitLibraries.setLocalIdentity.mockResolvedValue(undefined);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/set-identity')({
      query: { directory: '/repo' }, body: { profileId: 'author-one' },
    }, response);

    const publicProfile = {
      id: 'author-one', name: 'Work', userName: 'Author', userEmail: 'author@example.com',
      transport: 'system',
      signCommits: true, signingKey: '/public/signing.pub',
    };
    expect(gitLibraries.setLocalIdentity).toHaveBeenCalledWith('/repo', publicProfile, 'author-one');
    expect(response.body).toEqual({ success: true, profile: publicProfile });
  });
});

describe('git log errors', () => {
  it('returns a missing revision as 404 without logging a server failure', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    gitLibraries.getLog.mockRejectedValueOnce(Object.assign(new Error("Revision 'feature' not found"), { code: 'revision_not_found' }));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = createMockResponse();
      await getRoute('GET', '/api/git/log')({ query: { directory: '/repo', to: 'feature' } }, res);
      expect(res.statusCode).toBe(404);
      expect(res.body).toMatchObject({ code: 'revision_not_found' });
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it('keeps unexpected Git failures as server errors', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    gitLibraries.getLog.mockRejectedValueOnce(new Error('Git failed'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = createMockResponse();
      await getRoute('GET', '/api/git/log')({ query: { directory: '/repo', to: 'feature' } }, res);
      expect(res.statusCode).toBe(500);
      expect(log).toHaveBeenCalledOnce();
    } finally {
      log.mockRestore();
    }
  });
});

describe('git log filters', () => {
  beforeEach(() => {
    gitLibraries.getLog.mockReset();
    gitLibraries.getLog.mockResolvedValue({ all: [], latest: null, total: 0 });
  });

  it('passes every filter through to getLog and normalizes dates', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const res = createMockResponse();

    await getRoute('GET', '/api/git/log')({
      query: {
        directory: '/repo',
        all: 'true',
        maxCount: '120',
        query: '  graph  ',
        ref: 'main',
        author: ' Alice ',
        path: 'src/graph',
        since: '2024-01-01',
        until: '2024-03-01',
        noMerges: 'true',
        cursor: '1:25',
      },
    }, res);

    expect(gitLibraries.getLog).toHaveBeenCalledWith('/repo', {
      maxCount: 120,
      from: undefined,
      to: undefined,
      file: undefined,
      all: true,
      query: 'graph',
      ref: 'main',
      author: 'Alice',
      path: 'src/graph',
      since: '2024-01-01T00:00:00',
      until: '2024-03-01T23:59:59',
      noMerges: true,
      cursor: '1:25',
    });
    expect(res.statusCode).toBe(200);
  });

  it('keeps the call shape unchanged when no filter is requested', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);

    await getRoute('GET', '/api/git/log')({
      query: { directory: '/repo', query: '', author: '', path: '', since: '', until: '' },
    }, createMockResponse());

    expect(gitLibraries.getLog).toHaveBeenCalledWith('/repo', {
      maxCount: undefined,
      from: undefined,
      to: undefined,
      file: undefined,
      all: false,
    });
  });

  it('limits maxCount to the 1..500 range', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const route = getRoute('GET', '/api/git/log');

    await route({ query: { directory: '/repo', maxCount: '9000' } }, createMockResponse());
    expect(gitLibraries.getLog).toHaveBeenLastCalledWith('/repo', expect.objectContaining({ maxCount: 500 }));

    await route({ query: { directory: '/repo', maxCount: '0' } }, createMockResponse());
    expect(gitLibraries.getLog).toHaveBeenLastCalledWith('/repo', expect.objectContaining({ maxCount: 1 }));
  });

  it('rejects unusable dates and filters instead of returning an unfiltered log', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const route = getRoute('GET', '/api/git/log');

    for (const query of [
      { directory: '/repo', all: 'true', cursor: '-1:2' },
      { directory: '/repo', cursor: '0:0' },
      { directory: '/repo', since: 'yesterday' },
      { directory: '/repo', until: '2024-13-40' },
      { directory: '/repo', path: '../secret' },
      { directory: '/repo', ref: '--exec=touch /tmp/pwned' },
    ]) {
      const res = createMockResponse();
      await route({ query }, res);
      expect(res.statusCode).toBe(400);
    }
    expect(gitLibraries.getLog).not.toHaveBeenCalled();
  });

  it('rejects filters that the plain history endpoint cannot apply', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const res = createMockResponse();

    await getRoute('GET', '/api/git/log')({ query: { directory: '/repo', query: 'graph' } }, res);

    expect(res.statusCode).toBe(400);
    expect(gitLibraries.getLog).not.toHaveBeenCalled();
  });

  it('rejects query parameters that are not a single string', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const route = getRoute('GET', '/api/git/log');

    for (const query of [
      { directory: '/repo', all: 'true', query: ['graph', 'search'] },
      { directory: '/repo', all: 'true', query: { text: 'graph' } },
      { directory: '/repo', author: ['a', 'b'] },
    ]) {
      const res = createMockResponse();
      await route({ query }, res);
      expect(res.statusCode).toBe(400);
      expect(res.body).toMatchObject({ code: 'invalid_argument' });
    }
    expect(gitLibraries.getLog).not.toHaveBeenCalled();
  });

  it('rejects bracketed and dotted spellings of the filter parameters', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const route = getRoute('GET', '/api/git/log');

    // The Express 5 `simple` query parser keeps these as raw keys, so they never
    // reach the exact-name checks above and must be rejected by their base name.
    for (const query of [
      { directory: '/repo', all: 'true', 'query[x]': '1' },
      { directory: '/repo', all: 'true', 'query[]': 'a' },
      { directory: '/repo', all: 'true', 'author[0]': 'Alice' },
      { directory: '/repo', all: 'true', 'path.value': 'src' },
    ]) {
      const res = createMockResponse();
      await route({ query }, res);
      expect(res.statusCode).toBe(400);
      expect(res.body).toMatchObject({ code: 'invalid_argument' });
    }
    expect(gitLibraries.getLog).not.toHaveBeenCalled();
  });

  it('returns the empty log for a ref in a repository with no commits', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    gitLibraries.getLog.mockResolvedValueOnce({ all: [], latest: null, total: 0, hasMore: false });
    const res = createMockResponse();

    await getRoute('GET', '/api/git/log')({ query: { directory: '/empty', all: 'true', ref: 'main' } }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ all: [], latest: null, total: 0, hasMore: false });
    expect(gitLibraries.getLog).toHaveBeenCalledWith('/empty', expect.objectContaining({ all: true, ref: 'main' }));
  });

  it('returns an unknown ref as 404 without logging a server failure', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    gitLibraries.getLog.mockRejectedValueOnce(Object.assign(new Error("Revision 'gone' not found"), { code: 'revision_not_found' }));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = createMockResponse();
      await getRoute('GET', '/api/git/log')({ query: { directory: '/repo', ref: 'gone', all: 'true' } }, res);
      expect(res.statusCode).toBe(404);
      expect(res.body).toMatchObject({ code: 'revision_not_found' });
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});

describe('git routes index mutations', () => {
  beforeEach(() => {
    gitLibraries.stageFiles.mockReset();
    gitLibraries.unstageFiles.mockReset();
    gitLibraries.isGitRepository.mockReset();
    gitLibraries.getStatus.mockReset();
  });

  it('accepts legacy stage path payloads', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/stage')(
      { query: { directory: '/repo' }, body: { path: 'a.ts' } },
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(gitLibraries.stageFiles).toHaveBeenCalledWith('/repo', ['a.ts']);
  });

  it('accepts bulk stage paths payloads', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/stage')(
      { query: { directory: '/repo' }, body: { paths: ['a.ts', 'b.ts'] } },
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(gitLibraries.stageFiles).toHaveBeenCalledWith('/repo', ['a.ts', 'b.ts']);
  });

  it('accepts legacy unstage path payloads', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/unstage')(
      { query: { directory: '/repo' }, body: { path: 'a.ts' } },
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(gitLibraries.unstageFiles).toHaveBeenCalledWith('/repo', ['a.ts']);
  });

  it('accepts bulk unstage paths payloads', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/unstage')(
      { query: { directory: '/repo' }, body: { paths: ['a.ts', 'b.ts'] } },
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(gitLibraries.unstageFiles).toHaveBeenCalledWith('/repo', ['a.ts', 'b.ts']);
  });

  it('rejects invalid path payloads before calling git', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/stage')(
      { query: { directory: '/repo' }, body: { paths: [' ', null] } },
      response,
    );

    expect(response.statusCode).toBe(400);
    expect(response.body).toEqual({ error: 'path parameter is required' });
    expect(gitLibraries.stageFiles).not.toHaveBeenCalled();
  });
});

describe('git worktree topology routes', () => {
  beforeEach(() => {
    gitLibraries.isGitRepository.mockReset();
    gitLibraries.getStatus.mockReset();
    gitLibraries.getWorktrees.mockReset();
    gitLibraries.observeWorktreeTopology.mockReset();
    gitLibraries.subscribeWorktreeTopologyChanges.mockReset();
    gitLibraries.observeWorktreeTopology.mockResolvedValue(undefined);
  });

  it('observes the repository topology while serving status, never for non-repositories', async () => {
    gitLibraries.isGitRepository.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    gitLibraries.getStatus.mockResolvedValue({ current: 'main' });
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const route = getRoute('GET', '/api/git/status');

    const repoResponse = createMockResponse();
    await route({ query: { directory: '/repo' } }, repoResponse);
    expect(repoResponse.body).toEqual({ current: 'main' });
    expect(gitLibraries.observeWorktreeTopology).toHaveBeenCalledWith('/repo');

    await route({ query: { directory: '/plain-folder' } }, createMockResponse());
    expect(gitLibraries.observeWorktreeTopology).toHaveBeenCalledTimes(1);
  });

  it('observes topology after a repository listing and reports listing failures', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    gitLibraries.getWorktrees
      .mockResolvedValueOnce([{ path: '/repo', branch: 'main' }])
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('git failed'));
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const route = getRoute('GET', '/api/git/worktrees');

    const listed = createMockResponse();
    await route({ query: { directory: '/repo' } }, listed);
    expect(listed.body).toEqual([{ path: '/repo', branch: 'main' }]);
    expect(gitLibraries.observeWorktreeTopology).toHaveBeenCalledWith('/repo');

    await route({ query: { directory: '/plain-folder' } }, createMockResponse());
    expect(gitLibraries.observeWorktreeTopology).toHaveBeenCalledTimes(1);

    const failed = createMockResponse();
    await route({ query: { directory: '/repo' } }, failed);
    expect(failed.statusCode).toBe(500);
    expect(failed.body).toEqual({ error: 'git failed' });

    const { directoryReachability } = await import('../directory-reachability/index.js');
    const reachabilitySpy = vi.spyOn(directoryReachability, 'check').mockResolvedValueOnce({
      state: 'unreachable',
      detail: 'mount offline',
    });
    gitLibraries.getWorktrees.mockResolvedValueOnce([{ path: '/mnt/offline', branch: 'main' }]);
    const unreachableResponse = createMockResponse();
    await route({ query: { directory: '/mnt/offline' } }, unreachableResponse);
    expect(unreachableResponse.body).toEqual([{ path: '/mnt/offline', branch: 'main' }]);
    expect(gitLibraries.observeWorktreeTopology).toHaveBeenCalledTimes(1);
    reachabilitySpy.mockRestore();
    errorSpy.mockRestore();
  });
});

describe('git worktree archive routes', () => {
  const worktreeBootstrapStore = { remove: vi.fn() };

  it('archives with the sessions, the bootstrap store and a disposal hook, like a removal', async () => {
    gitLibraries.archiveWorktree.mockResolvedValue({ id: 'a1' });
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, {
      worktreeBootstrapStore,
      disposeDirectoryTree: async () => undefined,
    });
    const response = createMockResponse();
    await getRoute('POST', '/api/git/worktrees/archives')(
      { query: { directory: '/repo' }, body: { directory: '/repo/wt', id: 'a1', sessionIds: ['ses_1'] } },
      response,
    );
    expect(response.statusCode).toBe(200);
    expect(gitLibraries.archiveWorktree).toHaveBeenCalledWith('/repo', expect.objectContaining({
      directory: '/repo/wt',
      id: 'a1',
      sessionIds: ['ses_1'],
      disposeInstance: expect.any(Function),
    }), { bootstrapStore: worktreeBootstrapStore });
  });

  it('answers 404 for an archive that is gone', async () => {
    gitLibraries.deleteWorktreeArchive.mockRejectedValue(Object.assign(new Error('Worktree archive not found'), { code: 'WORKTREE_ARCHIVE_NOT_FOUND' }));
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, { worktreeBootstrapStore });
    const response = createMockResponse();
    await getRoute('DELETE', '/api/git/worktrees/archives')({ query: { directory: '/repo' }, body: { id: 'gone' } }, response);
    expect(response.statusCode).toBe(404);
  });

  it('lists the archives of the project', async () => {
    gitLibraries.listWorktreeArchives.mockResolvedValue([{ id: 'a1' }]);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, { worktreeBootstrapStore });
    const response = createMockResponse();
    await getRoute('GET', '/api/git/worktrees/archives')({ query: { directory: '/repo' } }, response);
    expect(response.body).toEqual({ archives: [{ id: 'a1' }] });
  });
});

describe('git worktree teardown routes', () => {
  const worktreeBootstrapStore = { remove: vi.fn() };
  const teardownFailure = () => Object.assign(new Error('Worktree teardown command failed, so the worktree was kept: no compose file'), { code: 'WORKTREE_TEARDOWN_FAILED' });

  beforeEach(() => {
    gitLibraries.removeWorktree.mockReset();
    gitLibraries.archiveWorktree.mockReset();
    gitLibraries.teardownWorktree.mockReset();
  });


  it('answers a failed teardown with its code, on a delete and on a teardown alone', async () => {
    gitLibraries.removeWorktree.mockRejectedValue(teardownFailure());
    gitLibraries.teardownWorktree.mockRejectedValue(teardownFailure());
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, { worktreeBootstrapStore });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const removal = createMockResponse();
      await getRoute('DELETE', '/api/git/worktrees')({ query: { directory: '/repo' }, body: { directory: '/repo/wt', teardownCommand: 'docker compose down' } }, removal);
      const teardown = createMockResponse();
      await getRoute('POST', '/api/git/worktrees/teardown')({ query: { directory: '/repo' }, body: { directory: '/repo/wt', teardownCommand: 'docker compose down' } }, teardown);
      for (const response of [removal, teardown]) {
        expect(response.statusCode).toBe(500);
        expect(response.body).toEqual({ error: 'Worktree teardown command failed, so the worktree was kept: no compose file', code: 'WORKTREE_TEARDOWN_FAILED' });
      }
      expect(gitLibraries.teardownWorktree).toHaveBeenCalledWith('/repo', expect.objectContaining({ directory: '/repo/wt', teardownCommand: 'docker compose down' }));
    } finally {
      consoleError.mockRestore();
    }
  });

  it('defaults DELETE /api/git/worktrees force to true and honors explicit false', async () => {
    gitLibraries.removeWorktree.mockResolvedValue(true);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, { worktreeBootstrapStore });

    await getRoute('DELETE', '/api/git/worktrees')(
      { query: { directory: '/repo' }, body: { directory: '/repo/wt' } },
      createMockResponse(),
    );
    expect(gitLibraries.removeWorktree).toHaveBeenLastCalledWith(
      '/repo',
      expect.objectContaining({ directory: '/repo/wt', force: true }),
      { bootstrapStore: worktreeBootstrapStore },
    );

    await getRoute('DELETE', '/api/git/worktrees')(
      { query: { directory: '/repo' }, body: { directory: '/repo/wt', force: false } },
      createMockResponse(),
    );
    expect(gitLibraries.removeWorktree).toHaveBeenLastCalledWith(
      '/repo',
      expect.objectContaining({ directory: '/repo/wt', force: false }),
      { bootstrapStore: worktreeBootstrapStore },
    );
  });
});

describe('git worktree removal instance disposal', () => {
  let fetchMock;
  const worktreeBootstrapStore = { remove: vi.fn() };

  const createJsonResponse = (payload, status = 200) => new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });

  beforeEach(() => {
    gitLibraries.removeWorktree.mockReset();
    fetchMock = vi.fn(async () => createJsonResponse(true));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('passes a disposal hook that releases the removed worktree through Pi', async () => {
    gitLibraries.removeWorktree.mockResolvedValue(true);
    const { app, getRoute } = createRouteRegistry();
    const disposeDirectoryTree = vi.fn(async () => undefined);
    registerGitRoutes(app, {
      worktreeBootstrapStore,
      emitWorktreeChanged: vi.fn(),
      disposeDirectoryTree,
    });

    const response = createMockResponse();
    await getRoute('DELETE', '/api/git/worktrees')(
      { query: { directory: '/repo' }, body: { directory: '/repo/wt', deleteLocalBranch: true } },
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ success: true });
    expect(gitLibraries.removeWorktree).toHaveBeenCalledWith('/repo', expect.objectContaining({
      directory: '/repo/wt',
      deleteLocalBranch: true,
    }), { bootstrapStore: worktreeBootstrapStore });

    const disposeInstance = gitLibraries.removeWorktree.mock.calls[0][1].disposeInstance;
    await disposeInstance('/repo/wt');
    expect(disposeDirectoryTree).toHaveBeenCalledWith('/repo/wt');
  });

  it('rejects disposal errors so the removal wrapper can warn without failing', async () => {
    gitLibraries.removeWorktree.mockResolvedValue(true);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, {
      worktreeBootstrapStore,
      disposeDirectoryTree: async () => { throw new Error('Bad request'); },
    });

    await getRoute('DELETE', '/api/git/worktrees')(
      { query: { directory: '/repo' }, body: { directory: '/repo/wt' } },
      createMockResponse(),
    );

    const disposeInstance = gitLibraries.removeWorktree.mock.calls[0][1].disposeInstance;
    await expect(disposeInstance('/repo/wt')).rejects.toThrow('Bad request');
  });

  it('removes a worktree without a disposal hook when the runtime helpers are absent', async () => {
    gitLibraries.removeWorktree.mockResolvedValue(true);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, { worktreeBootstrapStore });

    const response = createMockResponse();
    await getRoute('DELETE', '/api/git/worktrees')(
      { query: { directory: '/repo' }, body: { directory: '/repo/wt' } },
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ success: true });
    expect(gitLibraries.removeWorktree).toHaveBeenCalledWith('/repo', {
      directory: '/repo/wt',
      deleteLocalBranch: false,
      force: true,
      disposeInstance: undefined,
    }, { bootstrapStore: worktreeBootstrapStore });
  });
});

describe('git routes status discovery', () => {
  beforeEach(() => {
    gitLibraries.isGitRepository.mockReset();
    gitLibraries.getStatus.mockReset();
  });

  it('returns a soft non-repo payload for non-git folders', async () => {
    gitLibraries.isGitRepository.mockResolvedValue(false);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('GET', '/api/git/status')(
      { query: { directory: '/tmp/not-a-repo' } },
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      isGitRepository: false,
      current: '',
      tracking: null,
      ahead: 0,
      behind: 0,
      files: [],
      isClean: true,
    });
    expect(gitLibraries.getStatus).not.toHaveBeenCalled();
  });

  it('does not abort when getStatus throws a non-repo GitError', async () => {
    gitLibraries.isGitRepository.mockResolvedValue(true);
    gitLibraries.getStatus.mockRejectedValue(
      Object.assign(new Error('fatal: not a git repository (or any of the parent directories): .git'), {
        task: { commands: ['status'] },
      }),
    );
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('GET', '/api/git/status')(
      { query: { directory: '/opened/project' } },
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toMatchObject({ isGitRepository: false });
    expect(gitLibraries.getStatus).toHaveBeenCalledWith('/opened/project', { mode: undefined });
  });

  it('uses the opened project path from query arrays without falling back to cwd', async () => {
    gitLibraries.isGitRepository.mockResolvedValue(true);
    gitLibraries.getStatus.mockResolvedValue({ current: 'main', files: [], isClean: true, ahead: 0, behind: 0 });
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('GET', '/api/git/status')(
      { query: { directory: ['/opened/git-project', '/ignored'] } },
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(gitLibraries.isGitRepository).toHaveBeenCalledWith('/opened/git-project', { failOnGitError: true });
    expect(gitLibraries.getStatus).toHaveBeenCalledWith('/opened/git-project', { mode: undefined });
    expect(response.body).toMatchObject({ current: 'main' });
  });

  it("answers Git's own message when Git could not tell whether the folder is a repository", async () => {
    const message = "fatal: detected dubious ownership in repository at 'E:/Gitea/app'";
    gitLibraries.isGitRepository.mockRejectedValue(Object.assign(new Error(message), { code: 'GIT_REPOSITORY_UNREADABLE' }));
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);

    const status = createMockResponse();
    await getRoute('GET', '/api/git/status')({ query: { directory: '/opened/project' } }, status);
    expect(status.statusCode).toBe(500);
    expect(status.body).toEqual({ error: message, code: 'GIT_REPOSITORY_UNREADABLE' });

    const check = createMockResponse();
    await getRoute('GET', '/api/git/check')({ query: { directory: '/opened/project' } }, check);
    expect(check.statusCode).toBe(500);
    expect(check.body).toEqual({ error: message, code: 'GIT_REPOSITORY_UNREADABLE' });
    expect(gitLibraries.getStatus).not.toHaveBeenCalled();
  });
});

describe('git network operation routes', () => {
  const snapshot = {
    operationId: 'git_one',
    runtimeIdentity: { id: 'server_one', platform: 'web' },
    transport: { mode: 'system', verification: { status: 'unverified', reason: 'system-credentials' } },
    target: {
      operation: 'clone',
      remote: { displayUrl: 'https://example.com/repository.git', fingerprint: 'remote' },
      destination: { displayName: 'repository', fingerprint: 'destination' },
    },
    completedSteps: [],
    state: 'planned',
  };

  it('registers plan, execute, read, and cancel against one service', async () => {
    const networkOperations = {
      plan: vi.fn(async () => snapshot),
      execute: vi.fn(async () => ({ ...snapshot, state: 'succeeded' })),
      get: vi.fn(() => snapshot),
      cancel: vi.fn(() => ({ ...snapshot, state: 'cancelled', error: { code: 'CANCELLED', message: 'Cancelled' } })),
    };
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, { networkOperations });

    const planned = createMockResponse();
    await getRoute('POST', '/api/git/network-operations')({ body: { operation: 'clone' } }, planned);
    expect(planned.statusCode).toBe(201);
    expect(planned.body).toEqual(snapshot);

    const executed = createMockResponse();
    await getRoute('POST', '/api/git/network-operations/:id/execute')({ params: { id: 'git_one' }, body: {} }, executed);
    expect(executed.body.state).toBe('succeeded');

    const read = createMockResponse();
    await getRoute('GET', '/api/git/network-operations/:id')({ params: { id: 'git_one' } }, read);
    expect(read.body).toEqual(snapshot);

    const cancelled = createMockResponse();
    await getRoute('POST', '/api/git/network-operations/:id/cancel')({ params: { id: 'git_one' }, body: {} }, cancelled);
    expect(cancelled.body).toMatchObject({ state: 'cancelled', error: { code: 'CANCELLED' } });
    expect(networkOperations.execute).toHaveBeenCalledWith('git_one');
    expect(networkOperations.cancel).toHaveBeenCalledWith('git_one');
  });


  it('rejects malformed IDs and non-empty execute bodies before service access', async () => {
    const networkOperations = { execute: vi.fn(), cancel: vi.fn() };
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, { networkOperations });

    const invalidId = createMockResponse();
    await getRoute('POST', '/api/git/network-operations/:id/execute')({ params: { id: '../secret' }, body: {} }, invalidId);
    expect(invalidId.statusCode).toBe(400);

    const invalidBody = createMockResponse();
    await getRoute('POST', '/api/git/network-operations/:id/cancel')({ params: { id: 'git_one' }, body: { retry: true } }, invalidBody);
    expect(invalidBody.statusCode).toBe(400);
    expect(networkOperations.execute).not.toHaveBeenCalled();
    expect(networkOperations.cancel).not.toHaveBeenCalled();
  });

  it('maps missing operations without exposing private error text', async () => {
    const error = Object.assign(new Error('missing https://user:secret@example.com/private.git'), {
      code: 'GIT_NETWORK_OPERATION_NOT_FOUND',
    });
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, { networkOperations: { get: () => { throw error; } } });
    const response = createMockResponse();
    await getRoute('GET', '/api/git/network-operations/:id')({ params: { id: 'git_missing' } }, response);
    expect(response.statusCode).toBe(404);
    expect(response.body.code).toBe('NOT_FOUND');
    expect(JSON.stringify(response.body)).not.toContain('secret');
  });

  it('awaits persistence-backed operation reads', async () => {
    const operation = { operationId: 'git_restart', state: 'outcome-unknown' };
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, { networkOperations: { get: vi.fn(async () => operation) } });
    const response = createMockResponse();

    await getRoute('GET', '/api/git/network-operations/:id')({ params: { id: 'git_restart' } }, response);

    expect(response.body).toEqual(operation);
  });

  it('preserves a planning timeout code', async () => {
    const error = Object.assign(new Error('Git network operation timed out'), { code: 'TIMEOUT', status: 408 });
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, { networkOperations: { plan: vi.fn(async () => { throw error; }) } });
    const response = createMockResponse();

    await getRoute('POST', '/api/git/network-operations')({ body: { operation: 'fetch' } }, response);

    expect(response.statusCode).toBe(408);
    expect(response.body).toEqual({ error: 'Git network operation timed out', code: 'TIMEOUT' });
  });

  it('says what was wrong with a refused request', async () => {
    const error = Object.assign(new Error('Pull destination is not the checked out branch'), { code: 'INVALID_GIT_NETWORK_OPERATION', status: 400 });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, { networkOperations: { plan: vi.fn(async () => { throw error; }) } });
    const response = createMockResponse();

    await getRoute('POST', '/api/git/network-operations')({ body: { operation: 'pull' } }, response);

    expect(response.statusCode).toBe(400);
    expect(response.body).toEqual({ error: 'Pull destination is not the checked out branch', code: 'INVALID_REQUEST' });
    logged.mockRestore();
  });

  it('names the fix for a remote URL with a name before @', async () => {
    const error = Object.assign(new Error('Git remote URL has a name before @'), { code: 'INVALID_GIT_REMOTE_USERINFO', status: 400 });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, { networkOperations: { plan: vi.fn(async () => { throw error; }) } });
    const response = createMockResponse();

    await getRoute('POST', '/api/git/network-operations')({ body: { operation: 'sync' } }, response);

    expect(response.statusCode).toBe(400);
    expect(response.body).toEqual({ error: 'Remove the name before @ from remote URL', code: 'REMOTE_URL_USERINFO' });
    logged.mockRestore();
  });

  it('does not expose native planning paths in responses or logs', async () => {
    const canary = '/private/pialo-store/git-network-operations.json';
    const error = Object.assign(new Error(`ENOENT: no such file or directory, open '${canary}'`), { code: 'ENOENT' });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app, {
      networkOperations: { plan: vi.fn(async () => { throw error; }) },
      errorRedactionSecrets: ['/private/pialo-store'],
    });
    const response = createMockResponse();
    await getRoute('POST', '/api/git/network-operations')({ body: { operation: 'fetch' } }, response);
    expect(response.body).toEqual({ error: 'Git network operation request failed', code: 'UNKNOWN' });
    expect(JSON.stringify(response.body)).not.toContain(canary);
    expect(JSON.stringify(logged.mock.calls)).not.toContain(canary);
    logged.mockRestore();
  });
});

describe('batched project reads', () => {
  beforeEach(() => {
    gitLibraries.isGitRepository.mockReset();
    gitLibraries.getStatus.mockReset();
    gitLibraries.getWorktrees.mockReset();
    gitLibraries.resolvePrimaryWorktreeRoot.mockReset();
    gitLibraries.observeWorktreeTopology.mockReset();
  });

  it('answers repository, status, and root for many directories when asked for them', async () => {
    gitLibraries.isGitRepository.mockImplementation(async (directory) => directory !== '/plain');
    gitLibraries.getStatus.mockImplementation(async (directory) => ({
      isGitRepository: true, branch: `b-${directory}`, files: [], ahead: 0, behind: 0,
    }));
    gitLibraries.resolvePrimaryWorktreeRoot.mockImplementation(async (directory) => ({ root: `${directory}/root` }));
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/projects')({ body: { directories: ['/repo-a', '/plain', '/repo-b'], fields: ['status', 'root'] } }, response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ projects: [
      { directory: '/repo-a', isGitRepository: true, status: { isGitRepository: true, branch: 'b-/repo-a', files: [], ahead: 0, behind: 0 }, root: '/repo-a/root' },
      { directory: '/plain', isGitRepository: false, status: { isGitRepository: false, current: '', tracking: null, ahead: 0, behind: 0, files: [], isClean: true }, root: null },
      { directory: '/repo-b', isGitRepository: true, status: { isGitRepository: true, branch: 'b-/repo-b', files: [], ahead: 0, behind: 0 }, root: '/repo-b/root' },
    ] });
    expect(gitLibraries.getStatus).toHaveBeenCalledWith('/repo-a');
    expect(gitLibraries.getStatus).toHaveBeenCalledWith('/repo-b');
  });

  it('isolates a failing status to its own directory', async () => {
    gitLibraries.isGitRepository.mockResolvedValue(true);
    gitLibraries.getStatus.mockImplementation(async (directory) => {
      if (directory === '/broken') throw new Error('boom');
      return { isGitRepository: true, branch: 'ok', files: [], ahead: 0, behind: 0 };
    });
    gitLibraries.resolvePrimaryWorktreeRoot.mockResolvedValue({ root: null });
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/projects')({ body: { directories: ['/ok', '/broken'], fields: ['status', 'root'] } }, response);

    expect(response.body.projects[0]).toEqual({ directory: '/ok', isGitRepository: true, status: { isGitRepository: true, branch: 'ok', files: [], ahead: 0, behind: 0 }, root: null });
    expect(response.body.projects[1]).toEqual({ directory: '/broken', isGitRepository: true, status: null, root: null, errors: ['status'] });
  });

  it("reports Git's message for the one directory Git could not read, beside complete ones", async () => {
    const message = "fatal: detected dubious ownership in repository at '/shared'";
    gitLibraries.isGitRepository.mockImplementation(async (directory) => {
      if (directory === '/shared') throw Object.assign(new Error(message), { code: 'GIT_REPOSITORY_UNREADABLE' });
      return true;
    });
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/projects')({ body: { directories: ['/repo', '/shared'] } }, response);

    expect(response.body).toEqual({ projects: [
      { directory: '/repo', isGitRepository: true },
      { directory: '/shared', error: message, code: 'GIT_REPOSITORY_UNREADABLE' },
    ] });
    expect(gitLibraries.isGitRepository).toHaveBeenCalledWith('/shared', { failOnGitError: true });
  });

  it('reads no status or root for a caller that only asks whether directories are repositories', async () => {
    gitLibraries.isGitRepository.mockImplementation(async (directory) => directory !== '/plain');
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/projects')({ body: { directories: ['/repo', '/plain'] } }, response);

    expect(response.body).toEqual({ projects: [
      { directory: '/repo', isGitRepository: true },
      { directory: '/plain', isGitRepository: false },
    ] });
    expect(gitLibraries.getStatus).not.toHaveBeenCalled();
    expect(gitLibraries.resolvePrimaryWorktreeRoot).not.toHaveBeenCalled();
  });

  it('reads only the primary root when that is the one field asked for', async () => {
    gitLibraries.isGitRepository.mockResolvedValue(true);
    gitLibraries.resolvePrimaryWorktreeRoot.mockResolvedValue({ root: '/main' });
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/projects')({ body: { directories: ['/repo'], fields: ['root'] } }, response);

    expect(response.body).toEqual({ projects: [{ directory: '/repo', isGitRepository: true, root: '/main' }] });
    expect(gitLibraries.getStatus).not.toHaveBeenCalled();
  });

  it('rejects a missing or empty directories array', async () => {
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const handler = getRoute('POST', '/api/git/projects');
    const missing = createMockResponse();
    await handler({ body: {} }, missing);
    expect(missing.statusCode).toBe(400);
    const empty = createMockResponse();
    await handler({ body: { directories: [] } }, empty);
    expect(empty.statusCode).toBe(400);
  });

  it('lists worktrees for many directories on the worktree endpoint', async () => {
    gitLibraries.getWorktrees.mockImplementation(async (directory) => [{ path: `${directory}/w`, label: 'w' }]);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/project-worktrees')({ body: { directories: ['/repo-a', '/repo-b'] } }, response);

    expect(response.body).toEqual({ projects: [
      { directory: '/repo-a', worktrees: [{ path: '/repo-a/w', label: 'w' }] },
      { directory: '/repo-b', worktrees: [{ path: '/repo-b/w', label: 'w' }] },
    ] });
  });

  it('reports a worktree failure per directory without failing the others', async () => {
    gitLibraries.getWorktrees.mockImplementation(async (directory) => {
      if (directory === '/broken') throw new Error('boom');
      return [];
    });
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/project-worktrees')({ body: { directories: ['/ok', '/broken'] } }, response);

    expect(response.body.projects[0]).toEqual({ directory: '/ok', worktrees: [] });
    expect(response.body.projects[1]).toEqual({ directory: '/broken', worktrees: null, errors: ['worktrees'] });
  });

  it('observes worktree topology for a non-empty batched listing', async () => {
    gitLibraries.getWorktrees.mockImplementation(async (directory) => [{ path: `${directory}/w`, label: 'w' }]);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/project-worktrees')({ body: { directories: ['/repo-a'] } }, response);

    expect(gitLibraries.observeWorktreeTopology).toHaveBeenCalledWith('/repo-a');
    expect(gitLibraries.observeWorktreeTopology).toHaveBeenCalledTimes(1);
  });

  it('does not observe topology for an empty batched listing', async () => {
    gitLibraries.getWorktrees.mockResolvedValue([]);
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();

    await getRoute('POST', '/api/git/project-worktrees')({ body: { directories: ['/repo-a'] } }, response);

    expect(gitLibraries.observeWorktreeTopology).not.toHaveBeenCalled();
  });
});

describe('branch deletion errors', () => {
  it('reports an invalid branch name as a client error', async () => {
    gitLibraries.deleteBranch.mockRejectedValueOnce(Object.assign(new Error('Invalid branch name'), { statusCode: 400 }));
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await getRoute('DELETE', '/api/git/branches')({ query: { directory: '/repo' }, body: { branch: '-D' } }, response);
      expect(response.statusCode).toBe(400);
      expect(response.body).toEqual({ error: 'Invalid branch name' });
    } finally {
      log.mockRestore();
    }
  });

  it('keeps a branch-name check that could not run as a server error', async () => {
    gitLibraries.deleteBranch.mockRejectedValueOnce(new Error('Git did not answer'));
    const { app, getRoute } = createRouteRegistry();
    registerGitRoutes(app);
    const response = createMockResponse();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await getRoute('DELETE', '/api/git/branches')({ query: { directory: '/repo' }, body: { branch: 'feature' } }, response);
      expect(response.statusCode).toBe(500);
      expect(response.body).toEqual({ error: 'Git did not answer' });
    } finally {
      log.mockRestore();
    }
  });
});
