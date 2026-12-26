import { expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';

import { WorkStatusPanelCard, WorkStatusSection } from './WorkStatusPrimitives.tsx';

test('WorkStatusPanelCard renders section header inline action and preserves semantic tile class', async () => {
  const dom = new Window({ url: 'http://status.test' });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Event: dom.Event,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  try {
    await act(async () => root.render(
      <WorkStatusPanelCard settleKey="ses-1">
        <WorkStatusSection
          sectionId="context"
          title="Context"
          icon="chat-4"
          action={<button type="button">Open context</button>}
        >
          <span>Context body</span>
        </WorkStatusSection>
      </WorkStatusPanelCard>,
    ));

    const card = container.querySelector<HTMLElement>('.tr-work-status-card');
    expect(card).not.toBeNull();
    expect(card?.className).toContain('tr-tile');

    const heading = container.querySelector<HTMLElement>('[data-work-status-heading]');
    expect(heading?.className).toContain('ps-1.5');
    expect(container.textContent).toContain('Context body');
  } finally {
    await act(async () => root.unmount());
    await dom.happyDOM.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
