import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { RuntimeAPIContext } from '@/contexts/runtimeAPIContext';
import { getParentPath, getRelativePath, isPathUnderRoot, normalizePath, partitionFileTreeChanges } from './treePaths';
import { useFileTreeListing } from './useFileTreeListing';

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

  test('forgets collapsed descendants without re-listing root and supports C:/ prefix', () => {
    const unixLoaded = new Set(['/repo-collapsed', '/repo-collapsed/closed/sub']);
    const unixPlan = partitionFileTreeChanges({
      root: '/repo-collapsed',
      expandedPaths: [],
      loadedDirs: unixLoaded,
      directories: ['/repo-collapsed/closed/sub'],
    });
    expect([...unixPlan.toForget]).toEqual(['/repo-collapsed/closed/sub']);
    expect([...unixPlan.toLoad]).toEqual([]);

    const winLoaded = new Set(['C:/', 'C:/closed']);
    const winPlan = partitionFileTreeChanges({
      root: 'C:/',
      expandedPaths: [],
      loadedDirs: winLoaded,
      directories: ['C:/closed'],
    });
    expect([...winPlan.toForget]).toEqual(['C:/closed']);
    expect([...winPlan.toLoad]).toEqual([]);
  });
});

describe('useFileTreeListing visibility', () => {
  let dom: Window;
  let root: Root;
  let descriptors: Map<string, PropertyDescriptor | undefined>;

  beforeEach(() => {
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
    for (const [name, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    root = createRoot(document.createElement('div'));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await dom.happyDOM.abort();
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  test('loads root immediately when becoming visible after mounting hidden', async () => {
    const listedDirs: string[] = [];
    // SAFETY: useFileTreeListing only accesses files.listDirectory from RuntimeAPIs.
    const runtimeApis = {
      files: {
        listDirectory: async (dir: string) => {
          listedDirs.push(dir);
          return { entries: [{ name: 'index.ts', path: `${dir}/index.ts`, isDirectory: false }], path: dir };
        },
      },
    } as never;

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

    await act(async () => root.render(
      <RuntimeAPIContext.Provider value={runtimeApis}>
        <Host visible={false} />
      </RuntimeAPIContext.Provider>,
    ));
    expect(listedDirs).toEqual([]);

    await act(async () => root.render(
      <RuntimeAPIContext.Provider value={runtimeApis}>
        <Host visible />
      </RuntimeAPIContext.Provider>,
    ));
    await act(async () => { await Promise.resolve(); });
    expect(listedDirs).toEqual(['/repo-hidden-mount']);
  });
});
