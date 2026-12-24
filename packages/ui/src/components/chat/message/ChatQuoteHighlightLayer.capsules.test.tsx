import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { ChatColumnSessionContext } from '@/components/chat/chatColumnSession';
import type { ChatQuoteHighlightStore, ChatQuoteMark } from '@/components/chat/hooks/chatQuoteHighlightStore';
import { I18nProvider } from '@/lib/i18n';
import { notifyPageMarkClick } from './pageQuoteBridge';
import { ChatQuoteHighlightLayer } from './ChatQuoteHighlightLayer';

const stubRect = (element: Element, left: number, top: number, right: number, bottom: number) => {
    const rect = new DOMRect(left, top, right - left, bottom - top);
    Object.defineProperty(element, 'getBoundingClientRect', { value: () => rect });
};

describe('ChatQuoteHighlightLayer capsules and read-only marks', () => {
    let dom: Window;
    let root: Root;
    let restoreGlobals: () => void;
    let frames: Map<number, FrameRequestCallback>;
    let highlights: Map<string, Set<Range>>;
    let scrollNode: HTMLDivElement;

    beforeEach(() => {
        dom = new Window({ url: 'https://app.test' });
        frames = new Map();
        let nextFrame = 0;
        const requestAnimationFrame = (cb: FrameRequestCallback) => { frames.set(++nextFrame, cb); return nextFrame; };
        const cancelAnimationFrame = (id: number) => { frames.delete(id); };
        class TestHighlight extends Set<Range> {
            priority = 0;
            constructor(...ranges: Range[]) { super(ranges); }
        }
        highlights = new Map();
        Object.assign(dom, { requestAnimationFrame, cancelAnimationFrame, Highlight: TestHighlight });
        const globals = {
            window: dom,
            document: dom.document,
            navigator: dom.navigator,
            HTMLElement: dom.HTMLElement,
            Element: dom.Element,
            Node: dom.Node,
            Event: dom.Event,
            MouseEvent: dom.MouseEvent,
            PointerEvent: dom.PointerEvent,
            KeyboardEvent: dom.KeyboardEvent,
            MutationObserver: dom.MutationObserver,
            ResizeObserver: dom.ResizeObserver,
            DOMRect: dom.DOMRect,
            requestAnimationFrame,
            cancelAnimationFrame,
            getComputedStyle: dom.getComputedStyle.bind(dom),
            localStorage: dom.localStorage,
            Highlight: TestHighlight,
            CSS: { highlights, escape: (value: string) => value },
            IS_REACT_ACT_ENVIRONMENT: true,
        };
        const descriptors = Object.getOwnPropertyDescriptors(globalThis);
        Object.assign(globalThis, globals);
        restoreGlobals = () => {
            for (const key of Object.keys(globals)) {
                const descriptor = descriptors[key];
                if (descriptor) Object.defineProperty(globalThis, key, descriptor);
                else Reflect.deleteProperty(globalThis, key);
            }
        };
        const originalCreateRange = document.createRange.bind(document);
        document.createRange = () => {
            const range = originalCreateRange();
            const rect = new DOMRect(40, 120, 100, 20);
            const rectList = Object.assign([rect], {
                item: (index: number) => (index === 0 ? rect : null),
            });
            Object.defineProperty(range, 'getClientRects', { value: () => rectList });
            Object.defineProperty(range, 'getBoundingClientRect', { value: () => rect });
            return range;
        };
        const host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
        scrollNode = document.createElement('div');
        stubRect(scrollNode, 0, 0, 600, 500);
        scrollNode.innerHTML = '<div data-message-id="m1" class="chat-message-column"><div data-chat-quote-root><p>Hello quoted world</p></div></div>';
        const message = scrollNode.querySelector('[data-message-id="m1"]');
        if (!message) throw new Error('missing message element');
        stubRect(message, 20, 80, 560, 220);
        const quoteRoot = scrollNode.querySelector('[data-chat-quote-root]');
        if (!quoteRoot) throw new Error('missing quote root element');
        stubRect(quoteRoot, 20, 100, 560, 180);
        document.body.append(scrollNode);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        await dom.happyDOM.close();
        restoreGlobals();
    });

    const makeStore = (marks: ChatQuoteMark[]): ChatQuoteHighlightStore => ({
        publishMarks: () => undefined,
        focusMark: () => undefined,
        reveal: () => undefined,
        subscribe: () => () => undefined,
        getMarks: () => marks,
        getChipFocus: () => null,
        setRevealHandler: () => undefined,
    });

    test('renders numbered capsule for draft mark and toggles popover on capsule click', async () => {
        const mark: ChatQuoteMark = {
            id: 'draft-1',
            messageId: 'm1',
            anchor: { text: 'quoted', prefix: 'Hello ', suffix: ' world', start: 6 },
            comment: 'Draft note',
            number: 1,
            readOnly: false,
            updateComment: () => true,
            remove: () => undefined,
        };
        await act(async () => root.render(
            <I18nProvider>
                <ChatColumnSessionContext.Provider value={{ sessionId: 's1', directory: '/repo' }}>
                    <ChatQuoteHighlightLayer
                        store={makeStore([mark])}
                        scrollNode={scrollNode}
                        loadHistoryUntilMessage={async () => true}
                        scrollToMessage={async () => true}
                    />
                </ChatColumnSessionContext.Provider>
            </I18nProvider>,
        ));

        const capsule = scrollNode.querySelector('[data-chat-quote-capsule][data-mark-id="draft-1"]');
        expect(capsule?.textContent).toBe('1');
        expect(capsule?.getAttribute('aria-label')).toBe('1: Draft note');

        await act(async () => {
            capsule?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        });
        expect(document.body.textContent).toContain('Draft note');
        expect(document.querySelector('[data-chat-quote-number="1"]')).not.toBeNull();
    });

    test('opens read-only sent quote popover on mouse click and jumps to owner message', async () => {
        const jumped: string[] = [];
        const mark: ChatQuoteMark = {
            id: 'sent-1',
            messageId: 'm1',
            ownerMessageId: 'u1',
            anchor: { text: 'quoted', prefix: 'Hello ', suffix: ' world', start: 6 },
            comment: 'Sent note',
            readOnly: true,
        };
        await act(async () => root.render(
            <I18nProvider>
                <ChatColumnSessionContext.Provider value={{ sessionId: 's1', directory: '/repo' }}>
                    <ChatQuoteHighlightLayer
                        store={makeStore([mark])}
                        scrollNode={scrollNode}
                        loadHistoryUntilMessage={async (id) => { jumped.push(`load:${id}`); return true; }}
                        scrollToMessage={async (id) => { jumped.push(`scroll:${id}`); return true; }}
                    />
                </ChatColumnSessionContext.Provider>
            </I18nProvider>,
        ));

        expect(scrollNode.querySelector('[data-chat-quote-capsule]')).toBeNull();
        await act(async () => {
            scrollNode.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
            scrollNode.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 60, clientY: 130 }));
        });
        expect(document.body.textContent).toContain('Sent note');
        const jumpButton = [...document.querySelectorAll('button')].find((button) => (
            button.textContent?.includes('Jump to the user message')
        ));
        await act(async () => {
            jumpButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
        expect(jumped).toEqual(['load:u1', 'scroll:u1']);
    });

    test('opens popover when a visualization page notifies a mark click', async () => {
        const iframe = document.createElement('iframe');
        stubRect(iframe, 10, 20, 410, 220);
        document.body.append(iframe);
        const mark: ChatQuoteMark = {
            id: 'page-1',
            messageId: 'm1',
            ownerMessageId: 'u9',
            anchor: { text: 'cell', prefix: '', suffix: '', start: 0, page: { partId: 'm1:viz:0' } },
            comment: 'Page note',
            readOnly: true,
        };
        await act(async () => root.render(
            <I18nProvider>
                <ChatColumnSessionContext.Provider value={{ sessionId: 's1', directory: '/repo' }}>
                    <ChatQuoteHighlightLayer
                        store={makeStore([mark])}
                        scrollNode={scrollNode}
                        loadHistoryUntilMessage={async () => true}
                        scrollToMessage={async () => true}
                    />
                </ChatColumnSessionContext.Provider>
            </I18nProvider>,
        ));

        await act(async () => {
            notifyPageMarkClick({
                partId: 'm1:viz:0',
                id: 'page-1',
                rect: { left: 5, top: 6, width: 40, height: 14 },
                frame: iframe,
                portal: null,
            });
        });
        expect(document.body.textContent).toContain('Page note');
    });
});
