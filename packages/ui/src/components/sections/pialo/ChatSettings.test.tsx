import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { z } from 'zod';

import { I18nProvider } from '@/lib/i18n';
import { SETTINGS_ANCHOR_PAGES } from '@/lib/settings/search';
import { useUIStore } from '@/stores/useUIStore';

import { ChatSettings } from './ChatSettings';

describe('ChatSettings', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root;
  let initialLargeTextPasteBehavior: ReturnType<typeof useUIStore.getState>['largeTextPasteBehavior'];
  let initialAttachmentSaveMode: ReturnType<typeof useUIStore.getState>['attachmentSaveMode'];
  let initialSelectionQuickReplies: ReturnType<typeof useUIStore.getState>['selectionQuickReplies'];
  let initialActivityRenderMode: ReturnType<typeof useUIStore.getState>['activityRenderMode'];
  let initialStickyUserHeader: boolean;
  let initialCopyMessagesAsPlainText: boolean;
  let initialShowReasoningTraces: boolean;
  let initialExpandReasoningWhileStreaming: boolean;
  let globalDescriptors: Map<string, PropertyDescriptor | undefined>;

  const globalNames = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'ResizeObserver', 'localStorage', 'sessionStorage', 'IS_REACT_ACT_ENVIRONMENT'];

  beforeEach(async () => {
    windowInstance = new Window();
    initialLargeTextPasteBehavior = useUIStore.getState().largeTextPasteBehavior;
    initialAttachmentSaveMode = useUIStore.getState().attachmentSaveMode;
    initialSelectionQuickReplies = useUIStore.getState().selectionQuickReplies;
    initialActivityRenderMode = useUIStore.getState().activityRenderMode;
    initialStickyUserHeader = useUIStore.getState().stickyUserHeader;
    initialCopyMessagesAsPlainText = useUIStore.getState().copyMessagesAsPlainText;
    initialShowReasoningTraces = useUIStore.getState().showReasoningTraces;
    initialExpandReasoningWhileStreaming = useUIStore.getState().expandReasoningWhileStreaming;
    globalDescriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      Event: windowInstance.Event,
      CustomEvent: windowInstance.CustomEvent,
      ResizeObserver: windowInstance.ResizeObserver,
      localStorage: windowInstance.localStorage,
      sessionStorage: windowInstance.sessionStorage,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    host = document.createElement('div');
    document.body.append(host);
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);
  });

  afterEach(async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      useUIStore.setState({
        largeTextPasteBehavior: initialLargeTextPasteBehavior,
        attachmentSaveMode: initialAttachmentSaveMode,
        selectionQuickReplies: initialSelectionQuickReplies,
        activityRenderMode: initialActivityRenderMode,
        stickyUserHeader: initialStickyUserHeader,
        copyMessagesAsPlainText: initialCopyMessagesAsPlainText,
        showReasoningTraces: initialShowReasoningTraces,
        expandReasoningWhileStreaming: initialExpandReasoningWhileStreaming,
      });
      windowInstance.close();
      for (const [name, descriptor] of globalDescriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });

  test('renders both sections on a single page without tabs and keeps sticky header and plain-text copy', async () => {
    await act(async () => root.render(
      <I18nProvider>
        <ChatSettings />
      </I18nProvider>,
    ));

    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(host.querySelector('[data-settings-item="chat.message-appearance"]')).not.toBeNull();
    expect(host.querySelector('[data-settings-item="chat.composer"]')).not.toBeNull();
    expect(host.querySelector('[data-settings-item="chat.sticky-user-header"] [role="checkbox"]')).not.toBeNull();
    expect(host.querySelector('[data-settings-item="chat.copy-plain-text"] [role="checkbox"]')).not.toBeNull();
    const saveModeGroup = host.querySelector('[data-settings-item="chat.attachment-save-mode"]');
    expect(saveModeGroup).not.toBeNull();
    const saveModeRadios = saveModeGroup?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [];
    expect(saveModeRadios.length).toBe(3);
    await act(async () => saveModeRadios[2]?.click());
    expect(useUIStore.getState().attachmentSaveMode).toBe('all');
    expect(saveModeRadios[2]?.getAttribute('aria-checked')).toBe('true');

    for (const removed of [
      'chat.session-assistance',
      'chat.draft-starters-visible',
      'chat.tool-file-icons',
      'chat.streaming-auto-follow',
      'chat.collapsible-user-messages',
      'chat.prompt-navigator',
      'chat.inline-assistant-actions',
      'chat.selection-approval-text',
      'chat.user-message-rendering',
      'chat.mermaid-rendering',
      'chat.diff-layout',
      'chat.code-block-line-wrap',
      'chat.table-cell-wrap',
      'chat.steering-mode',
      'chat.follow-up-mode',
      'chat.subagent-read-only-banner',
      'chat.input-history-scope',
      'chat.input-history-limit',
    ]) {
      expect(host.querySelector(`[data-settings-item="${removed}"]`)).toBeNull();
      expect(SETTINGS_ANCHOR_PAGES.has(removed)).toBe(false);
    }
  });

  test('the large-paste radios select the fourth persisted choice', async () => {
    await act(async () => root.render(
      <I18nProvider>
        <ChatSettings />
      </I18nProvider>,
    ));
    const group = host.querySelector('[data-settings-item="chat.large-text-paste"]');
    expect(group).not.toBeNull();
    const radios = group?.querySelectorAll<HTMLElement>('[role="radio"]');
    expect(radios?.length).toBe(4);
    const fourth = radios?.[3];
    if (!fourth) throw new Error('Missing fourth paste choice');
    expect(fourth.getAttribute('aria-label')).toBe('Large text paste: Paste inline, double-paste to attach');
    await act(async () => fourth.click());
    expect(useUIStore.getState().largeTextPasteBehavior).toBe('inline-double-paste');
    expect(fourth.getAttribute('aria-checked')).toBe('true');
  });

  test('the Questions chips switch questions into the chat and the choice persists', async () => {
    useUIStore.setState({ questionsInChat: false });
    try {
      await act(async () => root.render(<I18nProvider><ChatSettings /></I18nProvider>));
      const row = host.querySelector('[data-settings-item="chat.questions-placement"]');
      if (!row) throw new Error('Missing questions row');
      const chip = (label: string) => [...row.querySelectorAll<HTMLElement>('button, [role="radio"]')].find((item) => item.textContent?.trim() === label);
      const inChat = chip('In the chat');
      if (!inChat) throw new Error('Missing "In the chat" chip');
      await act(async () => inChat.click());
      expect(useUIStore.getState().questionsInChat).toBe(true);
      const partialize = useUIStore.persist.getOptions().partialize;
      if (!partialize) throw new Error('Missing persisted slice');
      expect(z.object({ questionsInChat: z.boolean() }).parse(partialize(useUIStore.getState())).questionsInChat).toBe(true);
      const popup = chip('Pop-up');
      if (!popup) throw new Error('Missing "Pop-up" chip');
      await act(async () => popup.click());
      expect(useUIStore.getState().questionsInChat).toBe(false);
    } finally {
      useUIStore.setState({ questionsInChat: false });
    }
  });

  test('the work-details chips list the three modes, follow the store and write the chosen one', async () => {
    useUIStore.setState({ activityRenderMode: 'compact' });
    await act(async () => root.render(<I18nProvider><ChatSettings /></I18nProvider>));

    const row = host.querySelector('[data-settings-item="chat.activity-default"]');
    if (!row) throw new Error('Missing work-details row');
    const chips = () => [...row.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')];
    const pressed = () => chips().filter((chip) => chip.getAttribute('aria-pressed') === 'true').map((chip) => chip.textContent?.trim());
    expect(chips().map((chip) => chip.textContent?.trim())).toEqual(['Compact', 'Standard', 'Detailed']);
    expect(pressed()).toEqual(['Compact']);
    expect(row.querySelector('[role="combobox"]')).toBeNull();
    expect(host.querySelector('[data-settings-item="chat.collapse-timing"]')).toBeNull();
    expect(host.querySelector('[data-settings-item="chat.folded-replies"]')).toBeNull();

    await act(async () => useUIStore.setState({ activityRenderMode: 'standard' }));
    expect(pressed()).toEqual(['Standard']);

    const detailed = chips().find((chip) => chip.textContent?.trim() === 'Detailed');
    if (!detailed) throw new Error('Missing "Detailed" chip');
    await act(async () => detailed.click());
    expect(useUIStore.getState().activityRenderMode).toBe('detailed');
    expect(pressed()).toEqual(['Detailed']);
  });

  test('the reasoning trace switch reveals the streaming expansion preference and persists its value', async () => {
    useUIStore.setState({ showReasoningTraces: true, expandReasoningWhileStreaming: true });
    await act(async () => root.render(<I18nProvider><ChatSettings /></I18nProvider>));

    const row = host.querySelector<HTMLElement>('[data-settings-item="chat.expand-reasoning-streaming"]');
    if (!row) throw new Error('Missing streaming expansion row');
    expect(row.querySelector('[role="checkbox"]')?.getAttribute('aria-checked')).toBe('true');

    await act(async () => row.click());
    expect(useUIStore.getState().expandReasoningWhileStreaming).toBe(false);
    expect(row.querySelector('[role="checkbox"]')?.getAttribute('aria-checked')).toBe('false');
    const partialize = useUIStore.persist.getOptions().partialize;
    if (!partialize) throw new Error('Missing persisted slice');
    expect(z.object({ expandReasoningWhileStreaming: z.boolean() }).parse(partialize(useUIStore.getState())).expandReasoningWhileStreaming).toBe(false);

    await act(async () => useUIStore.setState({ showReasoningTraces: false }));
    expect(host.querySelector('[data-settings-item="chat.expand-reasoning-streaming"]')).toBeNull();
  });

  test('every desktop Chat search anchor renders on the Messages and input tab', async () => {
    await act(async () => useUIStore.setState({ showReasoningTraces: true }));
    await act(async () => root.render(<I18nProvider><ChatSettings /></I18nProvider>));
    const chatAnchors = [...SETTINGS_ANCHOR_PAGES.entries()]
      .filter(([id, page]) => page === 'chat' && id.startsWith('chat.') && id !== 'chat.mobile-return-key-sends')
      .map(([id]) => id);
    expect(chatAnchors.length).toBeGreaterThan(0);
    for (const anchor of chatAnchors) {
      expect(host.querySelector(`[data-settings-item="${anchor}"]`)).not.toBeNull();
    }
  });

  test('quick replies start with one default, focus an existing blank row, cap at five, and remove entries', async () => {
    useUIStore.setState({ selectionQuickReplies: useUIStore.getInitialState().selectionQuickReplies });
    await act(async () => root.render(<I18nProvider><ChatSettings /></I18nProvider>));

    const fieldSelector = '[data-settings-item="chat.selection-quick-replies"] input[placeholder="Reply to insert"]';
    const field = host.querySelector<HTMLInputElement>(fieldSelector);
    if (!field) throw new Error('Missing selection quick reply field');
    expect(field.value).toBe('Sounds good');
    const setValue = Object.getOwnPropertyDescriptor(windowInstance.HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Missing input value setter');

    await act(async () => {
      setValue.call(field, 'Ship this');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(useUIStore.getState().selectionQuickReplies).toEqual([{ icon: 'thumb-up', prompt: 'Ship this' }]);

    const add = [...host.querySelectorAll<HTMLButtonElement>('[data-settings-item="chat.selection-quick-replies"] button')]
      .find((button) => button.textContent?.includes('Add quick reply'));
    if (!add) throw new Error('Missing add quick reply action');
    await act(async () => add.click());
    expect(useUIStore.getState().selectionQuickReplies).toHaveLength(2);
    await act(async () => add.click());
    expect(useUIStore.getState().selectionQuickReplies).toHaveLength(2);
    expect(document.activeElement).toBe(host.querySelectorAll(fieldSelector)[1]);

    for (let count = 2; count < 5; count += 1) {
      const fields = host.querySelectorAll<HTMLInputElement>(fieldSelector);
      const lastField = fields[count - 1];
      if (!lastField) throw new Error('Missing added quick reply field');
      await act(async () => {
        setValue.call(lastField, `Reply ${count}`);
        lastField.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => add.click());
      expect(host.querySelectorAll(fieldSelector)).toHaveLength(count + 1);
    }
    expect(add.disabled).toBe(true);

    const remove = host.querySelector<HTMLButtonElement>('[data-settings-item="chat.selection-quick-replies"] button[aria-label="Remove quick reply 1"]');
    if (!remove) throw new Error('Missing remove quick reply action');
    await act(async () => remove.click());
    expect(useUIStore.getState().selectionQuickReplies.map((reply) => reply.prompt)).toEqual(['Reply 2', 'Reply 3', 'Reply 4', '']);
    expect(add.disabled).toBe(false);
  });
});
