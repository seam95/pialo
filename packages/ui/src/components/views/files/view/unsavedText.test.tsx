import { createHash } from 'node:crypto';
import React, { act } from 'react';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

const dom = new Window({ url: 'http://localhost' });
const globals = {
  window: dom, document: dom.document, navigator: dom.navigator, location: dom.location, localStorage: dom.localStorage,
  sessionStorage: dom.sessionStorage, Element: dom.Element, HTMLElement: dom.HTMLElement, Node: dom.Node, Event: dom.Event,
  CustomEvent: dom.CustomEvent, requestAnimationFrame: (callback: (time: number) => void) => { queueMicrotask(() => callback(0)); return 0; },
  cancelAnimationFrame: () => {}, IS_REACT_ACT_ENVIRONMENT: true,
  fetch: () => new Promise<Response>(() => {}),
};
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries(globals)) {
  originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

const { createRoot } = await import('react-dom/client');
const { createWebAPIs } = await import('../../../../../../web/src/api/index');
const { useFilesViewTabsStore } = await import('@/stores/useFilesViewTabsStore');
const { useUIStore } = await import('@/stores/useUIStore');
const { closeFilesKeepingDrafts, readFileDraft, useFileDraftsStore } = await import('@/lib/fileDrafts');
const { useFileTabs } = await import('./useFileTabs');
const { useFileDocument } = await import('./useFileDocument');
const { useFileDraft, useFileSaving } = await import('./useFileSaving');
const { useFileCanvasState } = await import('./useFileCanvas');
const { useFileDiagram, useFileViewModes, useFilePreviewModes } = await import('./useFilePreviewModes');
const { useFileCloseState, useFileClosing } = await import('./useFileClosing');
const { useFileOpening } = await import('./useFileOpening');
const { useFileFreshness } = await import('./useFileFreshness');
const { renderFileContent } = await import('./renderFileContent');
const { notifyWatchedFileChanged } = await import('@/lib/watchedFiles');

const ROOT = '/repo';
const A = '/repo/notes/a.txt';
const B = '/repo/notes/b.txt';
const D = '/repo/notes/d.drawio';

const disk = new Map<string, string>();
const writes: Array<[string, string]> = [];
let failWrites = false;
let holdWrites = false;
const heldWrites: Array<() => void> = [];
const reads: string[] = [];
let holdStats = false;
const heldStats: Array<() => void> = [];
const stat = async (path: string) => {
  if (holdStats) await new Promise<void>((resolve) => heldStats.push(resolve));
  const content = disk.get(path) ?? '';
  return { path, isFile: true, size: content.length, mtimeMs: writes.length };
};
const web = createWebAPIs();
const hashOf = (text: string) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
const files: Omit<typeof web.files, 'statFile'> & { statFile?: typeof stat } = {
  ...web.files,
  statFile: undefined,
  readFile: async (path: string) => {
    reads.push(path);
    const content = disk.get(path) ?? '';
    return { path, content, sha256: hashOf(content) };
  },
  writeFile: async (path: string, content: string) => {
    if (failWrites) return { success: false, path };
    if (holdWrites) await new Promise<void>((resolve) => heldWrites.push(resolve));
    writes.push([path, content]);
    disk.set(path, content);
    return { success: true, path, sha256: hashOf(content) };
  },
};

type Editor = {
  draft: ReturnType<typeof useFileDraft>;
  document: ReturnType<typeof useFileDocument>;
  closing: ReturnType<typeof useFileClosing>;
  saving: ReturnType<typeof useFileSaving>;
  previewModes: ReturnType<typeof useFilePreviewModes>;
};
let editor: Editor | null = null;

const noop = () => {};
const Harness = () => {
  const t = (key: string) => key;
  const fileScopeRef = React.useRef('scope');
  const scope = { root: ROOT, fileScopeRef, treeActive: false };
  const tabs = useFileTabs({ scope });
  const fileDocument = useFileDocument({ scope });
  const draft = useFileDraft();
  const diagram = useFileDiagram();
  const canvasState = useFileCanvasState();
  const viewModes = useFileViewModes();
  const closeState = useFileCloseState();
  const layout = { setShowMobilePageContent: noop };
  const fileSaving = useFileSaving({ canvasState, diagram, draft, fileDocument, scope, tabs, files, t });
  const fileOpening = useFileOpening({
    canvasState, closeState, diagram, draft,
    fileDirectory: { loadDirectory: async () => {}, loadedDirsRef: React.useRef(new Set<string>()) },
    fileDocument, fileSaving, layout, scope, search: { searchQuery: '', setSearchQuery: noop }, tabs, viewModes,
    isMobile: false, runtime: web.runtime, t, visible: true,
  });
  const closing = useFileClosing({
    canvasState, closeState, draft, fileDocument, fileOpening, fileSaving, layout, scope, tabs,
    isMobile: false, onCloseFile: undefined, visible: true,
  });
  useFileFreshness({ diagram, draft, fileDocument, fileSaving, scope, tabs, t, visible: true });
  const previewModes = useFilePreviewModes({
    diagram, draft, fileDocument,
    fileKinds: { canEdit: true, isDrawio: tabs.selectedFile?.path === D, isMarkdown: false },
    fileSaving, fullscreen: { isFullscreen: false }, markdownPreview: { focusMdPreviewContainer: noop },
    scope, tabs, viewModes, files, isMobile: false, t,
  });
  editor = { draft, document: fileDocument, closing, saving: fileSaving, previewModes };
  return null;
};

const current = (): Editor => {
  if (!editor) throw new Error('Editor not rendered');
  return editor;
};
const settle = async () => {
  for (let i = 0; i < 10; i += 1) {
    await act(async () => { await Promise.resolve(); });
  }
};
const show = async (path: string) => {
  await act(async () => {
    useFilesViewTabsStore.getState().addOpenPath(ROOT, path);
    useFilesViewTabsStore.getState().setSelectedPath(ROOT, path);
  });
  await settle();
};
const type = async (text: string) => {
  await act(async () => current().saving.editDraft(text));
};

let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  disk.clear();
  disk.set(A, 'alpha\n');
  disk.set(B, 'bravo\n');
  disk.set(D, '<mxfile>old</mxfile>\n');
  writes.length = 0;
  failWrites = false;
  holdWrites = false;
  heldWrites.length = 0;
  reads.length = 0;
  holdStats = false;
  heldStats.length = 0;
  files.statFile = undefined;
  editor = null;
  useFilesViewTabsStore.setState({ byRoot: {} });
  useFileDraftsStore.setState({ drafts: {}, pendingClose: null });
  useUIStore.setState({ autoSaveEnabled: false });
  useFilesViewTabsStore.getState().addOpenPath(ROOT, B);
  useFilesViewTabsStore.getState().addOpenPath(ROOT, A);
  useFilesViewTabsStore.getState().setSelectedPath(ROOT, A);
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Harness />));
  await settle();
});

afterEach(async () => {
  await act(async () => root.unmount());
});

test('typed text waits in its file when another file is shown, and comes back with it', async () => {
  expect(current().document.loadedFilePath).toBe(A);
  await type('alpha\nedited\n');

  await show(B);
  expect(current().document.loadedFilePath).toBe(B);
  expect(current().draft.draftContent).toBe('bravo\n');

  await show(A);
  expect(current().draft.draftContent).toBe('alpha\nedited\n');
  expect(current().saving.isDirty).toBe(true);
  expect(writes).toEqual([]);
  expect(disk.get(A)).toBe('alpha\n');
});

test('with Auto-save on, leaving a file writes its pending text at once', async () => {
  await act(async () => useUIStore.setState({ autoSaveEnabled: true }));
  await type('alpha\nedited\n');

  await show(B);

  expect(writes).toEqual([[A, 'alpha\nedited\n']]);
  expect(readFileDraft(A)).toBeNull();
});

test('closing a tab with unsaved text asks; Discard drops the text, Save writes it', async () => {
  await type('alpha\ndiscarded\n');
  await act(async () => closeFilesKeepingDrafts([A], () => useFilesViewTabsStore.getState().removeOpenPath(ROOT, A)));
  expect(current().closing.askedDraftClose?.paths).toEqual([A]);
  expect(useFilesViewTabsStore.getState().byRoot[ROOT]?.openPaths).toContain(A);

  await act(async () => current().closing.discardDraftsAndClose());
  await settle();
  expect(useFilesViewTabsStore.getState().byRoot[ROOT]?.openPaths).toEqual([B]);
  expect(readFileDraft(A)).toBeNull();
  expect(writes).toEqual([]);

  await show(A);
  await type('alpha\nsaved\n');
  await show(B);
  await act(async () => closeFilesKeepingDrafts([A], () => useFilesViewTabsStore.getState().removeOpenPath(ROOT, A)));
  expect(current().closing.askedDraftClose?.paths).toEqual([A]);
  await act(async () => { await current().closing.saveDraftsAndClose(); });
  await settle();
  expect(writes).toEqual([[A, 'alpha\nsaved\n']]);
  expect(useFilesViewTabsStore.getState().byRoot[ROOT]?.openPaths).toEqual([B]);
  expect(current().closing.askedDraftClose).toBeNull();
});

test('with Auto-save on, closing saves and closes without asking, and asks when the save fails', async () => {
  await act(async () => useUIStore.setState({ autoSaveEnabled: true }));
  await type('alpha\nedited\n');

  failWrites = true;
  await act(async () => closeFilesKeepingDrafts([A], () => useFilesViewTabsStore.getState().removeOpenPath(ROOT, A)));
  await settle();
  expect(current().closing.askedDraftClose?.paths).toEqual([A]);
  expect(readFileDraft(A)?.draft).toBe('alpha\nedited\n');

  failWrites = false;
  await act(async () => { await current().closing.saveDraftsAndClose(); });
  await settle();
  expect(writes).toEqual([[A, 'alpha\nedited\n']]);
  expect(useFilesViewTabsStore.getState().byRoot[ROOT]?.openPaths).toEqual([B]);

  await show(A);
  await type('alpha\nagain\n');
  await act(async () => closeFilesKeepingDrafts([A], () => useFilesViewTabsStore.getState().removeOpenPath(ROOT, A)));
  await settle();
  expect(current().closing.askedDraftClose).toBeNull();
  expect(writes.at(-1)).toEqual([A, 'alpha\nagain\n']);
  expect(useFilesViewTabsStore.getState().byRoot[ROOT]?.openPaths).toEqual([B]);
});

test('text typed while a save is still writing is neither overwritten by it nor closed away', async () => {
  await act(async () => useUIStore.setState({ autoSaveEnabled: true }));
  holdWrites = true;
  await type('alpha\nfirst\n');
  await act(async () => current().saving.saveNow());
  await settle();
  await type('alpha\nsecond\n');
  await act(async () => closeFilesKeepingDrafts([A], () => useFilesViewTabsStore.getState().removeOpenPath(ROOT, A)));
  await settle();
  await type('alpha\nthird\n');

  holdWrites = false;
  while (heldWrites.length > 0) {
    await act(async () => heldWrites.shift()?.());
    await settle();
  }

  expect(writes.map(([, content]) => content)).toEqual(['alpha\nfirst\n', 'alpha\nthird\n']);
  expect(disk.get(A)).toBe('alpha\nthird\n');
  expect(useFilesViewTabsStore.getState().byRoot[ROOT]?.openPaths).toEqual([B]);
});

test('text typed after the close-save started keeps the tab open and asks', async () => {
  holdWrites = true;
  await type('alpha\nsaved\n');
  await act(async () => closeFilesKeepingDrafts([A], () => useFilesViewTabsStore.getState().removeOpenPath(ROOT, A)));
  const pendingSave = current().closing.saveDraftsAndClose();
  await settle();
  await type('alpha\nnewer\n');
  holdWrites = false;
  await act(async () => heldWrites.shift()?.());
  await act(async () => { await pendingSave; });
  await settle();

  expect(disk.get(A)).toBe('alpha\nsaved\n');
  expect(readFileDraft(A)?.draft).toBe('alpha\nnewer\n');
  expect(useFilesViewTabsStore.getState().byRoot[ROOT]?.openPaths).toContain(A);
  expect(current().closing.askedDraftClose?.paths).toEqual([A]);
});

test('a saved diagram drops the older source text waiting for it, so Auto-save cannot write it back', async () => {
  await show(D);
  await type('<mxfile>source edit</mxfile>\n');
  expect(readFileDraft(D)?.draft).toBe('<mxfile>source edit</mxfile>\n');

  await act(async () => { await current().previewModes.saveDiagramXml(D, '<mxfile>diagram edit</mxfile>\n'); });
  await settle();

  expect(disk.get(D)).toBe('<mxfile>diagram edit</mxfile>\n');
  expect(readFileDraft(D)).toBeNull();
});

test('Discard in the canvas prompt also drops the text waiting for that file', async () => {
  await type('alpha\nfrom source mode\n');
  expect(readFileDraft(A)).not.toBeNull();

  await act(async () => current().closing.discardAndContinue());
  await settle();

  expect(readFileDraft(A)).toBeNull();
  await show(B);
  await show(A);
  expect(current().draft.draftContent).toBe('alpha\n');
});

test('a large file stays in the editor when the watcher reports its own save before the save finishes', async () => {
  const large = `${'x'.repeat(250_000)}\n`;
  disk.set(B, large);
  files.statFile = stat;
  await show(B);
  expect(current().document.loadedFilePath).toBe(B);
  const readsBefore = reads.length;

  await type(`${large}typed\n`);
  holdStats = true;
  let saving: Promise<boolean> = Promise.resolve(false);
  await act(async () => { saving = current().saving.saveDraft(); });
  await settle();
  await act(async () => notifyWatchedFileChanged(B));
  await settle();
  holdStats = false;
  while (heldStats.length > 0) {
    await act(async () => heldStats.pop()?.());
    await settle();
  }
  await act(async () => { await saving; });
  await settle();

  expect(disk.get(B)).toBe(`${large}typed\n`);
  expect(current().saving.isDirty).toBe(false);
  expect(current().document.loadedFilePath).toBe(B);
  expect(reads.length).toBe(readsBefore);
});

test('switching files while a save is in flight does not overwrite the new file state', async () => {
  await type('alpha\nsaved-mid-switch\n');
  holdWrites = true;
  let saving: Promise<boolean> = Promise.resolve(false);
  await act(async () => { saving = current().saving.saveDraft(); });
  await settle();

  await show(B);
  expect(current().document.loadedFilePath).toBe(B);
  expect(current().document.fileContent).toBe('bravo\n');

  holdWrites = false;
  while (heldWrites.length > 0) {
    await act(async () => heldWrites.shift()?.());
    await settle();
  }
  await act(async () => { await saving; });
  await settle();

  expect(disk.get(A)).toBe('alpha\nsaved-mid-switch\n');
  expect(readFileDraft(A)).toBeNull();
  expect(current().document.loadedFilePath).toBe(B);
  expect(current().document.fileContent).toBe('bravo\n');
  expect(current().draft.draftContent).toBe('bravo\n');
  expect(current().saving.isDirty).toBe(false);
});

test('switching files while a diagram save is in flight does not overwrite the new file state', async () => {
  await show(D);
  holdWrites = true;
  let saving: Promise<boolean> = Promise.resolve(false);
  await act(async () => { saving = current().previewModes.saveDiagramXml(D, '<mxfile>updated</mxfile>\n'); });
  await settle();

  await show(B);
  holdWrites = false;
  while (heldWrites.length > 0) {
    await act(async () => heldWrites.shift()?.());
    await settle();
  }
  await act(async () => { await saving; });
  await settle();

  expect(disk.get(D)).toBe('<mxfile>updated</mxfile>\n');
  expect(current().document.loadedFilePath).toBe(B);
  expect(current().document.fileContent).toBe('bravo\n');
  expect(current().draft.draftContent).toBe('bravo\n');
});

test('a stale stat poll from before a large-file save does not reload the editor after save finishes', async () => {
  const large = `${'x'.repeat(250_000)}\n`;
  disk.set(B, large);
  files.statFile = stat;
  await show(B);
  const readsBefore = reads.length;

  await type(`${large}edited\n`);
  let releaseStalePoll: (() => void) | undefined;
  const staleStat = { path: B, isFile: true, size: large.length, mtimeMs: 0 };
  files.statFile = async (path: string) => {
    if (!releaseStalePoll) {
      await new Promise<void>((resolve) => { releaseStalePoll = resolve; });
      return staleStat;
    }
    return stat(path);
  };
  await act(async () => notifyWatchedFileChanged(B));
  await settle();
  expect(releaseStalePoll).toBeDefined();

  await act(async () => { await current().saving.saveDraft(); });
  await settle();
  expect(current().saving.isDirty).toBe(false);

  await act(async () => releaseStalePoll?.());
  await settle();

  expect(current().document.loadedFilePath).toBe(B);
  expect(reads.length).toBe(readsBefore);
});

test('a tab without unsaved text closes without asking', async () => {
  let closed = false;
  closeFilesKeepingDrafts([A, B], () => { closed = true; });
  expect(closed).toBe(true);
  expect(useFileDraftsStore.getState().pendingClose).toBeNull();
});

test('shows loading instead of stale content while switching files, keeps in-place moves visible, and prefers errors', () => {
  const loadingNode = <div data-testid="loading" />;
  const errorNode = <div data-testid="error" />;
  const markdownNode = <div data-testid="md" />;
  let markdownCalls = 0;
  const render = (overrides: {
    selectedPath?: string;
    loadedFilePath?: string | null;
    fileError?: string | null;
    fileLoading?: boolean;
    pendingMoveTo?: string | null;
  }) => renderFileContent({
    artifacts: {
      artifactPreview: null,
      fileLoadingState: loadingNode,
      renderFileErrorState: () => errorNode,
    },
    diagram: { diagramEditorRef: { current: null }, drawioRemountNonce: 0 },
    draft: { draftContent: 'stale json' },
    fileAssets: { isPdfAssetAuthLoading: false },
    fileDocument: {
      editorDocumentPath: overrides.loadedFilePath ?? null,
      fileContent: 'stale json',
      fileError: overrides.fileError ?? null,
      fileLoading: overrides.fileLoading ?? false,
      loadedFilePath: overrides.loadedFilePath ?? null,
      pendingPathMoveRef: { current: overrides.pendingMoveTo ? { from: '/repo/old.md', to: overrides.pendingMoveTo } : null },
    },
    fileKinds: { canUseShikiFileView: false, isDrawio: false, isHtml: false, isJson: false, isMarkdown: true },
    filePreviewModes: { diagramEditorXml: '', getMdViewMode: () => 'preview', handleDiagramChange: () => {} },
    filePreviewRendering: {
      // SAFETY: Markdown preview returns before reading or passing the code virtualizer.
      mainViewVirtualizer: null as never,
      renderShikiFileView: () => <div />,
      restoreMainCodeScroll: () => {},
    },
    tabs: { selectedFile: { path: overrides.selectedPath ?? '/repo/README.md', name: 'README.md', extension: 'md', type: 'file' } },
    viewModes: { drawioViewMode: 'edit', htmlViewMode: 'edit', jsonViewMode: 'text', textViewMode: 'view' },
    htmlContent: () => null,
    markdownContent: () => {
      markdownCalls += 1;
      return markdownNode;
    },
    sourceEditor: () => null,
    // SAFETY: renderFileContent reads `t` only for the empty-selection state, which this test does not enter.
    t: ((key: string) => key) as never,
  });

  expect(render({ selectedPath: '/repo/README.md', loadedFilePath: '/repo/bundle.json', fileLoading: false })).toBe(loadingNode);
  expect(render({ selectedPath: '/repo/README.md', loadedFilePath: null, fileLoading: false })).toBe(loadingNode);
  expect(markdownCalls).toBe(0);

  expect(render({ selectedPath: '/repo/README.md', loadedFilePath: '/repo/old.md', pendingMoveTo: '/repo/README.md' })).toBe(markdownNode);
  expect(markdownCalls).toBe(1);

  expect(render({ selectedPath: '/repo/README.md', loadedFilePath: '/repo/bundle.json', fileError: 'ENOENT' })).toBe(errorNode);
});

test('local save, external freshness reload, and reopen keep loadedFileSha256 aligned with disk without pairing new hash to unsaved text', async () => {
  files.statFile = stat;
  await show(A);
  expect(current().document.loadedFileSha256).toBe(hashOf('alpha\n'));

  await type('alpha\nmanual-save\n');
  expect(current().document.loadedFileSha256).toBe(hashOf('alpha\n'));
  await act(async () => { await current().saving.saveDraft(); });
  await settle();
  expect(current().document.loadedFileSha256).toBe(hashOf('alpha\nmanual-save\n'));

  const externalContent = 'alpha\nexternal-update\n';
  disk.set(A, externalContent);
  writes.push([A, externalContent]);
  await act(async () => notifyWatchedFileChanged(A));
  await settle();
  expect(current().document.fileContent).toBe(externalContent);
  expect(current().document.loadedFileSha256).toBe(hashOf(externalContent));

  await type('alpha\nunsaved-local\n');
  const newerDiskContent = 'alpha\nnewer-external\n';
  disk.set(A, newerDiskContent);
  writes.push([A, newerDiskContent]);
  await act(async () => notifyWatchedFileChanged(A));
  await settle();
  expect(current().draft.draftContent).toBe('alpha\nunsaved-local\n');
  expect(current().document.loadedFileSha256).toBe(hashOf(externalContent));

  await show(B);
  expect(current().document.loadedFileSha256).toBe(hashOf('bravo\n'));
  await show(A);
  expect(current().draft.draftContent).toBe('alpha\nunsaved-local\n');
  expect(current().document.loadedFileSha256).toBe(hashOf(newerDiskContent));
});

process.on('exit', () => {
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});
