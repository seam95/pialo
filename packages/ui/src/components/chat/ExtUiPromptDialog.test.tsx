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
    KeyboardEvent: dom.KeyboardEvent,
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
    await act(async () => {
      usePiEcosystemStore.setState({ dialogs: new Map([[dialog.id, dialog]]) });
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
    const { piClient } = await import('@/lib/pi/client');
    const originalReply = piClient.extUiReply;
    const replies: Array<{ id: string; value: string | boolean | null; reason?: string }> = [];
    let failReply = false;
    piClient.extUiReply = async (response) => {
      if (failReply) throw new Error('network down');
      replies.push(response);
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
      expect(document.body.textContent).not.toContain('Add a note if denying');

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
      expect(document.body.textContent).not.toContain('Add a note if denying');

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

      const findButton = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>('button')]
        .find((button) => button.textContent?.trim() === label);
      const setInputValue = (input: HTMLInputElement, value: string) => {
        const setter = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };

      const addNoteButton = findButton('Add a note if denying');
      if (!addNoteButton) throw new Error('Missing denial note toggle');
      await act(async () => { addNoteButton.click(); });
      const noteInput = document.body.querySelector<HTMLInputElement>('input[aria-label="Reason for denial"]');
      if (!noteInput) throw new Error('Missing denial reason input');

      await act(async () => { setInputValue(noteInput, '  skip production  '); });
      let enterBubbled = false;
      const onBubble = () => { enterBubbled = true; };
      document.addEventListener('keydown', onBubble);
      await act(async () => {
        const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
        noteInput.dispatchEvent(enterEvent);
        expect(enterEvent.defaultPrevented).toBe(true);
      });
      document.removeEventListener('keydown', onBubble);
      expect(enterBubbled).toBe(false);
      expect(replies).toEqual([]);

      await act(async () => {
        const escapeEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        noteInput.dispatchEvent(escapeEvent);
        expect(escapeEvent.defaultPrevented).toBe(true);
      });
      expect(noteInput.value).toBe('');
      expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();

      await act(async () => { setInputValue(noteInput, '  need a dry run  '); });
      await act(async () => { findButton('Allow')?.click(); await Promise.resolve(); });
      expect(replies.at(-1)).toEqual({ id: 'select-approval', value: 'Allow' });

      await render({
        id: 'select-approval-deny',
        sessionId: 'ses_1',
        kind: 'select',
        title: 'Allow again?',
        purpose: 'approval',
        options: ['Allow', 'Deny'],
      });
      expect(document.body.querySelector('input[aria-label="Reason for denial"]')).toBeNull();
      await act(async () => { findButton('Add a note if denying')?.click(); });
      const secondInput = document.body.querySelector<HTMLInputElement>('input[aria-label="Reason for denial"]');
      if (!secondInput) throw new Error('Missing second denial reason input');
      await act(async () => { setInputValue(secondInput, '  too risky  '); });

      failReply = true;
      await act(async () => { findButton('Deny')?.click(); await Promise.resolve(); });
      expect(document.body.querySelector<HTMLInputElement>('input[aria-label="Reason for denial"]')?.value).toBe('  too risky  ');

      failReply = false;
      await act(async () => { findButton('Deny')?.click(); await Promise.resolve(); });
      expect(replies.at(-1)).toEqual({ id: 'select-approval-deny', value: 'Deny', reason: 'too risky' });
    } finally {
      piClient.extUiReply = originalReply;
    }
  } finally {
    await act(async () => root.unmount());
    await dom.happyDOM.abort();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}, 30_000);
