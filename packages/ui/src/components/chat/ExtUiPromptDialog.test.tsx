import React, { act } from 'react';
import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { ExtUiDialogRequest } from '@pialo/contracts';

test('keeps the permission card for approvals and renders plain selections with their message', async () => {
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
    Event: dom.Event,
    CustomEvent: dom.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(globals)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }

  const { createRoot } = await import('react-dom/client');
  const { I18nProvider } = await import('@/lib/i18n');
  const { usePiEcosystemStore } = await import('@/sync/pi-ecosystem-actions');
  const { ExtUiPromptDialog } = await import('./ExtUiPromptDialog');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  const render = async (dialog: ExtUiDialogRequest) => {
    usePiEcosystemStore.setState({ dialogs: new Map([[dialog.id, dialog]]) });
    await act(async () => {
      root.render(
        <I18nProvider>
          <ExtUiPromptDialog sessionId="ses_1" />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  try {
    await render({
      id: 'select-plain',
      sessionId: 'ses_1',
      kind: 'select',
      title: 'Uncommitted changes in current workspace',
      message: '2 file(s) have uncommitted changes:\n  one.ts\n  two.ts',
      options: ['Move session only', 'Cancel'],
    });
    const plainDescriptions = [...document.body.querySelectorAll('[data-slot="dialog-description"]')];
    expect(plainDescriptions.some((node) => node.className.includes('whitespace-pre-line'))).toBe(true);
    expect(plainDescriptions.map((node) => node.textContent).join('\n')).toContain('  one.ts');
    expect(document.body.querySelector('pre')).toBeNull();

    await render({
      id: 'select-approval',
      sessionId: 'ses_1',
      kind: 'select',
      title: 'Allow the tool?',
      purpose: 'approval',
      anchor: { toolCallId: 'tool-1', toolInput: { path: 'a.ts' } },
      options: ['Allow', 'Deny'],
    });
    expect(document.body.querySelector('pre')?.textContent).toContain('"path": "a.ts"');

    await render({
      id: 'confirm-multiline',
      sessionId: 'ses_1',
      kind: 'confirm',
      title: 'Integrate feature into main?',
      message: 'Source branch: feature\nTarget branch: main',
    });
    const confirmDescription = document.body.querySelector('[data-slot="dialog-description"]');
    expect(confirmDescription?.className).toContain('whitespace-pre-line');
    expect(confirmDescription?.textContent).toBe('Source branch: feature\nTarget branch: main');
  } finally {
    await act(async () => root.unmount());
    await dom.happyDOM.abort();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}, 30_000);
