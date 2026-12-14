import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';

let dom: Window;
let root: Root | undefined;
const globals = new Map<string, PropertyDescriptor | undefined>();
const originalFetch = globalThis.fetch;

beforeEach(() => {
  dom = new Window({ url: 'http://localhost/' });
  const stubFetch = async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith('/api/fs/home')) return new Response(JSON.stringify({ home: '/home/test' }), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const values = {
    window: dom, document: dom.document, navigator: dom.navigator,
    HTMLElement: dom.HTMLElement, Element: dom.Element, Node: dom.Node, HTMLTextAreaElement: dom.HTMLTextAreaElement,
    DocumentFragment: dom.DocumentFragment, MutationObserver: dom.MutationObserver, ResizeObserver: dom.ResizeObserver,
    MouseEvent: dom.MouseEvent, PointerEvent: dom.PointerEvent, KeyboardEvent: dom.KeyboardEvent, InputEvent: dom.InputEvent, Event: dom.Event, CustomEvent: dom.CustomEvent,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom), cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: stubFetch,
  };
  for (const [key, value] of Object.entries(values)) {
    globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
});

afterEach(async () => {
  const mountedRoot = root;
  if (mountedRoot) await act(async () => { mountedRoot.unmount(); });
  root = undefined;
  await dom.happyDOM.close();
  for (const [key, value] of globals) {
    if (value) Object.defineProperty(globalThis, key, value);
    else Reflect.deleteProperty(globalThis, key);
  }
  globals.clear();
  globalThis.fetch = originalFetch;
});

const typeIntoTextarea = async (textarea: HTMLTextAreaElement, text: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, 'value')?.set?.call(textarea, text);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('QuoteCommentMenu unsaved text protection', () => {
  test('closes on outside click when empty, stays open once text is entered, and closes via explicit cancel button', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { piClient } = await import('@/lib/pi/client');
    const { ChildStoreManager } = await import('@/sync/child-store');
    const { SessionMessageLoader } = await import('@/sync/session-message-loader');
    const { SyncRuntimeContext } = await import('@/sync/sync-runtime-context');
    const { TooltipProvider } = await import('@/components/ui/tooltip');
    const { QuoteCommentMenu } = await import('./QuoteCommentMenu');

    const childStores = new ChildStoreManager();
    const syncRuntime = {
      childStores,
      messageLoader: new SessionMessageLoader(childStores, { sdk: piClient, runtimeKey: 'test' }),
      runtimeKey: 'test',
      sdk: piClient,
      currentDirectory: { get: () => '/repo/alpha', subscribe: () => () => {} },
    };

    let closedCount = 0;
    const dirtyStates: boolean[] = [];
    const host = document.createElement('div');
    document.body.append(host);
    const mountedRoot = createRoot(host);
    root = mountedRoot;

    const mount = async () => {
      await act(async () => {
        mountedRoot.render(
          <SyncRuntimeContext.Provider value={syncRuntime}>
            <I18nProvider>
              <TooltipProvider>
                <QuoteCommentMenu
                  anchor={{ x: 120, y: 120 }}
                  quote="selected cell"
                  fileLabel="sheet.xlsx"
                  onClose={() => { closedCount += 1; }}
                  onDirtyChange={(dirty) => { dirtyStates.push(dirty); }}
                />
              </TooltipProvider>
            </I18nProvider>
          </SyncRuntimeContext.Provider>,
        );
      });
    };

    await mount();
    const commentBtn = [...document.body.querySelectorAll('button')].find((btn) => btn.textContent?.trim() === 'Comment');
    if (!(commentBtn instanceof HTMLElement)) throw new Error('Comment button missing');
    await act(async () => { commentBtn.click(); });

    const textarea = document.body.querySelector('textarea');
    if (!(textarea instanceof dom.HTMLTextAreaElement)) throw new Error('Comment textarea missing');
    const cancelButton = document.body.querySelector<HTMLButtonElement>('button[aria-label="Cancel"]');
    expect(cancelButton?.disabled).toBe(true);

    // Empty comment closes on outside pointerdown.
    await act(async () => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    expect(closedCount).toBe(1);

    // Typing protects against outside pointerdown and enables the close button.
    await typeIntoTextarea(textarea, 'keep this draft');
    expect(dirtyStates.at(-1)).toBe(true);
    expect(cancelButton?.disabled).toBe(false);

    await act(async () => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    expect(closedCount).toBe(1);

    await act(async () => { cancelButton?.click(); });
    expect(closedCount).toBe(2);
    expect(dirtyStates.at(-1)).toBe(false);
  });
});
