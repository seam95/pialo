import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import {
    ChatQuoteHighlightContext,
    type ChatQuoteHighlightApi,
    type ChatQuoteMark,
} from '@/components/chat/hooks/chatQuoteHighlightStore';
import { I18nProvider } from '@/lib/i18n';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { getInlineCommentDraftKey, useInlineCommentDraftStore } from '@/stores/useInlineCommentDraftStore';
import { ComposerContextRows } from './ComposerContextRows';

describe('ComposerContextRows quote numbers', () => {
    let dom: Window;
    let root: Root;
    let restoreGlobals: () => void;
    const directory = '/repo';
    const sessionKey = 'session-quotes';
    const target = { directory, sessionKey };

    beforeEach(() => {
        dom = new Window({ url: 'https://app.test' });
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
            requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
            cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
            getComputedStyle: dom.getComputedStyle.bind(dom),
            localStorage: dom.localStorage,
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
        const draftKey = getInlineCommentDraftKey(getRuntimeKey(), directory, sessionKey);
        if (draftKey) {
            useInlineCommentDraftStore.setState({
                drafts: {
                    [draftKey]: [
                        {
                            id: 'q1',
                            sessionKey,
                            source: 'chat-quote',
                            fileLabel: 'msg-1',
                            startLine: 0,
                            endLine: 0,
                            code: 'first quoted line',
                            language: '',
                            text: 'first comment',
                            createdAt: 1,
                        },
                        {
                            id: 'c1',
                            sessionKey,
                            source: 'file',
                            fileLabel: 'src/a.ts',
                            startLine: 2,
                            endLine: 2,
                            code: 'const a = 1;',
                            language: 'ts',
                            text: 'file comment',
                            createdAt: 2,
                        },
                        {
                            id: 'q2',
                            sessionKey,
                            source: 'chat-quote',
                            fileLabel: 'msg-2',
                            startLine: 0,
                            endLine: 0,
                            code: 'second quoted line',
                            language: '',
                            text: 'second comment',
                            createdAt: 3,
                        },
                    ],
                },
            });
        }
        const host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        useInlineCommentDraftStore.setState({ drafts: {} });
        await dom.happyDOM.close();
        restoreGlobals();
    });

    test('numbers only chat-quote drafts sequentially and publishes matching marks', async () => {
        const published: ChatQuoteMark[][] = [];
        const api: ChatQuoteHighlightApi = {
            publishMarks: (_publisher, marks) => { published.push(marks); },
            focusMark: () => undefined,
            reveal: () => undefined,
        };

        await act(async () => root.render(
            <I18nProvider>
                <ChatQuoteHighlightContext.Provider value={api}>
                    <ComposerContextRows draftTarget={target} isMobile={false} onOpenAttachment={() => undefined} />
                </ChatQuoteHighlightContext.Provider>
            </I18nProvider>,
        ));

        const capsules = [...document.querySelectorAll('[data-chat-quote-number]')];
        expect(capsules.map((node) => node.getAttribute('data-chat-quote-number'))).toEqual(['1', '2']);
        expect(published.at(-1)?.map((mark) => ({ id: mark.id, number: mark.number, readOnly: mark.readOnly }))).toEqual([
            { id: 'q1', number: 1, readOnly: false },
            { id: 'q2', number: 2, readOnly: false },
        ]);

        const firstRow = capsules[0]?.closest('[role="button"]');
        await act(async () => {
            firstRow?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
        expect(document.querySelectorAll('[aria-expanded="true"][role="button"]')).toHaveLength(1);
        expect(document.querySelector('[data-chat-quote-number="1"]')).not.toBeNull();
    });

    test('omits quote numbers when no highlight provider is mounted', async () => {
        await act(async () => root.render(
            <I18nProvider>
                <ComposerContextRows draftTarget={target} isMobile={false} onOpenAttachment={() => undefined} />
            </I18nProvider>,
        ));
        expect(document.querySelectorAll('[data-chat-quote-number]')).toHaveLength(0);
    });
});
