import React, { act } from 'react';
import { expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { IntegrateCleanupRequest, IntegrateInProgress } from '@/lib/git/integrateWorktreeCommits';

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

type PlanFixture = { repoRoot: string; sourceBranch: string; targetBranch: string; commits: string[] };

let lastContinueCleanup: IntegrateCleanupRequest | null = null;
let persistedConflictState: IntegrateInProgress = conflictState;

mock.module('@/lib/git/integrateWorktreeCommits', () => ({
  abortIntegrate: async () => undefined,
  computeIntegratePlan: async ({ repoRoot, sourceBranch, targetBranch }: {
    repoRoot: string;
    sourceBranch: string;
    targetBranch: string;
  }): Promise<PlanFixture> => ({ repoRoot, sourceBranch, targetBranch, commits: ['fedcba9876'] }),
  continueIntegrate: async (_state: { tempWorktreePath?: string }, cleanup?: IntegrateCleanupRequest) => {
    lastContinueCleanup = cleanup ?? null;
    return { kind: 'success' as const, moved: 1 };
  },
  getIntegrateConflictDetails: async () => conflictDetails,
  integrateWorktreeCommits: async () => ({ kind: 'success' as const, moved: 1 }),
  isCherryPickInProgress: async () => true,
  listIntegrateStates: async (repoRoot: string) => ({
    states: repoRoot === '/repo-a'
      ? [{ status: 'conflict' as const, state: persistedConflictState, details: conflictDetails }]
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

interface DomFixture {
  dom: Window;
  container: HTMLDivElement;
  restore: () => void;
}

const setupDom = (): DomFixture => {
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
  const container = document.createElement('div');
  document.body.append(container);
  return {
    dom,
    container,
    restore: () => {
      for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
};

const renderSection = async (
  fixture: DomFixture,
  root: ReturnType<typeof import('react-dom/client')['createRoot']>,
  props: {
    repoRoot: string;
    sourceBranch: string;
    worktreePath?: string;
    onRefresh?: () => void;
    onCleanupComplete?: () => void;
  },
) => {
  const { I18nProvider } = await import('@/lib/i18n');
  const { IntegrateCommitsSection } = await import('./IntegrateCommitsSection');
  const worktreePath = props.worktreePath ?? props.repoRoot;
  await act(async () => {
    root.render(
      <I18nProvider>
        <IntegrateCommitsSection
          repoRoot={props.repoRoot}
          sourceBranch={props.sourceBranch}
          worktreeMetadata={{
            path: worktreePath,
            projectDirectory: props.repoRoot,
            branch: props.sourceBranch,
            label: props.sourceBranch,
          }}
          localBranches={['main', 'feat-a', 'feat-b']}
          defaultTargetBranch="main"
          refreshKey={1}
          {...(props.onRefresh === undefined ? {} : { onRefresh: props.onRefresh })}
          {...(props.onCleanupComplete === undefined ? {} : { onCleanupComplete: props.onCleanupComplete })}
        />
      </I18nProvider>,
    );
  });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await act(async () => {
      for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
    });
    const buttons = [...fixture.container.querySelectorAll('button')]
      .map((entry) => entry.textContent?.trim() ?? '');
    if (buttons.some((text) => text !== '' && text !== 'Targetmain')) return;
  }
};

const clickButton = async (container: HTMLElement, label: string) => {
  const button = [...container.querySelectorAll('button')]
    .find((candidate) => candidate.textContent?.trim() === label);
  if (!button) throw new Error(`missing button ${label}`);
  await act(async () => {
    button.click();
    await Promise.resolve();
    await Promise.resolve();
  });
};

test('scopes integrate conflict state to the matching repoRoot and sourceBranch', async () => {
  const fixture = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(fixture.container);

  try {
    await renderSection(fixture, root, { repoRoot: '/repo-a', sourceBranch: 'feat-a' });
    expect(fixture.container.textContent).toContain('conflict.txt');

    // Switching to another source branch in the same repo clears the stale conflict panel.
    await renderSection(fixture, root, { repoRoot: '/repo-a', sourceBranch: 'feat-b' });
    expect(fixture.container.textContent).not.toContain('conflict.txt');

    // Switching back restores feat-a conflict and switching repoRoot clears it again.
    await renderSection(fixture, root, { repoRoot: '/repo-a', sourceBranch: 'feat-a' });
    expect(fixture.container.textContent).toContain('conflict.txt');

    await renderSection(fixture, root, { repoRoot: '/repo-b', sourceBranch: 'feat-a' });
    expect(fixture.container.textContent).not.toContain('conflict.txt');
  } finally {
    await act(async () => root.unmount());
    await fixture.dom.happyDOM.abort();
    fixture.restore();
  }
}, 30_000);

test('restores an unchecked cleanup choice from the conflict marker and keeps it on continue', async () => {
  const fixture = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(fixture.container);
  persistedConflictState = { ...conflictState, cleanupSourceWorktree: false };
  lastContinueCleanup = null;

  try {
    await renderSection(fixture, root, { repoRoot: '/repo-a', sourceBranch: 'feat-a' });
    expect(fixture.container.textContent).toContain('conflict.txt');
    const checkbox = fixture.container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(checkbox?.checked).toBe(false);

    await clickButton(fixture.container, 'Continue');
    expect(lastContinueCleanup).toEqual({
      cleanupSourceWorktree: false,
      sourceWorktreePath: '/repo-a',
    });
  } finally {
    persistedConflictState = conflictState;
    await act(async () => root.unmount());
    await fixture.dom.happyDOM.abort();
    fixture.restore();
  }
}, 30_000);
