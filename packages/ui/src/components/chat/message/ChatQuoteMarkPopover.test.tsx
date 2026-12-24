import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { I18nProvider } from '@/lib/i18n';
import { ChatQuoteMarkPopover } from './ChatQuoteMarkPopover';

describe('ChatQuoteMarkPopover', () => {
    let dom: Window;
    let root: Root;
    let restoreGlobals: () => void;
    let rect: DOMRect;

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
            KeyboardEvent: dom.KeyboardEvent,
            MutationObserver: dom.MutationObserver,
            ResizeObserver: dom.ResizeObserver,
            DOMRect: dom.DOMRect,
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
        rect = new DOMRect(120, 200, 100, 20);
        const host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        await dom.happyDOM.close();
        restoreGlobals();
    });

    test('renders read-only sent quote comment with a jump button and no edit or delete controls', async () => {
        let jumped = 0;
        await act(async () => root.render(
            <I18nProvider>
                <ChatQuoteMarkPopover
                    anchorRect={rect}
                    readOnly
                    comment="Follow up here"
                    editing={false}
                    onEditingChange={() => undefined}
                    onJumpToMessage={() => { jumped += 1; }}
                />
            </I18nProvider>,
        ));

        expect(document.body.textContent).toContain('Follow up here');
        expect(document.querySelector('[aria-label="Edit comment"]')).toBeNull();
        expect(document.querySelector('[aria-label="Remove"]')).toBeNull();

        const jumpButton = [...document.querySelectorAll('button')].find((button) => (
            button.textContent?.includes('Jump to the user message')
        ));
        expect(jumpButton).toBeDefined();
        await act(async () => {
            jumpButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
        expect(jumped).toBe(1);
    });

    test('shows the quote number capsule on editable draft popovers', async () => {
        await act(async () => root.render(
            <I18nProvider>
                <ChatQuoteMarkPopover
                    anchorRect={rect}
                    number={3}
                    comment="Check this"
                    editing={false}
                    onEditingChange={() => undefined}
                    onSave={() => true}
                    onRemove={() => undefined}
                />
            </I18nProvider>,
        ));

        expect(document.querySelector('[data-chat-quote-number="3"]')).not.toBeNull();
        expect(document.querySelector('[aria-label="Edit comment"]')).not.toBeNull();
    });
});
