import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { LargeTextPasteGesture } from '../largeTextPaste';
import { useComposerPaste } from './useComposerPaste';

type Dependencies = Parameters<typeof useComposerPaste>[0];

const asDependencies = (value: unknown): Dependencies => {
    // SAFETY: the hook reads these dependency fields only; the doubles stand in for the hooks that own them.
    return value as Dependencies;
};

interface EditorDouble {
    value: string;
    selection: { start: number; end: number };
    getValue: () => string;
    getSelection: () => { start: number; end: number };
    setSelection: (start: number, end?: number) => void;
    replaceRange: (from: number, to: number, text: string, caretStart?: number) => void;
    focus: () => void;
}

type Offer = {
    id: number;
    resolve: (action: 'attach' | 'inline', explicitlyChosen: boolean) => void;
};

const largePaste = 'a'.repeat(3000);

const createEditor = (value: string, selection: { start: number; end: number }): EditorDouble => {
    const editor: EditorDouble = {
        value,
        selection,
        getValue: () => editor.value,
        getSelection: () => editor.selection,
        setSelection: (start, end = start) => { editor.selection = { start, end }; },
        replaceRange: (from, to, text, caretStart) => {
            editor.value = `${editor.value.slice(0, from)}${text}${editor.value.slice(to)}`;
            const caret = caretStart ?? from + text.length;
            editor.selection = { start: caret, end: caret };
        },
        focus: () => {},
    };
    return editor;
};

describe('composer large paste', () => {
    let browser: Window;
    let descriptors: Map<string, PropertyDescriptor | undefined>;
    let offers: Offer[];
    let insertions: { text: string; range?: { start: number; end: number } }[];
    let editor: EditorDouble;

    const renderHook = async (behavior: 'ask' | 'attach' | 'inline') => {
        const gesture = new LargeTextPasteGesture();
        // SAFETY: the hook result is assigned during the render below, before the accessor runs.
        const pasteRef = { current: null as ReturnType<typeof useComposerPaste> | null };
        const dependencies = asDependencies({
            sessionScope: {
                inputMode: 'normal',
                isBtwActive: false,
                currentSessionId: 'ses_1',
                newSessionDraftOpen: false,
                addAttachedFile: async () => true,
                chatDraftIdentity: null,
            },
            language: { sessionLinkOrigins: [], resolveSessionLinks: async () => {}, pastedSessionIds: { expect: () => {} } },
            editorState: { composerRef: { current: editor } },
            draftText: {
                composerText: { get: () => editor.value, set: (value: string) => { editor.value = value; } },
                setMessage: () => {},
            },
            largePasteState: {
                largeTextPasteGesture: gesture,
                largeTextPasteOfferIdRef: { current: 0 },
                setLargeTextPasteOffer: (offer: Offer | null) => {
                    if (offer) offers.push(offer);
                },
            },
            attachmentWork: { pendingPastedAttachmentFilenamesRef: { current: new Set<string>() } },
            i18n: { t: (key: string) => key },
            editorActions: {
                updateAutocompleteState: () => {},
                markFileMentionPasteSuppression: () => {},
                insertTextAtSelection: (text: string, _source: string, range?: { start: number; end: number }) => {
                    insertions.push({ text, range });
                    editor.replaceRange(
                        range?.start ?? editor.selection.start,
                        range?.end ?? editor.selection.end,
                        text,
                    );
                },
            },
            preferences: { largeTextPasteBehavior: behavior },
            largePasteScope: {
                readLargeTextPasteSnapshot: () => ({ value: editor.value, selection: editor.selection, scope: 'ses_1' }),
            },
            fileIntake: { attachFilesWithCitation: async () => {} },
            mobileShell: { mobileShell: { expand: () => {} } },
        });

        const HookHost = () => {
            pasteRef.current = useComposerPaste(dependencies);
            return null;
        };
        const hookRoot = createRoot(document.createElement('div'));
        await act(async () => hookRoot.render(<HookHost />));
        return {
            paste: () => pasteRef.current!,
            unmount: async () => { await act(async () => hookRoot.unmount()); },
        };
    };

    const pasteEvent = (text: string) => {
        const clipboardData = new browser.DataTransfer();
        clipboardData.setData('text/plain', text);
        return new browser.ClipboardEvent('paste', { clipboardData });
    };

    const callHandlePaste = async (
        handle: (event: ClipboardEvent) => Promise<void>,
        event: unknown,
    ) => {
        // SAFETY: happy-dom's ClipboardEvent is the clipboard the hook reads in a browser; only its class identity differs.
        await handle(event as ClipboardEvent);
    };

    beforeEach(() => {
        browser = new Window();
        const globals = {
            window: browser, document: browser.document, navigator: browser.navigator,
            HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
            IS_REACT_ACT_ENVIRONMENT: true,
        };
        descriptors = new Map(Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
        for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
        offers = [];
        insertions = [];
        editor = createEditor('prefix: ', { start: 8, end: 8 });
    });

    afterEach(() => {
        browser.close();
        for (const [name, descriptor] of descriptors) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else Reflect.deleteProperty(globalThis, name);
        }
    });

    test('attaching a large paste puts the citation where the paste happened, not where focus went', async () => {
        const hook = await renderHook('ask');
        await act(async () => callHandlePaste(hook.paste().handlePaste, pasteEvent(largePaste)));
        expect(offers).toHaveLength(1);

        editor.selection = { start: 0, end: 0 };
        await act(async () => offers[0].resolve('attach', true));

        expect(insertions).toHaveLength(1);
        expect(insertions[0].range).toEqual({ start: 8, end: 8 });
        expect(editor.value.startsWith('prefix: [')).toBe(true);
        await hook.unmount();
    });

    test('keeping the text inline inserts it at the paste point as well', async () => {
        const hook = await renderHook('ask');
        await act(async () => callHandlePaste(hook.paste().handlePaste, pasteEvent(largePaste)));

        editor.selection = { start: 0, end: 0 };
        await act(async () => offers[0].resolve('inline', true));

        expect(insertions).toHaveLength(1);
        expect(insertions[0].range).toEqual({ start: 8, end: 8 });
        expect(insertions[0].text).toBe(largePaste);
        await hook.unmount();
    });

    test('clamps out-of-range selection bounds before attaching large text', async () => {
        editor = createEditor('hi', { start: 50, end: 80 });
        const hook = await renderHook('attach');
        await act(async () => callHandlePaste(hook.paste().handlePaste, pasteEvent(largePaste)));

        expect(insertions).toHaveLength(1);
        expect(insertions[0].range).toEqual({ start: 2, end: 2 });
        expect(editor.value.startsWith('hi [')).toBe(true);
        await hook.unmount();

        insertions = [];
        editor = createEditor('hi', { start: 50, end: 80 });
        const askHook = await renderHook('ask');
        await act(async () => callHandlePaste(askHook.paste().handlePaste, pasteEvent(largePaste)));
        expect(offers).toHaveLength(1);
        await act(async () => offers[0].resolve('attach', true));
        expect(insertions[0].range).toEqual({ start: 2, end: 2 });
        await askHook.unmount();
    });
});
