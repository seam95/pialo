import { beforeEach, expect, test } from 'bun:test';

import { useFilesViewTabsStore } from '@/stores/useFilesViewTabsStore';
import { useUIStore } from '@/stores/useUIStore';

import { beginFilePathMove } from './filePathMoves';
import { discardFileDraftsUnder, keepFileDraft, readFileDraft, useFileDraftsStore } from './fileDrafts';

const keep = (path: string, draft: string) => keepFileDraft(path, { draft, lineEnding: '\n' });

beforeEach(() => {
  useFileDraftsStore.setState({ drafts: {}, pendingClose: null });
  useFilesViewTabsStore.setState({ byRoot: {} });
  useUIStore.setState({ contextPanelByDirectory: {}, contextRailOrder: [], contextZoneSizes: {} });
});

test('a renamed or moved file takes its unsaved text to the new path', () => {
  keep('/repo/src/a.ts', 'a');
  keep('/repo/srcx/b.ts', 'b');

  beginFilePathMove('/repo/src').commit('/repo/lib/src');

  expect(readFileDraft('/repo/src/a.ts')).toBeNull();
  expect(readFileDraft('/repo/lib/src/a.ts')).toMatchObject({ path: '/repo/lib/src/a.ts', draft: 'a' });
  expect(readFileDraft('/repo/srcx/b.ts')?.draft).toBe('b');
});

test('deleting a file or folder drops the unsaved text inside it, and only there', () => {
  keep('/repo/src/a.ts', 'a');
  keep('/repo/src/deep/c.ts', 'c');
  keep('/repo/srcx/b.ts', 'b');

  discardFileDraftsUnder('/repo/src');

  expect(readFileDraft('/repo/src/a.ts')).toBeNull();
  expect(readFileDraft('/repo/src/deep/c.ts')).toBeNull();
  expect(readFileDraft('/repo/srcx/b.ts')?.draft).toBe('b');
});

test('a Windows path keeps one draft whatever the drive letter case', () => {
  keep('C:/repo/a.ts', 'a');
  expect(readFileDraft('c:/repo/a.ts')?.draft).toBe('a');
});

test('a preview holding unsaved text stays open as a regular tab when the next preview opens', () => {
  const store = useUIStore.getState();
  store.openContextFile('/repo', '/repo/a.ts', { preview: true });
  useFilesViewTabsStore.getState().addOpenPath('/repo', '/repo/a.ts');
  keep('/repo/a.ts', 'edited');

  store.openContextFile('/repo', '/repo/b.ts', { preview: true });

  const fileTabs = (useUIStore.getState().contextPanelByDirectory['/repo']?.tabs ?? [])
    .filter((tab) => tab.mode === 'file');
  expect(fileTabs.map((tab) => [tab.targetPath, Boolean(tab.preview)])).toEqual([
    ['/repo/a.ts', false],
    ['/repo/b.ts', true],
  ]);
  expect(useFilesViewTabsStore.getState().byRoot['/repo']?.openPaths).toContain('/repo/a.ts');
  expect(readFileDraft('/repo/a.ts')?.draft).toBe('edited');
});

test('closing a file tab drops its unsaved text, and only its own', () => {
  const store = useUIStore.getState();
  store.openContextFile('/repo', '/repo/a.ts');
  store.openContextFile('/repo', '/repo/b.ts');
  keep('/repo/a.ts', 'edited a');
  keep('/repo/b.ts', 'edited b');

  store.closeContextFile('/repo', '/repo/a.ts');

  expect(readFileDraft('/repo/a.ts')).toBeNull();
  expect(readFileDraft('/repo/b.ts')?.draft).toBe('edited b');
});
