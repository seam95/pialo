import React, { act, useRef } from 'react';
import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { GitAPI } from '@/lib/api/types';
import type { HunkMutationEvent } from './MultiFileDiffEntry';

test('review actions undo staged hunk on z, cycle hunk focus on j/k, and ignore keys inside inputs', async () => {
  const dom = new Window({ url: 'http://localhost' });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    localStorage: dom.localStorage,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement,
    Node: dom.Node,
    Event: dom.Event,
    KeyboardEvent: dom.KeyboardEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const { createRoot } = await import('react-dom/client');
  const { I18nProvider, useI18n } = await import('@/lib/i18n');
  const { useDiffReviewActions } = await import('./useDiffReviewActions');

  const unstageCalls: Array<{ directory: string; filePath: string; patch: string }> = [];
  const selectedFiles: string[] = [];
  let triggerMutated: ((event: HunkMutationEvent) => void) | null = null;
  let refreshCount = 0;

  const git: Pick<GitAPI, 'stageGitHunk' | 'unstageGitHunk'> = {
    unstageGitHunk: async (directory: string, filePath: string, patch: string) => {
      unstageCalls.push({ directory, filePath, patch });
    },
    stageGitHunk: async () => undefined,
  };

  const Harness = () => {
    const { t } = useI18n();
    const rootRef = useRef<HTMLDivElement | null>(null);
    const { handleHunkMutated } = useDiffReviewActions({
      diffRootRef: rootRef,
      activeDiffScope: 'working',
      lastTurnDiffs: [],
      git,
      refreshStatus: async () => { refreshCount += 1; },
      setWorkingTreeRevision: () => undefined,
      setFileDiffRefreshNonce: () => undefined,
      workspaceModeActive: true,
      isGitRepo: true,
      isTreeMode: false,
      selectedWorkspaceEntry: null,
      handleSelectWorkspaceChange: () => undefined,
      changedFiles: [
        { path: 'a.ts', index: ' ', working_dir: 'M', insertions: 1, deletions: 0, isNew: false },
        { path: 'b.ts', index: ' ', working_dir: 'M', insertions: 2, deletions: 1, isNew: false },
      ],
      treeSelectedFile: null,
      displayFile: 'a.ts',
      handleSelectFileAndScroll: (path) => selectedFiles.push(path),
      t,
    });
    triggerMutated = handleHunkMutated;
    return (
      <div ref={rootRef} data-root="">
        <input type="text" data-field="" />
        <div data-hunk-actions="0"><button type="button" data-btn="0">Stage 1</button></div>
        <div data-hunk-actions="1"><button type="button" data-btn="1">Stage 2</button></div>
      </div>
    );
  };

  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(<I18nProvider><Harness /></I18nProvider>);
    });
    const host = container.querySelector<HTMLElement>('[data-root]');
    const input = container.querySelector<HTMLInputElement>('[data-field]');
    const btn0 = container.querySelector<HTMLButtonElement>('[data-btn="0"]');
    const btn1 = container.querySelector<HTMLButtonElement>('[data-btn="1"]');
    if (!host || !input || !btn0 || !btn1 || !triggerMutated) throw new Error('Missing harness elements');

    await act(async () => {
      host.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(btn0);

    await act(async () => {
      host.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(btn1);

    await act(async () => {
      host.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true, cancelable: true }));
    });
    expect(selectedFiles).toEqual(['b.ts']);

    act(() => {
      triggerMutated?.({
        directory: '/repo',
        filePath: 'a.ts',
        hunkIndex: 0,
        action: 'stage',
        hunkPatch: '@@ -1 +1 @@\n-a\n+b\n',
      });
    });

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true, cancelable: true }));
    });
    expect(unstageCalls).toHaveLength(0);

    await act(async () => {
      host.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true, cancelable: true }));
    });
    expect(unstageCalls).toEqual([{ directory: '/repo', filePath: 'a.ts', patch: '@@ -1 +1 @@\n-a\n+b\n' }]);
    expect(refreshCount).toBe(1);
  } finally {
    await act(async () => root.unmount());
    await dom.happyDOM.abort();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}, 30_000);
