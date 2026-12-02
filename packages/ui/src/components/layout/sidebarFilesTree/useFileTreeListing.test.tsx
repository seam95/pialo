import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { getParentPath, getRelativePath, isPathUnderRoot, normalizePath } from './treePaths';

describe('file tree listing paths at a filesystem root', () => {
  test('accepts descendants of / and C:/ as expanded directories', () => {
    expect(isPathUnderRoot('/', '/etc')).toBe(true);
    expect(isPathUnderRoot('/', '/etc/nginx')).toBe(true);
    expect(isPathUnderRoot('/', '/')).toBe(false);
    expect(isPathUnderRoot('/repo', '/repo/src')).toBe(true);
    expect(isPathUnderRoot('/repo', '/repository')).toBe(false);
    expect(isPathUnderRoot('C:/', 'C:/Users')).toBe(true);
    expect(isPathUnderRoot('C:/Users', 'C:/Users/me')).toBe(true);
    expect(isPathUnderRoot('C:/Users', 'D:/Users')).toBe(false);
  });

  test('walks parents up to the root without losing the separator', () => {
    expect(getParentPath('/etc/nginx')).toBe('/etc');
    expect(getParentPath('/etc')).toBe('/');
    expect(getParentPath('/')).toBe('/');
    expect(getParentPath('C:/Users/me')).toBe('C:/Users');
  });

  test('keeps a relative label for descendants and the full path outside', () => {
    expect(getRelativePath('/', '/etc/hosts')).toBe('etc/hosts');
    expect(getRelativePath('/repo', '/repo/src/a.ts')).toBe('src/a.ts');
    expect(getRelativePath('/repo', '/other/a.ts')).toBe('/other/a.ts');
    expect(normalizePath('/')).toBe('/');
  });
});

describe('useFileTreeListing visibility and change batching', () => {
  let dom: Window;
  let root: Root;
  let descriptors: Map<string, PropertyDescriptor | undefined>;
  let listedDirs: string[];
  let changeListener: ((batch: { directories?: string[] }) => void) | null;
  let useFileTreeListing: typeof import('./useFileTreeListing').useFileTreeListing;
  let useFilesViewTabsStore: typeof import('@/stores/useFilesViewTabsStore').useFilesViewTabsStore;

  beforeEach(async () => {
    dom = new Window({ url: 'http://localhost/' });
    const globals = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      HTMLElement: dom.HTMLElement,
      Element: dom.Element,
      Node: dom.Node,
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    descriptors = new Map(Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });

    listedDirs = [];
    changeListener = null;
    const runtimeApis = {
      files: {
        listDirectory: async (dir: string) => {
          listedDirs.push(dir);
          return { entries: [{ name: 'index.ts', path: `${dir}/index.ts`, isDirectory: false }] };
        },
      },
    };
    mock.module('@/hooks/useRuntimeAPIs', () => ({
      useRuntimeAPIs: () => runtimeApis,
    }));
    mock.module('@/components/views/files/useFileTreeChanges', () => ({
      AUTO_RELIST_MAX_ENTRIES: 500,
      useFileTreeChanges: (opts: { onChanges: (batch: { directories?: string[] }) => void }) => {
        changeListener = opts.onChanges;
      },
    }));
    mock.module('@/lib/layoutAnimation', () => ({
      runWhenLayoutSettled: (cb: () => void) => cb(),
      cancelWhenLayoutSettled: () => {},
    }));

    ({ useFileTreeListing } = await import('./useFileTreeListing'));
    ({ useFilesViewTabsStore } = await import('@/stores/useFilesViewTabsStore'));
    root = createRoot(document.createElement('div'));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    mock.restore();
    await dom.happyDOM.abort();
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  test('loads root immediately when becoming visible after mounting hidden', async () => {
    const Host = ({ visible }: { visible: boolean }) => {
      useFileTreeListing({
        root: '/repo-hidden-mount',
        visible,
        showHidden: false,
        showGitignored: false,
        expandedPaths: [],
      });
      return null;
    };

    await act(async () => root.render(<Host visible={false} />));
    expect(listedDirs).toEqual([]);

    await act(async () => root.render(<Host visible />));
    await act(async () => { await Promise.resolve(); });
    expect(listedDirs).toEqual(['/repo-hidden-mount']);
  });

  test('forgets collapsed descendants without re-listing root and supports C:/ prefix', async () => {
    let loadedDirsRef!: React.MutableRefObject<Set<string>>;
    const Host = ({ treeRoot }: { treeRoot: string }) => {
      const state = useFileTreeListing({
        root: treeRoot,
        visible: true,
        showHidden: false,
        showGitignored: false,
        expandedPaths: [],
      });
      loadedDirsRef = state.loadedDirsRef;
      return null;
    };

    await act(async () => root.render(<Host treeRoot="/repo-collapsed" />));
    await act(async () => { await Promise.resolve(); });
    expect(listedDirs).toEqual(['/repo-collapsed']);

    listedDirs = [];
    loadedDirsRef.current.add('/repo-collapsed/closed/sub');
    useFilesViewTabsStore.setState({ byRoot: { '/repo-collapsed': { expandedPaths: [] } } as never });

    await act(async () => {
      changeListener?.({ directories: ['/repo-collapsed/closed/sub'] });
      await Promise.resolve();
    });
    expect(loadedDirsRef.current.has('/repo-collapsed/closed/sub')).toBe(false);
    expect(loadedDirsRef.current.has('/repo-collapsed')).toBe(true);
    expect(listedDirs).toEqual([]);

    listedDirs = [];
    await act(async () => root.render(<Host treeRoot="C:/" />));
    await act(async () => { await Promise.resolve(); });
    loadedDirsRef.current.add('C:/closed');
    useFilesViewTabsStore.setState({ byRoot: { 'C:/': { expandedPaths: [] } } as never });
    await act(async () => {
      changeListener?.({ directories: ['C:/closed'] });
      await Promise.resolve();
    });
    expect(loadedDirsRef.current.has('C:/closed')).toBe(false);
  });
});
