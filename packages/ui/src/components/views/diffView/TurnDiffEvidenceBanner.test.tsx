import React, { act } from 'react';
import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';

test('turn diff summary shows real totals, expands file breakdown bars, and navigates on click', async () => {
  const dom = new Window({ url: 'http://localhost' });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    localStorage: dom.localStorage,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
    Node: dom.Node,
    Event: dom.Event,
    MouseEvent: dom.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const { createRoot } = await import('react-dom/client');
  const { I18nProvider } = await import('@/lib/i18n');
  const { TurnDiffEvidenceBanner } = await import('./TurnDiffEvidenceBanner');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const selected: string[] = [];

  try {
    await act(async () => {
      root.render(
        <I18nProvider>
          <TurnDiffEvidenceBanner
            unverifiedFiles={[]}
            empty={false}
            isGitRepo
            summaryItems={[
              { path: 'src/a.ts', additions: 10, deletions: 2 },
              { path: 'src/b.ts', additions: 4, deletions: 6 },
            ]}
            onSelectFile={(path) => selected.push(path)}
          />
        </I18nProvider>,
      );
    });

    const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="Toggle change summary"]');
    expect(toggle).not.toBeNull();
    expect(toggle?.textContent).toContain('2 files changed');
    expect(toggle?.textContent).toContain('+14');
    expect(toggle?.textContent).toContain('−8');
    expect(container.querySelectorAll('li')).toHaveLength(0);

    await act(async () => toggle?.click());
    const items = Array.from(container.querySelectorAll<HTMLButtonElement>('li button'));
    expect(items).toHaveLength(2);
    await act(async () => items[1]?.click());
    expect(selected).toEqual(['src/b.ts']);
  } finally {
    await act(async () => root.unmount());
    await dom.happyDOM.abort();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}, 30_000);
