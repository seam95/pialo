import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createRoot, type Root } from 'react-dom/client';

import type { ComposerEditorHandle } from '../../editor/ComposerEditor';
import { useMobileComposerShell, type MobileComposerShell } from '../useMobileComposerShell';

const emptyHolders = {
    controlsPanelOpen: false,
    attachMenuOpen: false,
    draftPickerOpen: false,
    promptHistorySearchOpen: false,
    isDragging: false,
};

describe('useMobileComposerShell send hold', () => {
    let dom: Window;
    let descriptors: Map<string, PropertyDescriptor | undefined>;
    let root: Root;

    beforeEach(() => {
        dom = new Window({ url: 'http://localhost/' });
        const globals = {
            window: dom,
            document: dom.document,
            navigator: dom.navigator,
            HTMLElement: dom.HTMLElement,
            CustomEvent: dom.CustomEvent,
            MutationObserver: dom.MutationObserver,
            IS_REACT_ACT_ENVIRONMENT: true,
        };
        descriptors = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
        for (const [key, value] of Object.entries(globals)) {
            Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
        }
        dom.matchMedia = (() => ({ matches: false })) as unknown as typeof dom.matchMedia;
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        await dom.happyDOM.close();
        for (const [key, descriptor] of descriptors) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
    });

    const mount = async () => {
        let shell: MobileComposerShell | undefined;
        let expandedInputCalls: boolean[] = [];
        const editor: Pick<ComposerEditorHandle, 'focus' | 'isFocused'> = {
            focus() {},
            isFocused: () => false,
        };
        const editorRef = { current: editor as ComposerEditorHandle };
        const formRef = React.createRef<HTMLFormElement>();
        const Host = () => {
            shell = useMobileComposerShell({
                isMobile: true,
                editorRef,
                formRef,
                setExpandedInput: (next) => { expandedInputCalls.push(next); },
                holders: emptyHolders,
            });
            return <form ref={formRef} data-expanded={String(shell.expanded)} />;
        };
        const container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
        await act(async () => root.render(<Host />));
        return {
            shell: () => shell!,
            expandedInputCalls: () => expandedInputCalls,
            resetCalls: () => { expandedInputCalls = []; },
        };
    };

    test('defers keyboard-intent collapse while send is held and collapses once released', async () => {
        const mounted = await mount();
        await act(async () => {
            mounted.shell().expand();
        });
        expect(mounted.shell().expanded).toBe(true);

        await act(async () => {
            mounted.shell().holdSend(true);
            window.dispatchEvent(new CustomEvent('pialo:keyboard-intent', { detail: { open: false } }));
        });
        expect(mounted.shell().expanded).toBe(true);
        expect(mounted.expandedInputCalls()).toEqual([]);

        await act(async () => {
            mounted.shell().holdSend(false);
            await Promise.resolve();
        });
        expect(mounted.shell().expanded).toBe(false);
        expect(mounted.expandedInputCalls()).toEqual([false]);
    });

    test('cancels the deferred collapse when the editor regains focus before send hold releases', async () => {
        const mounted = await mount();
        await act(async () => {
            mounted.shell().expand();
        });
        expect(mounted.shell().expanded).toBe(true);

        await act(async () => {
            mounted.shell().holdSend(true);
            window.dispatchEvent(new CustomEvent('pialo:keyboard-intent', { detail: { open: false } }));
            mounted.shell().onEditorFocus();
            mounted.shell().holdSend(false);
            await Promise.resolve();
        });
        expect(mounted.shell().expanded).toBe(true);
        expect(mounted.expandedInputCalls()).toEqual([]);
    });
});
