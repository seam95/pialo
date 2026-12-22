import type { useComposerSubmission } from './useComposerSubmission';
import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerSessionLifecycle } from './useComposerSessionLifecycle';
import type { useComposerSendAvailability } from './useComposerSendAvailability';
import type { useComposerQueueState } from './useComposerQueueState';
import type { useComposerQueueActions } from './useComposerQueueActions';
import type { useComposerPreferences } from './useComposerPreferences';
import type { useComposerMobileActions } from './useComposerMobileActions';
import type { useComposerLargePasteState } from './useComposerLargePasteState';
import type { useComposerExpansion } from './useComposerExpansion';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerDraftText } from './useComposerDraftText';
import type { useComposerDraftHistory } from './useComposerDraftHistory';
import type { useComposerAutocompleteState } from './useComposerAutocompleteState';
import { useUIStore } from '@/stores/useUIStore';
import { shouldSubmitEnter } from '../../composer/keyboardPolicy';
import { getDropdownNavigationKey } from '@/components/ui/dropdown-navigation';
import { isIMECompositionEvent } from '@/lib/ime';
import { eventMatchesShortcut, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { getMarkdownAutoPairEdit, getOrderedListContinuationEdit } from '../../composer/text';

type Dependencies = {
    largePasteState: Pick<ReturnType<typeof useComposerLargePasteState>, 'largeTextPasteGesture'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'setInputMode' | 'composerText'>;
    autocompleteState: Pick<ReturnType<typeof useComposerAutocompleteState>, 'openAutocomplete' | 'commandRef' | 'mentionRef' | 'emojiRef'>;
    preferences: Pick<ReturnType<typeof useComposerPreferences>, 'largeTextPasteBehavior' | 'isMobile' | 'enterToSend' | 'enterToSendConfigured' | 'mobileReturnKeySends'>;
    expansion: Pick<ReturnType<typeof useComposerExpansion>, 'isDesktopExpanded' | 'setExpandedInput'>;
    mobileActions: Pick<ReturnType<typeof useComposerMobileActions>, 'handlePromptHistoryShortcut'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'isBtwActive' | 'inputMode' | 'currentSessionId' | 'attachedFiles'>;
    sessionLifecycle: Pick<ReturnType<typeof useComposerSessionLifecycle>, 'handleExitBtw' | 'sessionPhase'>;
    queueState: Pick<ReturnType<typeof useComposerQueueState>, 'queuedMessages' | 'followUpBehavior' | 'messageQueueTarget'>;
    queueActions: Pick<ReturnType<typeof useComposerQueueActions>, 'handleQueuedMessageEdit' | 'handleQueueMessage'>;
    draftHistory: Pick<ReturnType<typeof useComposerDraftHistory>, 'messageHistory' | 'applyHistoryValue' | 'canBrowsePrompts'>;
    sendAvailability: Pick<ReturnType<typeof useComposerSendAvailability>, 'pendingFirstSend' | 'getCurrentInputSnapshot'>;
    submission: Pick<ReturnType<typeof useComposerSubmission>, 'handleSubmit'>;
};

export function createComposerKeyHandler({
    largePasteState, editorState, draftText, autocompleteState, preferences, expansion, mobileActions,
    sessionScope, sessionLifecycle, queueState, queueActions, draftHistory,
    sendAvailability, submission,
}: Dependencies) {
    const { largeTextPasteGesture } = largePasteState;
    const { composerRef } = editorState;
    const { setInputMode, composerText } = draftText;
    const {
        openAutocomplete, commandRef, mentionRef, emojiRef,
    } = autocompleteState;
    const {
        largeTextPasteBehavior, isMobile, enterToSend, enterToSendConfigured,
        mobileReturnKeySends,
    } = preferences;
    const { isDesktopExpanded, setExpandedInput } = expansion;
    const { handlePromptHistoryShortcut } = mobileActions;
    const { isBtwActive, inputMode, currentSessionId, attachedFiles } = sessionScope;
    const { handleExitBtw, sessionPhase } = sessionLifecycle;
    const { queuedMessages, followUpBehavior, messageQueueTarget } = queueState;
    const { handleQueuedMessageEdit, handleQueueMessage } = queueActions;
    const { messageHistory, applyHistoryValue, canBrowsePrompts } = draftHistory;
    const { pendingFirstSend, getCurrentInputSnapshot } = sendAvailability;
    const { handleSubmit } = submission;

    const handleKeyDown = (e: KeyboardEvent) => {
        if (isIMECompositionEvent(e)) {
            largeTextPasteGesture.invalidate();
            return;
        }
        if (largeTextPasteBehavior === 'inline-double-paste') largeTextPasteGesture.keyDown(e);

        const promptHistoryShortcut = getEffectiveShortcutCombo('search_prompt_history', useUIStore.getState().shortcutOverrides);
        if (
            promptHistoryShortcut
            && !promptHistoryShortcut.includes(' ')
            && eventMatchesShortcut(e, promptHistoryShortcut)
            && handlePromptHistoryShortcut(e)
        ) {
            e.preventDefault();
            e.stopPropagation();
            return;
        }

        if (inputMode === 'shell' && e.key === 'Escape') {
            e.preventDefault();
            setInputMode('normal');
            return;
        }

        const message = composerText.get();
        if (inputMode === 'shell' && e.key === 'Backspace' && message.length === 0) {
            e.preventDefault();
            setInputMode('normal');
            return;
        }

        const autocomplete = openAutocomplete === 'command' ? commandRef.current
                    : openAutocomplete === 'mention' ? mentionRef.current
                        : openAutocomplete === 'emoji' && emojiRef.current?.hasResults?.() ? emojiRef.current
                            : null;
        const autocompleteKey = getDropdownNavigationKey(e) ?? e.key;
        if (autocomplete && (autocompleteKey === 'Enter' || autocompleteKey === 'ArrowUp' || autocompleteKey === 'ArrowDown' || autocompleteKey === 'Escape' || autocompleteKey === 'Tab')) {
            e.preventDefault();
            e.stopPropagation();
            autocomplete.handleKeyDown(autocompleteKey);
            return;
        }

        if (e.key === 'Enter' && e.altKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            composerRef.current?.insertText('\n');
            return;
        }

        if (isBtwActive && currentSessionId && e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            handleExitBtw();
            return;
        }

        if (isDesktopExpanded && e.key === 'Escape') {
            e.preventDefault();
            setExpandedInput(false);
            return;
        }

        const isAnyAutocompleteOpen = openAutocomplete !== null;

        if (inputMode === 'normal' && !isAnyAutocompleteOpen && !e.metaKey && !e.ctrlKey && !e.altKey) {
            const ta = composerRef.current;
            const selStart = ta?.getSelection().start ?? -1;
            const selEnd = ta?.getSelection().end ?? -1;

            if (ta && selStart >= 0) {
                const listEdit = e.key === 'Enter' && e.shiftKey
                    ? getOrderedListContinuationEdit(message, selStart, selEnd)
                    : null;
                if (listEdit) {
                    e.preventDefault();
                    ta.replaceRange(
                        listEdit.from,
                        listEdit.to,
                        listEdit.insert,
                        listEdit.selectionStart,
                        listEdit.selectionEnd,
                    );
                    return;
                }

                const edit = getMarkdownAutoPairEdit(message, e.key, selStart, selEnd);
                if (edit) {
                    e.preventDefault();
                    ta.replaceRange(
                        edit.from,
                        edit.to,
                        edit.insert,
                        edit.selectionStart,
                        edit.selectionEnd,
                    );
                    return;
                }
            }
        }

        if (!isAnyAutocompleteOpen && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            const older = e.key === 'ArrowUp';
            const selection = composerRef.current?.getSelection();
            if (inputMode === 'normal') {
                if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !canBrowsePrompts()) return;
                if (selection && (selection.start !== selection.end || (selection.start !== 0 && selection.start !== message.length))) return;
            } else {
                const boundary = older ? 0 : message.length;
                if (message.length && (selection?.start !== boundary || selection.end !== boundary)) return;
            }
            e.preventDefault();
            const lastQueued = [...queuedMessages].reverse().find((queued) => !queued.scheduledTask && !queued.action);
            if (older && inputMode === 'normal' && lastQueued && message.length === 0 && attachedFiles.length === 0) {
                handleQueuedMessageEdit(lastQueued.id);
                return;
            }
            const current = { text: message, attachments: attachedFiles };
            const recalled = older ? messageHistory.older(current) : messageHistory.newer(current);
            if (recalled !== null) {
                applyHistoryValue(recalled, older ? 'start' : 'end');
            }
            return;
        }

        const isCtrlEnter = e.ctrlKey || e.metaKey;
        if (e.key === 'Enter' && shouldSubmitEnter({
            isMobile,
            isDesktopExpanded,
            enterToSend,
            enterToSendConfigured,
            returnKeySends: mobileReturnKeySends,
            shiftKey: e.shiftKey,
            ctrlKey: e.ctrlKey,
            metaKey: e.metaKey,
            altKey: e.altKey,
        })) {
            e.preventDefault();
            if (pendingFirstSend) return;


            const canQueue = inputMode === 'normal' && messageQueueTarget !== null && getCurrentInputSnapshot().hasContent && sessionPhase !== 'idle';

            if (!canQueue) {
                handleSubmit();
            } else if (isCtrlEnter || followUpBehavior === 'steer') {
                handleSubmit({ delivery: 'steer' });
            } else {
                void handleQueueMessage();
            }
        }
    };

    return {
        handleKeyDown,
    };
}
