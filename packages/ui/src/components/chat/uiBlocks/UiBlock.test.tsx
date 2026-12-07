import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { UiBlockAnswer, UiBlockReplyAnswerData } from './answer';
import type { UiBlockHost } from './UiBlock';

const browser = new Window({ url: 'http://localhost/' });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  sessionStorage: browser.sessionStorage,
  HTMLElement: browser.HTMLElement,
  Element: browser.Element,
  Node: browser.Node,
  Text: browser.Text,
  SVGElement: browser.SVGElement,
  Event: browser.Event,
  CustomEvent: browser.CustomEvent,
  MutationObserver: browser.MutationObserver,
  IntersectionObserver: browser.IntersectionObserver,
  ResizeObserver: browser.ResizeObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const descriptors = new Map(Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
for (const [name, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { themes } = await import('@/lib/theme/themes');
const { createMarkdownCodePlugin } = await import('../markdown/streamdownCode');
const { MarkdownPresentationContext } = await import('../markdown/MarkdownPresentationContext');
const { UiBlock } = await import('./UiBlock');

afterAll(() => {
  browser.close();
  for (const [name, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

const twoCards = [
  'root = Stack([scope, caption])',
  'scope = Card("Where to fix", [Text("Pick a scope."), Button("Both", "primary", "both"), Button("Root only", "secondary", "root")])',
  'caption = Card("Show cache time", [Text("Pick a caption."), Button("Yes", "primary", "yes"), Button("No", "secondary", "no")])',
].join('\n');
const oneCard = 'root = Stack([scope])\nscope = Card("Where to fix", [Button("Both", "primary", "both"), Button("Root only", "secondary", "root")])';
const bothChosen = {
  picks: [{ button: 'Both', value: 'Where to fix' }, { button: 'No', value: 'Show cache time' }],
  values: {},
  skipped: [],
};

describe('UiBlock', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let pageAnswers: UiBlockAnswer[];
  let replyAnswers: Array<{ answer: UiBlockReplyAnswerData; text: string }>;

  const mount = async (source: string, blockHost: UiBlockHost) => {
    await act(async () => root.render(
      <I18nProvider>
        <MarkdownPresentationContext.Provider value={{
          directory: '',
          fileReferences: false,
          fileNavigation: false,
          settled: true,
          loopbackPreview: false,
          svgFences: false,
          settledReply: null,
          purpose: 'image',
          uiBlocks: true,
          theme: themes[0],
          mermaidControls: {},
          confirmFile: async () => null,
          code: createMarkdownCodePlugin({}),
        }}
        >
          <UiBlock source={source} complete host={blockHost} />
        </MarkdownPresentationContext.Provider>
      </I18nProvider>,
    ));
  };
  const button = (label: string) => [...host.querySelectorAll('button')].find((node) => node.textContent?.trim() === label);
  const press = async (label: string) => {
    const node = button(label);
    if (!node) throw new Error(`no button "${label}"`);
    await act(async () => node.click());
  };
  const chosen = (label: string) => button(label)?.getAttribute('aria-pressed');
  const waitingPage = (): UiBlockHost => ({
    kind: 'page',
    submit: async (answer) => {
      pageAnswers.push(answer);
    },
    answered: null,
  });

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    pageAnswers = [];
    replyAnswers = [];
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  describe('a waiting page', () => {
    test('with several decisions it waits for a choice in every card, then answers once', async () => {
      await mount(twoCards, waitingPage());

      await press('Both');
      expect(pageAnswers).toHaveLength(0);
      expect(chosen('Both')).toBe('true');
      expect(host.textContent).toContain('1 of 2 chosen');
      expect(button('Yes')?.disabled).toBe(false);

      await press('No');
      expect(pageAnswers).toHaveLength(1);
      expect(pageAnswers[0]?.summary).toBe('Where to fix: Both\nShow cache time: No');
      expect(pageAnswers[0]?.data).toEqual(bothChosen);
      expect(chosen('No')).toBe('true');
      expect(button('Yes')?.disabled).toBe(true);
      expect(host.textContent).not.toContain('Send chosen');
    }, 60000);

    test('"Send chosen" answers with what is chosen and names the card left without a choice', async () => {
      await mount(twoCards, waitingPage());

      await press('Root only');
      await press('Send chosen');

      expect(pageAnswers).toHaveLength(1);
      expect(pageAnswers[0]?.summary).toBe('Where to fix: Root only');
      expect(pageAnswers[0]?.data).toEqual({
        picks: [{ button: 'Root only', value: 'Where to fix' }],
        values: {},
        skipped: ['Show cache time'],
      });
      expect(button('Yes')?.disabled).toBe(true);
    }, 60000);

    test('with several decisions the note sits under the block and goes with the whole answer', async () => {
      await mount(twoCards, waitingPage());

      const toggle = button('Add a note');
      expect(toggle?.closest('.tr-box')).toBe(null);
      await act(async () => toggle?.click());
      const field = browser.document.querySelector('textarea');
      if (!(field instanceof browser.HTMLTextAreaElement)) throw new Error('no note field');
      await act(async () => {
        Object.getOwnPropertyDescriptor(browser.HTMLTextAreaElement.prototype, 'value')?.set?.call(field, 'soon');
        field.dispatchEvent(new browser.Event('input', { bubbles: true }));
      });
      await press('Yes');
      await press('Both');
      expect(pageAnswers[0]?.data).toEqual({ ...bothChosen, picks: [bothChosen.picks[0], { button: 'Yes', value: 'Show cache time' }], note: 'soon' });
      expect(pageAnswers[0]?.summary).toBe('Where to fix: Both\nShow cache time: Yes\nNote: soon');
    }, 60000);

    test('with one decision it still answers on the first press', async () => {
      await mount(oneCard, waitingPage());

      await press('Both');

      expect(pageAnswers).toHaveLength(1);
      expect(pageAnswers[0]?.summary).toBe('Both · both');
      expect(pageAnswers[0]?.data).toEqual({ button: 'Both', value: 'both', values: {} });
      expect(host.textContent).not.toContain('Send chosen');
    }, 60000);

    test('shown again with its collected answer, it marks every chosen button', async () => {
      await mount(twoCards, { kind: 'page', submit: null, answered: { ...bothChosen, picks: [bothChosen.picks[1], bothChosen.picks[0]] } });

      expect(chosen('Both')).toBe('true');
      expect(chosen('No')).toBe('true');
      expect(chosen('Root only')).toBe('false');
      expect(chosen('Yes')).toBe('false');
    }, 60000);
  });

  describe('a reply block', () => {
    test('a press chooses, and the choices go together once every card has one', async () => {
      await mount(twoCards, {
        kind: 'reply',
        submit: async (answer, text) => {
          replyAnswers.push({ answer, text });
        },
        answered: null,
      });

      await press('Both');
      expect(replyAnswers).toHaveLength(0);
      expect(button('Root only')).toBe(undefined);
      expect(button('Change')).not.toBe(undefined);

      await press('No');
      expect(replyAnswers).toHaveLength(1);
      expect(replyAnswers[0]?.answer).toEqual(bothChosen);
      expect(replyAnswers[0]?.text).toBe([
        'The user answered the UI block in your previous reply:',
        '- Where to fix: Both',
        '- Show cache time: No',
      ].join('\n'));
    }, 60000);
  });
});
