import React, { act } from 'react';
import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';

test('the view picker shows a count only once it is known', async () => {
  const dom = new Window({ url: 'http://localhost' });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const globals = {
    window: dom, document: dom.document, navigator: dom.navigator, localStorage: dom.localStorage,
    Element: dom.Element, HTMLElement: dom.HTMLElement, Node: dom.Node, IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(globals)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const { createRoot } = await import('react-dom/client');
  const { I18nProvider } = await import('@/lib/i18n');
  const { ChangeScopeSelector } = await import('./ChangeScopeSelector');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const trigger = async (commitCount: number | null) => {
    await act(async () => {
      root.render(<I18nProvider><ChangeScopeSelector scope="commit" workingCount={4} stagedCount={1} turnCount={0}
        branchCount={null} commitCount={commitCount} showCommitOption showBranchOption={false} /></I18nProvider>);
    });
    return container.querySelector('button')?.textContent;
  };
  try {
    // A commit whose files are not read yet (still loading) is not a commit
    // with no files.
    expect(await trigger(null)).toBe('Commit');
    expect(await trigger(3)).toBe('Commit: 3');

    const picked: string[] = [];
    await act(async () => {
      root.render(
        <I18nProvider>
          <ChangeScopeSelector
            scope="working"
            workingCount={4}
            workspaceCount={5}
            turnCount={2}
            branchCount={1}
            commitCount={null}
            showCommitOption
            showBranchOption
            layout="segmented"
            onScopeChange={(scope) => picked.push(scope)}
          />
        </I18nProvider>,
      );
    });
    const radiogroup = container.querySelector('[role="radiogroup"]');
    expect(radiogroup).not.toBeNull();
    const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(radios).toHaveLength(4);
    expect(radios[0]?.textContent).toContain('Last turn');
    expect(radios[0]?.textContent).toContain('2');
    expect(radios[1]?.getAttribute('aria-checked')).toBe('true');
    expect(radios[1]?.textContent).toContain('5');
    await act(async () => radios[0]?.click());
    expect(picked).toEqual(['turn']);
  } finally {
    await act(async () => root.unmount());
    await dom.happyDOM.abort();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}, 30_000);
