import React, { act } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createRoot } from 'react-dom/client';

import { toast } from '@/components/ui';
import { TooltipProvider } from '@/components/ui/tooltip';
import { I18nProvider } from '@/lib/i18n';
import { getRuntimeKey } from '@/lib/runtime-switch';
import type { SelectionQuickReply } from '@/lib/selectionQuickReplies';
import { useInlineCommentDraftStore } from '@/stores/useInlineCommentDraftStore';
import { useUIStore } from '@/stores/useUIStore';
import { ChatColumnActionsContext } from '../chatColumnSession';
import { MobileCommentComposerContext } from '../composer/comment/MobileCommentComposerContext';
import { createMobileCommentDraftController } from '../composer/comment/mobileCommentDraft';
import { SelectionQuickReplyGroup } from './SelectionQuickReplyGroup';

const dom = new Window({ url: 'http://localhost' });
const globals = new Map<string, PropertyDescriptor | undefined>();
const globalValues = {
  window: dom,
  document: dom.document,
  navigator: dom.navigator,
  localStorage: dom.localStorage,
  sessionStorage: dom.sessionStorage,
  Node: dom.Node,
  Element: dom.Element,
  HTMLElement: dom.HTMLElement,
  HTMLButtonElement: dom.HTMLButtonElement,
  SVGElement: dom.SVGElement,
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
for (const [key, value] of Object.entries(globalValues)) {
  globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);

const target = { directory: '/repo', sessionKey: 'ses-1' };
const initialReplies = useUIStore.getState().selectionQuickReplies;
let focusCount = 0;
let successCount = 0;
const controller = createMobileCommentDraftController();
const anchor = { text: 'picked', prefix: 'before ', suffix: ' after', start: 7 };

const renderGroup = async (mobile: boolean, selection: { markdownText: string; messageId: string | null; anchor: typeof anchor | null } | null = {
  markdownText: 'picked',
  messageId: 'message-1',
  anchor,
}) => {
  await act(async () => {
    root.render(
      <I18nProvider>
        <TooltipProvider>
          <ChatColumnActionsContext.Provider
            value={{
              pinned: false,
              openSession: () => undefined,
              openTimelineDialog: () => undefined,
              focusInput: () => { focusCount += 1; },
            }}
          >
            <MobileCommentComposerContext.Provider value={controller}>
              <SelectionQuickReplyGroup
                mobile={mobile}
                getSelection={() => selection}
                onSuccess={() => { successCount += 1; }}
              />
            </MobileCommentComposerContext.Provider>
          </ChatColumnActionsContext.Provider>
        </TooltipProvider>
      </I18nProvider>,
    );
  });
};

beforeEach(() => {
  focusCount = 0;
  successCount = 0;
  controller.setScope({ runtimeKey: getRuntimeKey(), ...target });
  useInlineCommentDraftStore.getState().clearDrafts(target);
});

afterEach(async () => {
  await act(async () => root.render(null));
  useUIStore.setState({ selectionQuickReplies: initialReplies });
  useInlineCommentDraftStore.getState().clearDrafts(target);
});

afterAll(async () => {
  await act(async () => root.unmount());
  host.remove();
  await dom.happyDOM.close();
  for (const [key, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe('SelectionQuickReplyGroup', () => {
  test('desktop click attaches one anchored chat-quote draft with trimmed prompt and focuses input without sending', async () => {
    useUIStore.setState({
      selectionQuickReplies: [
        { icon: 'thumb-up', prompt: '   ' },
        { icon: 'question-mark', prompt: '  What changed?  ' },
      ],
    });
    await renderGroup(false);

    expect(host.querySelectorAll('button')).toHaveLength(1);
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="What changed?"]');
    if (!button) throw new Error('Missing quick reply button');

    await act(async () => {
      button.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    const drafts = useInlineCommentDraftStore.getState().getDrafts(target);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      source: 'chat-quote',
      sessionKey: target.sessionKey,
      fileLabel: 'message-1',
      code: 'picked',
      text: 'What changed?',
      anchor,
    });
    expect(successCount).toBe(1);
    expect(focusCount).toBe(1);
  });

  test('renders nothing when the list is empty or contains only blank prompts', async () => {
    useUIStore.setState({ selectionQuickReplies: [] });
    await renderGroup(false);
    expect(host.innerHTML).toBe('');

    useUIStore.setState({ selectionQuickReplies: [{ icon: 'check', prompt: '   ' }] });
    await renderGroup(true);
    expect(host.innerHTML).toBe('');
  });

  test('keeps selection intact and shows error when target is missing, runtime mismatches, or drafts are full', async () => {
    const errorSpy = spyOn(toast, 'error').mockImplementation(() => '');
    const originalAddDraft = useInlineCommentDraftStore.getState().addDraft;
    useUIStore.setState({ selectionQuickReplies: [{ icon: 'thumb-up', prompt: 'Sounds good' }] });
    try {
      await renderGroup(false);
      const button = host.querySelector<HTMLButtonElement>('button[aria-label="Sounds good"]');
      if (!button) throw new Error('Missing quick reply button');

      controller.setScope(null);
      await act(async () => button.click());

      controller.setScope({ runtimeKey: 'other-runtime', ...target });
      await act(async () => button.click());

      controller.setScope({ runtimeKey: getRuntimeKey(), ...target });
      useInlineCommentDraftStore.setState({ addDraft: () => '' });
      await act(async () => button.click());

      expect(errorSpy.mock.calls).toHaveLength(3);
      expect(successCount).toBe(0);
      expect(focusCount).toBe(0);
      expect(useInlineCommentDraftStore.getState().getDrafts(target)).toEqual([]);

      useInlineCommentDraftStore.setState({ addDraft: originalAddDraft });
      await act(async () => button.click());
      expect(useInlineCommentDraftStore.getState().getDrafts(target)).toHaveLength(1);
      expect(successCount).toBe(1);
    } finally {
      useInlineCommentDraftStore.setState({ addDraft: originalAddDraft });
      errorSpy.mockRestore();
    }
  });

  test('mobile shows text labels for up to two replies and icon-only flex-1 row for three or more without focusing', async () => {
    const icons: SelectionQuickReply['icon'][] = ['thumb-up', 'question-mark', 'check', 'lightbulb', 'bug'];
    const replies: SelectionQuickReply[] = icons.map((icon, index) => ({ icon, prompt: `reply ${index}` }));

    useUIStore.setState({ selectionQuickReplies: replies.slice(0, 2) });
    await renderGroup(true);
    const twoButtons = [...host.querySelectorAll<HTMLButtonElement>('button')];
    expect(twoButtons.map((button) => button.textContent)).toEqual(['reply 0', 'reply 1']);

    await act(async () => twoButtons[0]?.click());
    await act(async () => {
      await Promise.resolve();
    });
    expect(focusCount).toBe(0);
    expect(successCount).toBe(1);

    useUIStore.setState({ selectionQuickReplies: replies });
    await renderGroup(true);
    const fiveButtons = [...host.querySelectorAll<HTMLButtonElement>('button')];
    expect(fiveButtons.map((button) => button.textContent)).toEqual(['', '', '', '', '']);
    const row = fiveButtons[0]?.parentElement;
    expect(row?.classList.contains('flex-wrap')).toBe(false);
    for (const button of fiveButtons) {
      expect(button.classList.contains('flex-1')).toBe(true);
    }
  });
});
