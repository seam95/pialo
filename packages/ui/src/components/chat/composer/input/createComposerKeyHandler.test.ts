import { describe, expect, mock, test } from 'bun:test';
import { createComposerKeyHandler } from './createComposerKeyHandler';

type Dependencies = Parameters<typeof createComposerKeyHandler>[0];

// SAFETY: bun tests cannot construct a full KeyboardEvent; the handler reads only the fields the double sets.
const asKeyboardEvent = <Value extends object>(event: Value): KeyboardEvent => event as KeyboardEvent;

// SAFETY: the handler reads only these dependency fields; the doubles stand in for the hooks that own them.
const asDependencies = <Value extends object>(value: Value): Dependencies => value as Dependencies;

const keyEvent = (key: string, modifiers: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }> = {}) => asKeyboardEvent({
    key,
    isComposing: false,
    keyCode: 0,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...modifiers,
    preventDefault: mock(() => {}),
    stopPropagation: mock(() => {}),
});

const createDependencies = (overrides: {
    inputMode?: 'normal' | 'shell';
    isBtwActive?: boolean;
    sessionPhase?: 'idle' | 'busy' | 'retry';
    followUpBehavior?: 'steer' | 'queue';
    currentSessionId?: string | null;
    hasContent?: boolean;
    messageQueueTarget?: { sessionId: string } | null;
} = {}) => {
    const modes: string[] = [];
    const setInputMode = mock((mode: string) => {
        modes.push(mode);
    });
    const composerSet = mock(() => {});
    const submitCalls: unknown[] = [];
    const handleSubmit = mock((options?: unknown) => { submitCalls.push(options); });
    const queueCalls: unknown[] = [];
    const handleQueueMessage = mock(async (options?: unknown) => { queueCalls.push(options); });
    const deps = {
        largePasteState: { largeTextPasteGesture: { invalidate() {}, keyDown() {} } },
        editorState: {
            composerRef: {
                current: {
                    getSelection: () => ({ start: 0, end: 0 }),
                    getValue: () => '',
                    insertText() {},
                    replaceRange() {},
                },
            },
        },
        draftText: { setInputMode, composerText: { get: () => '', set: composerSet } },
        autocompleteState: {
            closeAutocomplete: mock(() => {}),
            openAutocomplete: null,
            commandRef: { current: null },
            mentionRef: { current: null },
            emojiRef: { current: null },
        },
        preferences: {
            largeTextPasteBehavior: 'inline-double-paste',
            cycleAgentShortcut: '',
            isMobile: false,
            enterToSend: true,
            enterToSendConfigured: true,
            mobileReturnKeySends: false,
        },
        expansion: { isDesktopExpanded: false, setExpandedInput() {} },
        mobileActions: { handlePromptHistoryShortcut: () => false },
        sessionScope: {
            isBtwActive: overrides.isBtwActive ?? false,
            inputMode: overrides.inputMode ?? 'normal',
            currentSessionId: overrides.currentSessionId ?? null,
            attachedFiles: [],
        },
        sessionLifecycle: { handleExitBtw() {}, sessionPhase: overrides.sessionPhase ?? 'idle' },
        editorActions: { handleCycleAgent() {} },
        queueState: {
            queuedMessages: [],
            followUpBehavior: overrides.followUpBehavior ?? 'queue',
            messageQueueTarget: overrides.messageQueueTarget === undefined
                ? (overrides.currentSessionId ? { sessionId: overrides.currentSessionId } : null)
                : overrides.messageQueueTarget,
        },
        queueActions: { handleQueuedMessageEdit() {}, handleQueueMessage },
        draftHistory: { messageHistory: { older: () => null, newer: () => null }, applyHistoryValue() {}, canBrowsePrompts: () => false },
        sendAvailability: { pendingFirstSend: false, getCurrentInputSnapshot: () => ({ hasContent: overrides.hasContent ?? false }) },
        submission: { handleSubmit },
    };
    return {
        deps: asDependencies(deps),
        modes,
        setInputMode,
        composerSet,
        handleSubmit,
        submitCalls,
        queueCalls,
        handleQueueMessage,
    };
};

describe('composer key handler shell trigger', () => {
    test('typing ! at the start stays ordinary text', () => {
        const { deps, setInputMode } = createDependencies();
        const { handleKeyDown } = createComposerKeyHandler(deps);
        const event = keyEvent('!');
        handleKeyDown(event);
        expect(setInputMode).not.toHaveBeenCalled();
        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(event.stopPropagation).not.toHaveBeenCalled();
    });

    test('a restored shell draft can still leave shell mode with Escape', () => {
        const { deps, modes } = createDependencies({ inputMode: 'shell' });
        const { handleKeyDown } = createComposerKeyHandler(deps);
        const event = keyEvent('Escape');
        handleKeyDown(event);
        expect(modes).toEqual(['normal']);
        expect(event.preventDefault).toHaveBeenCalled();
    });

    test('Enter still submits through the existing policy', () => {
        const { deps, handleSubmit } = createDependencies();
        const { handleKeyDown } = createComposerKeyHandler(deps);
        const event = keyEvent('Enter');
        handleKeyDown(event);
        expect(handleSubmit).toHaveBeenCalled();
        expect(event.preventDefault).toHaveBeenCalled();
    });
});

describe('composer key handler while the session runs', () => {
    const running = { sessionPhase: 'busy' as const, currentSessionId: 'ses_1', hasContent: true };

    test('Enter steers a running session instead of starting a prompt', () => {
        const { deps, submitCalls } = createDependencies({ ...running, followUpBehavior: 'steer' });
        const { handleKeyDown } = createComposerKeyHandler(deps);
        handleKeyDown(keyEvent('Enter'));
        expect(submitCalls).toEqual([{ delivery: 'steer' }]);
    });

    test('Cmd/Ctrl+Enter skips the queue and steers a running session', () => {
        for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
            const { deps, submitCalls, queueCalls } = createDependencies(running);
            const { handleKeyDown } = createComposerKeyHandler(deps);
            handleKeyDown(keyEvent('Enter', modifier));
            expect(submitCalls).toEqual([{ delivery: 'steer' }]);
            expect(queueCalls).toHaveLength(0);
        }
    });

    test('plain Enter still queues when follow-ups queue', () => {
        const { deps, submitCalls, queueCalls } = createDependencies(running);
        const { handleKeyDown } = createComposerKeyHandler(deps);
        handleKeyDown(keyEvent('Enter'));
        expect(queueCalls).toHaveLength(1);
        expect(submitCalls).toHaveLength(0);
    });

    // A btw fork is a live session, so a plain prompt while it runs is rejected by the host.
    // The composer must steer or queue it like any other running session.
    test('a btw fork steers and queues like the main session', () => {
        for (const followUpBehavior of ['steer', 'queue'] as const) {
            const { deps, submitCalls, queueCalls } = createDependencies({
                ...running, followUpBehavior, isBtwActive: true, currentSessionId: 'ses_parent',
                messageQueueTarget: { sessionId: 'ses_fork' },
            });
            const { handleKeyDown } = createComposerKeyHandler(deps);
            handleKeyDown(keyEvent('Enter'));
            if (followUpBehavior === 'steer') {
                expect(submitCalls).toEqual([{ delivery: 'steer' }]);
                expect(queueCalls).toHaveLength(0);
            } else {
                expect(queueCalls).toHaveLength(1);
                expect(submitCalls).toHaveLength(0);
            }
        }
    });

    // Before the first question creates the fork there is no session to queue for,
    // so Enter must still submit and let the submission path create the fork.
    test('a btw draft without a fork still submits plainly', () => {
        const { deps, submitCalls, queueCalls } = createDependencies({
            ...running, isBtwActive: true, currentSessionId: 'ses_parent', messageQueueTarget: null,
        });
        const { handleKeyDown } = createComposerKeyHandler(deps);
        handleKeyDown(keyEvent('Enter'));
        expect(submitCalls).toEqual([undefined]);
        expect(queueCalls).toHaveLength(0);
    });

    test('protects drafts and inline comments from ArrowUp and ArrowDown history recall', () => {
        const older = mock(() => ({ text: 'old', attachments: [] }));
        const newer = mock(() => ({ text: 'new', attachments: [] }));
        const applyHistoryValue = mock(() => {});
        const { deps } = createDependencies();
        Object.assign(deps.draftHistory, {
            messageHistory: { older, newer },
            applyHistoryValue,
            canBrowsePrompts: () => false,
        });
        const { handleKeyDown } = createComposerKeyHandler(deps);
        const up = keyEvent('ArrowUp');
        const down = keyEvent('ArrowDown');
        handleKeyDown(up);
        handleKeyDown(down);
        expect(older).not.toHaveBeenCalled();
        expect(newer).not.toHaveBeenCalled();
        expect(up.preventDefault).not.toHaveBeenCalled();
        expect(down.preventDefault).not.toHaveBeenCalled();
    });

    test('recalls history when browsing is allowed in normal mode', () => {
        const applied: unknown[] = [];
        const older = mock(() => ({ text: 'old', attachments: [] }));
        const applyHistoryValue = mock((value: { text: string; attachments: readonly string[] }, edge: string) => { applied.push([value, edge]); });
        const { deps } = createDependencies();
        Object.assign(deps.draftHistory, {
            messageHistory: { older, newer: () => null },
            applyHistoryValue,
            canBrowsePrompts: () => true,
        });
        const { handleKeyDown } = createComposerKeyHandler(deps);
        const up = keyEvent('ArrowUp');
        handleKeyDown(up);
        expect(older).toHaveBeenCalledTimes(1);
        expect(applied).toEqual([[{ text: 'old', attachments: [] }, 'start']]);
        expect(up.preventDefault).toHaveBeenCalledTimes(1);
    });

    test('ArrowUp skips queued compact actions when picking the last editable queued message', () => {
        const edited: string[] = [];
        const { deps } = createDependencies({ currentSessionId: 'ses_1' });
        Object.assign(deps.queueState, {
            queuedMessages: [
                { id: 'q-text', content: 'next prompt', text: 'next prompt', createdAt: 1 },
                { id: 'q-compact', content: '/compact', text: '', action: 'compact', createdAt: 2 },
            ],
        });
        Object.assign(deps.queueActions, { handleQueuedMessageEdit: (id: string) => { edited.push(id); } });
        Object.assign(deps.draftHistory, { canBrowsePrompts: () => true });
        const { handleKeyDown } = createComposerKeyHandler(deps);
        handleKeyDown(keyEvent('ArrowUp'));
        expect(edited).toEqual(['q-text']);
    });
});
