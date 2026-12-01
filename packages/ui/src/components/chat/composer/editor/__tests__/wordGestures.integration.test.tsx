import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { keymap } from '@codemirror/view';
import type { Command } from '@codemirror/view';
import { createComposerEditorViewStore, type ComposerEditorViewStore } from '../viewStore';
import { ComposerEditor } from '../ComposerEditor';
import { deleteWordUnitBackward, moveWordUnitBackward } from '../wordBoundaries';
import type { ComposerLanguageContext } from '../../language/tokenize';

const languageContext: ComposerLanguageContext = {
    inputMode: 'normal', confirmedMentions: new Set(), knownSlashNames: new Set(), attachmentFilenames: [],
};

describe('word gestures in the composer editor', () => {
    let browser: Window;
    let root: Root;
    let host: HTMLDivElement;
    let descriptors: Map<string, PropertyDescriptor | undefined>;
    let store: ComposerEditorViewStore;

    const render = (value: string) => act(async () => root.render(
        <ComposerEditor value={value} viewStore={store} languageContext={languageContext} onChange={() => {}} />,
    ));

    const bindingOf = (command: Command) => {
        const view = store.view;
        if (!view) throw new Error('the composer editor is not mounted');
        const binding = view.state.facet(keymap)
            .flat()
            .find((candidate) => {
                const runs: readonly (Command | undefined)[] = Array.isArray(candidate.run)
                    ? candidate.run
                    : [candidate.run];
                return runs.includes(command);
            });
        if (!binding) throw new Error('the command is not bound to a key');
        return binding;
    };

    interface PressedKey {
        key: string;
        altKey?: boolean;
        ctrlKey?: boolean;
        metaKey?: boolean;
        shiftKey?: boolean;
    }

    const keyInit = (name: string): PressedKey => ({
        key: name.split('-').at(-1) ?? name,
        altKey: name.includes('Alt'),
        ctrlKey: name.includes('Ctrl'),
        metaKey: name.includes('Meta'),
        shiftKey: name.includes('Shift'),
    });

    const pressKey = (init: PressedKey) => act(async () => {
        const content = browser.document.querySelector('.cm-content');
        if (!content) throw new Error('the composer editor is not mounted');
        content.dispatchEvent(new browser.KeyboardEvent('keydown', { bubbles: true, ...init }));
    });

    // CodeMirror fixes the platform when its module loads, which another test file may have preceded.
    const pressBinding = async (command: Command, changed: () => boolean) => {
        const binding = bindingOf(command);
        for (const name of [binding.mac, binding.key]) {
            if (!name) continue;
            await pressKey(keyInit(name));
            if (changed()) return;
        }
    };

    const caret = () => store.view?.state.selection.main.head;
    const text = () => store.view?.state.doc.toString();

    beforeEach(async () => {
        browser = new Window();
        const globals = {
            window: browser, document: browser.document, navigator: browser.navigator,
            Window: browser.Window, HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
            MutationObserver: browser.MutationObserver, ResizeObserver: browser.ResizeObserver,
            requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
            cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
            getComputedStyle: browser.getComputedStyle.bind(browser),
            IS_REACT_ACT_ENVIRONMENT: true,
        };
        descriptors = new Map(Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
        for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
        host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
        store = createComposerEditorViewStore();
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        browser.close();
        for (const [name, descriptor] of descriptors) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else Reflect.deleteProperty(globalThis, name);
        }
    });

    test('the word-back key walks a Chinese run one character at a time', async () => {
        await render('hello世界');
        store.view?.dispatch({ selection: { anchor: 7 } });

        await pressBinding(moveWordUnitBackward, () => caret() !== 7);
        expect(caret()).toBe(6);
        await pressBinding(moveWordUnitBackward, () => caret() !== 6);
        expect(caret()).toBe(5);
    });

    test('the word-back key declines next to latin text so CodeMirror keeps its grouping', async () => {
        await render('hello世界');
        store.view?.dispatch({ selection: { anchor: 5 } });

        expect(store.view && moveWordUnitBackward(store.view)).toBe(false);
        expect(caret()).toBe(5);
    });

    test('the word-delete key removes one Chinese character, not the whole run', async () => {
        await render('hello世界');
        store.view?.dispatch({ selection: { anchor: 7 } });

        await pressBinding(deleteWordUnitBackward, () => text() !== 'hello世界');
        expect(text()).toBe('hello世');
        expect(caret()).toBe(6);
    });
});
