import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { ComposerEditor, type ComposerChange, type ComposerEditorHandle, type PendingInput } from '../ComposerEditor';
import { createComposerEditorViewStore, type ComposerEditorViewStore } from '../viewStore';

type EditorDom = {
    browser: Window;
    root: ReturnType<typeof createRoot>;
    host: HTMLDivElement;
    editor: React.RefObject<ComposerEditorHandle | null>;
    changes: ComposerChange[];
    render: (value: string, valueRevision: number, historyResetKey?: string) => Promise<void>;
};

const withEditorDom = async (run: (dom: EditorDom) => Promise<void>, viewStore?: ComposerEditorViewStore) => {
    const browser = new Window();
    const globals = {
        window: browser,
        Window: browser.Window,
        document: browser.document,
        navigator: browser.navigator,
        HTMLElement: browser.HTMLElement,
        Element: browser.Element,
        Node: browser.Node,
        MutationObserver: browser.MutationObserver,
        ResizeObserver: browser.ResizeObserver,
        CompositionEvent: browser.CompositionEvent,
        InputEvent: browser.InputEvent,
        requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
        cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
        getComputedStyle: browser.getComputedStyle.bind(browser),
        IS_REACT_ACT_ENVIRONMENT: true,
    };
    const descriptors = new Map(Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const changes: ComposerChange[] = [];
    const editor = React.createRef<ComposerEditorHandle>();
    const languageContext = {
        inputMode: 'normal' as const,
        confirmedMentions: new Set<string>(),
        knownSlashNames: new Set<string>(),
        attachmentFilenames: [],
    };
    const render = (value: string, valueRevision: number, historyResetKey = 'ses_1') => act(async () => root.render(
        React.createElement(ComposerEditor, {
            ref: editor,
            value,
            valueRevision,
            historyResetKey,
            languageContext,
            viewStore,
            onChange: (change) => { changes.push(change); },
        }),
    ));
    try {
        await run({ browser, root, host, editor, changes, render });
    } finally {
        await act(async () => root.unmount());
        viewStore?.view?.destroy();
        browser.close();
        for (const [name, descriptor] of descriptors) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else Reflect.deleteProperty(globalThis, name);
        }
    }
};

describe('composer value writeback composition guard', () => {
    test('holds a value the app sets during composition, writes it after composition ends, and clears undo history on draft switch', () => withEditorDom(async ({ browser, host, editor, changes, render }) => {
        await render('draft', 0, 'ses_1');
        await render('draft', 1, 'ses_1');
        expect(changes).toEqual([]);
        const content = host.querySelector<HTMLElement>('.cm-content');
        if (!content) throw new Error('Composer not mounted');
        const view = EditorView.findFromDOM(content);
        if (!view) throw new Error('Composer view not found');
        await act(async () => content.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
        expect(view.compositionStarted).toBe(true);
        await render('stale echo', 1, 'ses_1');
        await render('draft\n\nrestored', 2, 'ses_1');
        expect(view.state.doc.toString()).toBe('draft');
        expect(editor.current?.getSettledValue()).toBe('draft\n\nrestored');
        expect(changes).toEqual([]);
        await act(async () => view.dispatch({ changes: { from: 5, insert: 'ed' }, userEvent: 'input.type.compose' }));
        expect(editor.current?.getSettledValue()).toBe('drafted\n\nrestored');
        const endComposition = () => act(async () => {
            content.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
            await browser.happyDOM.waitUntilComplete();
        });
        await endComposition();
        expect(view.state.doc.toString()).toBe('drafted\n\nrestored');
        expect(changes.at(-1)).toMatchObject({ value: 'drafted\n\nrestored', fromValueProp: true });

        await act(async () => content.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
        await render('other draft', 3, 'ses_2');
        await act(async () => view.dispatch({ changes: { from: view.state.doc.length, insert: ' typed' }, userEvent: 'input.type.compose' }));
        await endComposition();
        expect(view.state.doc.toString()).toBe('other draft');
        await act(async () => { undo(view); });
        expect(view.state.doc.toString()).toBe('other draft');
        await render('replacement', 4, 'ses_2');
        expect(view.state.doc.toString()).toBe('replacement');
        expect(changes.at(-1)).toMatchObject({ value: 'replacement', fromValueProp: true });
    }));

    test('waitForPendingInput waits for the frame that reads delayed DOM input', () => withEditorDom(async ({ browser, host, editor, render }) => {
        await render('draft', 0);
        const content = host.querySelector<HTMLElement>('.cm-content');
        const view = content && EditorView.findFromDOM(content);
        if (!content || !view) throw new Error('Composer not mounted');
        const observer = 'observer' in view ? view.observer : null;
        if (!(observer instanceof Object) || !('flushSoon' in observer) || !(observer.flushSoon instanceof Function)) {
            throw new Error('CodeMirror no longer holds a DOM read with flushSoon');
        }
        observer.flushSoon();
        content.querySelector('.cm-line')!.textContent = 'draft!';
        content.dispatchEvent(new InputEvent('input', { bubbles: true }));
        let input: PendingInput | null = null;
        void editor.current?.waitForPendingInput().then((value) => { input = value; });
        const microtasks = async () => { for (let tick = 0; tick < 5; tick += 1) await Promise.resolve(); };
        view.coordsAtPos(0);
        await microtasks();
        expect(input).toBeNull();
        expect(view.state.doc.toString()).toBe('draft');
        await act(async () => browser.happyDOM.waitUntilComplete());
        expect(input).toBe('read');
        expect(view.state.doc.toString()).toBe('draft!');
    }));

    test('waitForPendingInput resolves gone when a kept editor unmounts first', async () => {
        const keptViews = createComposerEditorViewStore();
        await withEditorDom(async ({ browser, root, host, editor, render }) => {
            await render('draft', 0);
            await act(async () => root.render(null));
            await render('draft', 0);
            let input: PendingInput | null = null;
            act(() => {
                host.querySelector<HTMLElement>('.cm-content')?.dispatchEvent(new InputEvent('input', { bubbles: true }));
                void editor.current?.waitForPendingInput().then((value) => { input = value; });
                root.render(null);
            });
            keptViews.view?.destroy();
            await browser.happyDOM.waitUntilComplete();
            expect(input).toBe('gone');
        }, keptViews);
    });
});
