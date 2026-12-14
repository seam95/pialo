import { describe, expect, mock, test } from 'bun:test';
import { ChangeSet } from '@codemirror/state';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { useComposerEditorActions } from './useComposerEditorActions';

type Dependencies = Parameters<typeof useComposerEditorActions>[0];
type Actions = ReturnType<typeof useComposerEditorActions>;

// SAFETY: the hook reads only these dependency fields; the doubles stand in for the hooks that own them.
const asDependencies = <Value extends object>(value: Value): Dependencies => value as Dependencies;

const createDependencies = () => {
    const setMessage = mock(() => {});
    const modes: string[] = [];
    const setInputMode = mock((mode: string) => {
        modes.push(mode);
    });
    const composerValues: string[] = [];
    const composerSet = mock((value: string) => {
        composerValues.push(value);
    });
    const closeAutocomplete = mock(() => {});
    const deps = {
        preferences: { isMobile: false, largeTextPasteBehavior: 'inline-double-paste' },
        expansion: { isComposerExpanded: false },
        largePasteScope: { getLargeTextPasteScope: () => 'scope' },
        autocompleteState: {
            openAutocomplete: null,
            autocompleteQuery: '',
            mentionCompletion: {
                clear() {},
                applyChange() {},
                isCompleted: () => false,
            },
            setOpenAutocomplete: mock(() => {}),
            setAutocompleteQuery: mock(() => {}),
            setAutocompleteInline: mock(() => {}),
            completingMentionRef: { current: null },
            closeAutocomplete,
        },
        draftText: {
            composerText: { get: () => '', set: composerSet },
            setMessage,
            setInputMode,
        },
        editorState: { composerRef: { current: null } },
        dropState: {
            dropZoneRef: { current: null },
            suppressNextFileMentionPasteRef: { current: false },
            suppressNextFileMentionPasteTimeoutRef: { current: null },
        },
        column: { columnPinned: true },
        i18n: { t: (key: string) => key },
        largePasteState: { largeTextPasteGesture: { change() {} } },
        sessionScope: {
            clearAbortPrompt() {},
            isBtwActive: false,
            btwSessionId: null,
            currentSessionId: null,
            abortCurrentOperation: async () => null,
            pickSessionAgent() {},
            inputMode: 'normal' as const,
        },
        sessionLifecycle: { handleOpenMobilePanel() {} },
        selection: {
            currentProviderId: null,
            currentModelId: null,
            agents: [],
            currentAgentName: null,
            setAgent() {},
        },
        language: { pastedSessionIds: { applyChange: () => null }, linkPastedSessionId() {} },
    };
    return {
        deps: asDependencies(deps),
        modes,
        composerValues,
        setMessage,
        setInputMode,
        composerSet,
        closeAutocomplete,
    };
};

const mountActions = (deps: Dependencies): Actions => {
    let mounted: Actions | null = null;
    const Probe = () => {
        mounted = useComposerEditorActions(deps);
        return null;
    };
    renderToStaticMarkup(React.createElement(Probe));
    if (!mounted) throw new Error('Composer editor actions did not mount');
    return mounted;
};

describe('composer editor actions stop', () => {
    // Stop already puts the queued messages back as queue rows, with their files and context.
    // Writing them into the draft as well sent them twice when the user sent again.
    test('Stop leaves the restored queue rows out of the draft', () => {
        const { deps, setMessage } = createDependencies();
        deps.sessionScope.abortCurrentOperation = async () => ({ steering: [], followUp: [{ text: 'still queued' }] });
        const actions = mountActions(deps);
        actions.handleAbort();
        expect(setMessage).not.toHaveBeenCalled();
    });
});

describe('composer editor actions shell trigger', () => {
    test('a leading ! stays in the normal message draft', () => {
        const { deps, modes, composerValues, setMessage, closeAutocomplete } = createDependencies();
        const actions = mountActions(deps);
        actions.handleComposerChange({
            value: '!ls',
            settledValue: '!ls',
            selection: { start: 3, end: 3 },
            changes: ChangeSet.empty(3),
            fromPaste: false,
            insertedText: '',
            fromValueProp: false,
        });
        expect(modes).toEqual([]);
        expect(closeAutocomplete).not.toHaveBeenCalled();
        expect(setMessage).not.toHaveBeenCalled();
        expect(composerValues).toEqual(['!ls']);
    });

    test('ordinary text keeps the existing change path', () => {
        const { deps, composerValues } = createDependencies();
        const actions = mountActions(deps);
        actions.handleComposerChange({
            value: 'hello',
            settledValue: 'hello',
            selection: { start: 5, end: 5 },
            changes: ChangeSet.empty(5),
            fromPaste: false,
            insertedText: '',
            fromValueProp: false,
        });
        expect(composerValues).toEqual(['hello']);
    });

    test('insertTextAtSelection passes normalized caret position past replaced CRLF range', () => {
        const { deps } = createDependencies();
        const calls: Array<{
            from: number;
            to: number;
            text: string;
            caretStart?: number;
            caretEnd?: number;
        }> = [];
        let value = 'prefix [pasted-1.txt] suffix';
        let selection = { start: 21, end: 21 };
        // SAFETY: insertTextAtSelection reads getSelection, getValue, and replaceRange on ComposerEditorHandle.
        deps.editorState.composerRef.current = {
            getValue: () => value,
            getSelection: () => selection,
            replaceRange: (from: number, to: number, text: string, caretStart?: number, caretEnd = caretStart) => {
                calls.push({ from, to, text, caretStart, caretEnd });
                value = value.slice(0, from) + text + value.slice(to);
                const end = caretStart ?? from + text.length;
                selection = { start: end, end };
            },
            insertText: () => {},
        } as never;

        const actions = mountActions(deps);
        actions.insertTextAtSelection('a\r\nb\rc', 'paste', { start: 7, end: 21 });

        expect(calls).toEqual([{ from: 7, to: 21, text: 'a\r\nb\rc', caretStart: 12, caretEnd: 12 }]);
        expect(selection).toEqual({ start: 12, end: 12 });
    });
});
