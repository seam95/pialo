import React, { act } from 'react';
import { expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';

const conflictState = {
  repoRoot: '/repo-a',
  tempWorktreePath: '/tmp/integrate-a',
  sourceBranch: 'feat-a',
  targetBranch: 'main',
  cleanTargetWorktrees: [],
  remainingCommits: ['1234567890'],
  currentCommit: '1234567890',
  targetBaseSha: 'abcdef1234',
};

const conflictDetails = {
  statusPorcelain: 'UU conflict.txt',
  unmergedFiles: ['conflict.txt'],
  diff: '',
  currentPatchMeta: '',
  currentPatch: '',
};

mock.module('@/lib/git/integrateWorktreeCommits', () => ({
  abortIntegrate: async () => undefined,
  computeIntegratePlan: async ({ repoRoot, sourceBranch, targetBranch }: {
    repoRoot: string;
    sourceBranch: string;
    targetBranch: string;
  }) => ({
    repoRoot,
    sourceBranch,
    targetBranch,
    commits: ['fedcba9876'],
  }),
  continueIntegrate: async () => ({ kind: 'success', moved: 1 }),
  getIntegrateConflictDetails: async () => conflictDetails,
  integrateWorktreeCommits: async () => ({ kind: 'success', moved: 1 }),
  isCherryPickInProgress: async () => true,
  listIntegrateStates: async (repoRoot: string) => ({
    states: repoRoot === '/repo-a'
      ? [{ status: 'conflict' as const, state: conflictState, details: conflictDetails }]
      : [],
  }),
}));

mock.module('@/lib/gitApi', () => ({
  getGitCommitSummaries: async () => [{ sha: 'fedcba9876', short: 'fedcba9', subject: 'Commit' }],
}));

mock.module('@/sync/session-ui-store', () => {
  const selector = <T,>(fn: (s: {
    currentSessionId: string;
    setWorktreeMetadata: () => void;
    openNewSessionDraft: () => void;
  }) => T) => fn({
    currentSessionId: 'ses-1',
    setWorktreeMetadata: () => undefined,
    openNewSessionDraft: () => undefined,
  });
  selector.getState = () => ({
    setWorktreeMetadata: () => undefined,
  });
  return { useSessionUIStore: selector };
});

test('scopes integrate conflict state to the matching repoRoot and sourceBranch', async () => {
  const dom = new Window({ url: 'http://localhost' });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const globals = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    localStorage: dom.localStorage,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
    Node: dom.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(globals)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }

  const { createRoot } = await import('react-dom/client');
  const { I18nProvider } = await import('@/lib/i18n');
  const { IntegrateCommitsSection } = await import('./IntegrateCommitsSection');

  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  const renderSection = async (repoRoot: string, sourceBranch: string) => {
    await act(async () => {
      root.render(
        <I18nProvider>
          <IntegrateCommitsSection
            repoRoot={repoRoot}
            sourceBranch={sourceBranch}
            worktreeMetadata={{ path: repoRoot, projectDirectory: repoRoot, branch: sourceBranch, label: sourceBranch }}
            localBranches={['main', 'feat-a', 'feat-b']}
            defaultTargetBranch="main"
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  try {
    await renderSection('/repo-a', 'feat-a');
    expect(container.textContent).toContain('conflict.txt');

    // Switching to another source branch in the same repo clears the stale conflict panel.
    await renderSection('/repo-a', 'feat-b');
    expect(container.textContent).not.toContain('conflict.txt');

    // Switching back restores feat-a conflict and switching repoRoot clears it again.
    await renderSection('/repo-a', 'feat-a');
    expect(container.textContent).toContain('conflict.txt');

    await renderSection('/repo-b', 'feat-a');
    expect(container.textContent).not.toContain('conflict.txt');
  } finally {
    await act(async () => root.unmount());
    await dom.happyDOM.abort();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}, 30_000);
