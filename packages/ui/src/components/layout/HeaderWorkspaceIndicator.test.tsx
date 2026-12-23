import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import type { Session } from '@/lib/pi/model';

const browser = new Window({ url: 'http://localhost' });
const descriptors = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window: browser,
  document: browser.document,
  location: browser.location,
  Event: browser.Event,
  CustomEvent: browser.CustomEvent,
  MouseEvent: browser.MouseEvent,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  Node: browser.Node,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

const originalFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes('/api/fs/git-dirs')) {
      return Promise.resolve(new Response('{"repositories":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    if (url.includes('/api/fs/home')) {
      return Promise.resolve(new Response('{"home":"/Users/dev"}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
  },
  originalFetch,
);

const { createRoot } = await import('react-dom/client');
const { RuntimeAPIContext } = await import('@/contexts/runtimeAPIContext');
const { createWebAPIs } = await import('../../../../web/src/api/index');
const { I18nProvider } = await import('@/lib/i18n');
const { TooltipProvider } = await import('@/components/ui/tooltip');
const { useDirectoryStore } = await import('@/stores/useDirectoryStore');
const { useGitStore } = await import('@/stores/useGitStore');
const { useGlobalSessionsStore } = await import('@/stores/useGlobalSessionsStore');
const { useProjectsStore } = await import('@/stores/useProjectsStore');
const { normalizeContextPanelDirectoryKey, useUIStore } = await import('@/stores/useUIStore');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { ChildStoreManager } = await import('@/sync/child-store');
const { SessionMessageLoader } = await import('@/sync/session-message-loader');
const { SyncRuntimeContext } = await import('@/sync/sync-runtime-context');
const { HeaderWorkspaceIndicator } = await import('./HeaderWorkspaceIndicator');

const WORKTREE_PREFIX = '/Users/dev/.pialo/worktrees/';

const baseAPIs = createWebAPIs();
const runtimeAPIs = {
  ...baseAPIs,
  git: {
    ...baseAPIs.git,
    checkIsGitRepository: async (directory: string) => (
      directory === '/Users/dev/repo'
      || directory.startsWith(WORKTREE_PREFIX)
      || directory.startsWith('/Users/dev/checkouts/')
    ),
    isLinkedWorktree: async (directory: string) => (
      directory.startsWith(WORKTREE_PREFIX) || directory.startsWith('/Users/dev/checkouts/')
    ),
    getGitStatus: async (directory: string) => ({
      isGitRepo: true,
      current: directory.startsWith(WORKTREE_PREFIX) ? 'feat/header' : 'main',
      tracking: null,
      ahead: 0,
      behind: 0,
      files: [],
      isClean: true,
    }),
  },
};

const initialDirectory = useDirectoryStore.getState();
const initialGit = useGitStore.getState();
const initialSessions = useGlobalSessionsStore.getState();
const initialProjects = useProjectsStore.getState();
const initialUI = useUIStore.getState();
const initialSessionUI = useSessionUIStore.getState();

const makeSession = (id: string, directory: string): Session => ({
  id,
  title: id,
  directory,
  projectID: 'proj:repo',
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
});

const gitDirectoryState = (isGitRepo: boolean, branch: string | null) => ({
  isGitRepo,
  repoUnreadable: null,
  status: isGitRepo && branch
    ? { current: branch, tracking: null, ahead: 0, behind: 0, files: [], isClean: true }
    : null,
  branches: null,
  log: null,
  identity: null,
  diffCache: new Map(),
  indexRevision: 0,
  lastRepoCheckAt: Date.now(),
  lastStatusFetch: Date.now(),
  lastStatusChange: Date.now(),
  lastLogFetch: 0,
  lastBranchesFetch: 0,
  lastIdentityFetch: 0,
  logMaxCount: 50,
  askedRemoteOnlyBranches: [],
  isLoadingStatus: false,
  isLoadingLog: false,
  isLoadingBranches: false,
  isLoadingIdentity: false,
  error: null,
});

const createSyncRuntime = (directory: string) => {
  const childStores = new ChildStoreManager();
  const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
  const messageLoader = new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' });
  return {
    childStores,
    messageLoader,
    sdk,
    runtimeKey: 'test',
    currentDirectory: { get: () => directory, subscribe: () => () => undefined },
  };
};

let root: Root;

beforeEach(() => {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);

  useDirectoryStore.setState({ homeDirectory: '/Users/dev' });
  useProjectsStore.setState({
    projects: [{ id: 'proj:repo', path: '/Users/dev/repo', label: 'repo' }],
    activeProjectId: 'proj:repo',
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  useDirectoryStore.setState(initialDirectory);
  useGitStore.setState(initialGit);
  useGlobalSessionsStore.setState(initialSessions);
  useProjectsStore.setState(initialProjects);
  useUIStore.setState(initialUI);
  useSessionUIStore.setState(initialSessionUI);
  document.body.replaceChildren();
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  for (const [key, descriptor] of descriptors.entries()) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    }
  }
});

const renderIndicator = async (directory: string, session?: Session) => {
  const runtime = createSyncRuntime(directory);
  if (session) {
    runtime.childStores.ensureChild(directory, { bootstrap: false }).setState({ session: [session] });
  }
  await act(async () => {
    root.render(
      <RuntimeAPIContext.Provider value={runtimeAPIs}>
        <SyncRuntimeContext.Provider value={runtime}>
          <I18nProvider>
            <TooltipProvider>
              <HeaderWorkspaceIndicator />
            </TooltipProvider>
          </I18nProvider>
        </SyncRuntimeContext.Provider>
      </RuntimeAPIContext.Provider>,
    );
  });
  // isLinkedWorktree and the status probe settle in their own promises.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

test('renders main checkout label with branch and opens Files context surface on click', async () => {
  const mainDir = '/Users/dev/repo';
  useGitStore.setState({ directories: new Map([[mainDir, gitDirectoryState(true, 'main')]]) });
  useGlobalSessionsStore.getState().upsertSession(makeSession('s-main', mainDir));
  useSessionUIStore.setState({
    currentSessionId: 's-main',
    currentSessionDirectory: mainDir,
    availableWorktreesByProject: new Map(),
  });

  await renderIndicator(mainDir);

  const button = document.querySelector('button');
  expect(button).not.toBeNull();
  expect(button?.textContent).toContain('Main');
  expect(button?.textContent).toContain('main');
  expect(button?.getAttribute('aria-label')).toContain('Project main directory, branch main');
  expect(button?.getAttribute('aria-label')).toContain('Click to open Files');

  await act(async () => {
    button?.click();
  });

  const directoryKey = normalizeContextPanelDirectoryKey(mainDir);
  expect(useUIStore.getState().contextPanelByDirectory[directoryKey]?.tabs.some((tab) => tab.mode === 'file')).toBe(true);
});

test('renders worktree label with branch for sessions inside a worktree', async () => {
  const wtDir = `${WORKTREE_PREFIX}repo/feat-header`;
  useGitStore.setState({ directories: new Map([[wtDir, gitDirectoryState(true, 'feat/header')]]) });
  useGlobalSessionsStore.getState().upsertSession(makeSession('s-wt', wtDir));
  useSessionUIStore.setState({
    currentSessionId: 's-wt',
    currentSessionDirectory: wtDir,
    availableWorktreesByProject: new Map([
      ['/Users/dev/repo', [{ path: wtDir, projectDirectory: '/Users/dev/repo', branch: 'feat/header', label: 'feat-header' }]],
    ]),
  });

  await renderIndicator(wtDir);

  const button = document.querySelector('button');
  expect(button?.textContent).toContain('Worktree');
  expect(button?.textContent).toContain('feat/header');
  expect(button?.getAttribute('aria-label')).toContain('Git worktree, branch feat/header');
});

test('renders nothing for chat sessions', async () => {
  const chatDir = '/Users/dev/.pialo/chats/chat-1';
  useGlobalSessionsStore.getState().upsertSession(makeSession('s-chat', chatDir));
  useSessionUIStore.setState({ currentSessionId: 's-chat', currentSessionDirectory: chatDir });

  await renderIndicator(chatDir);

  expect(document.querySelector('button')).toBeNull();
});

test('uses the session directory for the context surface key and aria-pressed in worktree subdirs', async () => {
  const wtRoot = `${WORKTREE_PREFIX}repo/feat-header`;
  const wtSubdir = `${wtRoot}/packages/ui`;
  useGitStore.setState({ directories: new Map([[wtSubdir, gitDirectoryState(true, 'feat/header')]]) });
  const session = makeSession('s-wt-sub', wtSubdir);
  useGlobalSessionsStore.getState().upsertSession(session);
  useSessionUIStore.setState({
    currentSessionId: 's-wt-sub',
    currentSessionDirectory: wtSubdir,
    worktreeMetadata: new Map([['s-wt-sub', { path: wtRoot, projectDirectory: '/Users/dev/repo', branch: 'feat/header', label: 'feat-header' }]]),
    availableWorktreesByProject: new Map([
      ['/Users/dev/repo', [{ path: wtRoot, projectDirectory: '/Users/dev/repo', branch: 'feat/header', label: 'feat-header' }]],
    ]),
  });

  await renderIndicator(wtSubdir, session);

  const button = document.querySelector('button');
  expect(button?.textContent).toContain('Worktree');
  expect(button?.getAttribute('aria-pressed')).toBe('false');

  await act(async () => {
    button?.click();
  });

  const subdirKey = normalizeContextPanelDirectoryKey(wtSubdir);
  const rootKey = normalizeContextPanelDirectoryKey(wtRoot);
  expect(useUIStore.getState().contextPanelByDirectory[subdirKey]?.tabs.some((tab) => tab.mode === 'file')).toBe(true);
  expect(useUIStore.getState().contextPanelByDirectory[rootKey]).toBeUndefined();
  expect(document.querySelector('button')?.getAttribute('aria-pressed')).toBe('true');
});

test('stays hidden when the session directory is not a repository', async () => {
  const rootDir = '/Users/dev/workspace';
  const nestedDir = '/Users/dev/workspace/apps/api';
  useProjectsStore.setState({
    projects: [{ id: 'proj:workspace', path: rootDir, label: 'workspace' }],
    activeProjectId: 'proj:workspace',
  });
  useGitStore.setState({
    directories: new Map([
      [rootDir, gitDirectoryState(false, null)],
      [nestedDir, gitDirectoryState(true, 'api-main')],
    ]),
    nestedReposByRoot: new Map([[rootDir, [nestedDir]]]),
  });
  useGlobalSessionsStore.getState().upsertSession(makeSession('s-nested', rootDir));
  useSessionUIStore.setState({
    currentSessionId: 's-nested',
    currentSessionDirectory: rootDir,
    availableWorktreesByProject: new Map(),
  });

  await renderIndicator(rootDir);

  expect(document.querySelector('button')).toBeNull();
});

test('shows the branch of the session checkout, never the repository the Git tab picked', async () => {
  const wtDir = `${WORKTREE_PREFIX}repo/feat-header`;
  const nestedDir = `${wtDir}/apps/web`;
  useGitStore.setState({
    directories: new Map([
      [wtDir, gitDirectoryState(true, 'feat/header')],
      [nestedDir, gitDirectoryState(true, 'nested-main')],
    ]),
    nestedRepoSelection: new Map([[wtDir, nestedDir]]),
  });
  useGlobalSessionsStore.getState().upsertSession(makeSession('s-wt-nested', wtDir));
  useSessionUIStore.setState({
    currentSessionId: 's-wt-nested',
    currentSessionDirectory: wtDir,
    availableWorktreesByProject: new Map([
      ['/Users/dev/repo', [{ path: wtDir, projectDirectory: '/Users/dev/repo', branch: 'feat/header', label: 'feat-header' }]],
    ]),
  });

  await renderIndicator(wtDir);

  const button = document.querySelector('button');
  expect(button?.textContent).toContain('feat/header');
  expect(button?.textContent).not.toContain('nested-main');
});

test('a worktree registered as its own project still reads as a worktree', async () => {
  const checkoutDir = '/Users/dev/checkouts/pialo-feature';
  useProjectsStore.setState({
    projects: [
      { id: 'proj:repo', path: '/Users/dev/repo', label: 'repo' },
      { id: 'proj:checkout', path: checkoutDir, label: 'pialo-feature' },
    ],
    activeProjectId: 'proj:checkout',
  });
  useGitStore.setState({ directories: new Map([[checkoutDir, gitDirectoryState(true, 'feat/feature')]]) });
  useGlobalSessionsStore.getState().upsertSession(makeSession('s-checkout', checkoutDir));
  useSessionUIStore.setState({
    currentSessionId: 's-checkout',
    currentSessionDirectory: checkoutDir,
    availableWorktreesByProject: new Map(),
  });

  await renderIndicator(checkoutDir);

  const button = document.querySelector('button');
  expect(button?.textContent).toContain('Worktree');
  expect(button?.getAttribute('aria-label')).toContain('branch feat/feature');
});

test('warns instead of showing a cached branch when the worktree folder is gone', async () => {
  const wtDir = `${WORKTREE_PREFIX}repo/gone`;
  useGitStore.setState({ directories: new Map([[wtDir, gitDirectoryState(true, 'feat/gone')]]) });
  useGlobalSessionsStore.getState().upsertSession(makeSession('s-gone', wtDir));
  useSessionUIStore.setState({
    currentSessionId: 's-gone',
    currentSessionDirectory: wtDir,
    availableWorktreesByProject: new Map([
      ['/Users/dev/repo', [{
        path: wtDir,
        projectDirectory: '/Users/dev/repo',
        branch: 'feat/gone',
        label: 'gone',
        worktreeStatus: 'missing',
      }]],
    ]),
  });

  await renderIndicator(wtDir);

  const button = document.querySelector('button');
  expect(button?.textContent).toBe('Worktree folder is missing');
  expect(button?.getAttribute('aria-label')).toBe('Worktree folder is missing');
});
