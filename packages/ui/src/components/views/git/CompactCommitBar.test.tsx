import React, { act } from 'react';
import { expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';

test('compact commit bar starts collapsed, expands on click or AI generate, and collapses after commit', async () => {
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
    DocumentFragment: dom.DocumentFragment,
    Event: dom.Event,
    MouseEvent: dom.MouseEvent,
    PointerEvent: dom.PointerEvent,
    MutationObserver: dom.MutationObserver,
    ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(globals)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }

  const { createRoot } = await import('react-dom/client');
  const { I18nProvider } = await import('@/lib/i18n');
  const { CompactCommitBar } = await import('./CompactCommitBar');

  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onGenerateMessage = mock(() => undefined);
  const onCommit = mock(() => undefined);

  const renderBar = async (props: Partial<React.ComponentProps<typeof CompactCommitBar>> = {}) => {
    await act(async () => {
      root.render(
        <I18nProvider>
          <CompactCommitBar
            stagedCount={2}
            commitMessage=""
            onCommitMessageChange={() => undefined}
            generatedHighlights={[]}
            onInsertHighlights={() => undefined}
            onGenerateMessage={onGenerateMessage}
            isGeneratingMessage={false}
            onCommit={onCommit}
            commitAction={null}
            collapseNonce={0}
            {...props}
          />
        </I18nProvider>,
      );
    });
  };

  try {
    await renderBar();
    const expandButton = container.querySelector<HTMLButtonElement>('button[aria-label="Expand commit form"]');
    expect(expandButton).not.toBeNull();
    expect(expandButton?.textContent).toContain('Commit 2 staged files...');
    expect(container.querySelector('textarea')).toBeNull();

    await act(async () => expandButton?.click());
    expect(container.querySelector('textarea')).not.toBeNull();

    const collapseButton = container.querySelector<HTMLButtonElement>('button[aria-label="Collapse commit form"]');
    expect(collapseButton).not.toBeNull();
    await act(async () => collapseButton?.click());
    expect(container.querySelector('textarea')).toBeNull();

    const aiButton = container.querySelector<HTMLButtonElement>('button[aria-label="Generate commit message"]');
    expect(aiButton).not.toBeNull();
    await act(async () => aiButton?.click());
    expect(onGenerateMessage).toHaveBeenCalledTimes(1);
    expect(container.querySelector('textarea')).not.toBeNull();

    await renderBar({ collapseNonce: 1 });
    expect(container.querySelector('textarea')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    await dom.happyDOM.abort();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}, 30_000);
