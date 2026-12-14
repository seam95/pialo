import type { useI18n } from '@/lib/i18n';
import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerSessionLifecycle } from './useComposerSessionLifecycle';
import type { useComposerPreferences } from './useComposerPreferences';
import type { useComposerLargePasteState } from './useComposerLargePasteState';
import type { useComposerLargePasteScope } from './useComposerLargePasteScope';
import type { useComposerLanguage } from './useComposerLanguage';
import type { useComposerExpansion } from './useComposerExpansion';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerDropState } from './useComposerDropState';
import type { useComposerDraftText } from './useComposerDraftText';
import type { useComposerAutocompleteState } from './useComposerAutocompleteState';
import React from 'react';
import { cycleThinkingVariant } from '@/lib/cycleThinkingVariant';
import type { FileMentionAutocompleteInputSource } from '../../fileMentionAutocompleteState';
import { resolveAutocompleteTrigger } from '../../composer/language/triggers';
import { type ComposerChange } from '../../composer/editor/ComposerEditor';
import { useComposerHeightLimit } from '../../composer/editor/useComposerHeightLimit';
import { useAutocompletePosition } from '../../composer/state/useAutocompletePosition';
import { usePlaceholderFitsOneLine } from '../../composer/ui/usePlaceholderFitsOneLine';
import { MAX_MOBILE_COMPOSER_LINES, MAX_VISIBLE_COMPOSER_LINES, MOBILE_COMPOSER_BOUND_GAP_PX } from './composerInputLimits';
import { continuesSessionMention } from './composerMentionTokens';

type Dependencies = {
    preferences: Pick<ReturnType<typeof useComposerPreferences>, 'isMobile' | 'largeTextPasteBehavior'>;
    expansion: Pick<ReturnType<typeof useComposerExpansion>, 'isComposerExpanded'>;
    largePasteScope: Pick<ReturnType<typeof useComposerLargePasteScope>, 'getLargeTextPasteScope'>;
    autocompleteState: Pick<ReturnType<typeof useComposerAutocompleteState>, 'openAutocomplete' | 'autocompleteQuery' | 'mentionCompletion' | 'setOpenAutocomplete' | 'setAutocompleteQuery' | 'setAutocompleteInline' | 'completingMentionRef' | 'closeAutocomplete'>;
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'composerText' | 'setMessage'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    dropState: Pick<ReturnType<typeof useComposerDropState>, 'dropZoneRef' | 'suppressNextFileMentionPasteRef' | 'suppressNextFileMentionPasteTimeoutRef'>;
    i18n: Pick<ReturnType<typeof useI18n>, 't'>;
    largePasteState: Pick<ReturnType<typeof useComposerLargePasteState>, 'largeTextPasteGesture'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'clearAbortPrompt' | 'isBtwActive' | 'btwSessionId' | 'currentSessionId' | 'abortCurrentOperation' | 'inputMode'>;
    sessionLifecycle: Pick<ReturnType<typeof useComposerSessionLifecycle>, 'handleOpenMobilePanel'>;
    language: Pick<ReturnType<typeof useComposerLanguage>, 'pastedSessionIds' | 'linkPastedSessionId'>;
};

export function useComposerEditorActions({
    preferences, expansion, largePasteScope, autocompleteState, draftText, editorState, dropState,
    i18n, largePasteState, sessionScope, sessionLifecycle, language,
}: Dependencies) {
    const { isMobile, largeTextPasteBehavior } = preferences;
    const { isComposerExpanded } = expansion;
    const { getLargeTextPasteScope } = largePasteScope;
    const {
        openAutocomplete, autocompleteQuery, mentionCompletion, setOpenAutocomplete,
        setAutocompleteQuery, setAutocompleteInline, completingMentionRef, closeAutocomplete,
    } = autocompleteState;
    const { composerText, setMessage } = draftText;
    const { composerRef } = editorState;
    const {
        dropZoneRef, suppressNextFileMentionPasteRef,
        suppressNextFileMentionPasteTimeoutRef,
    } = dropState;
    const { t } = i18n;
    const { largeTextPasteGesture } = largePasteState;
    const {
        clearAbortPrompt, isBtwActive, btwSessionId, currentSessionId, abortCurrentOperation,
        inputMode,
    } = sessionScope;
    const { handleOpenMobilePanel } = sessionLifecycle;
    const { pastedSessionIds, linkPastedSessionId } = language;

    const {
        position: autocompleteOverlayPosition,
        update: updateAutocompleteOverlayPosition,
    } = useAutocompletePosition({
        fullWidth: isMobile,
        openAutocomplete,
        query: autocompleteQuery,
        text: composerText,
        editorRef: composerRef,
        containerRef: dropZoneRef,
    });

    const handleAbort = React.useCallback(() => {
        clearAbortPrompt();

        const abortTarget = isBtwActive && btwSessionId ? btwSessionId : currentSessionId;
        void abortCurrentOperation(abortTarget || undefined);
    }, [abortCurrentOperation, btwSessionId, clearAbortPrompt, currentSessionId, isBtwActive]);

    const handleCycleThinking = React.useCallback(() => {
        cycleThinkingVariant(currentSessionId);
    }, [currentSessionId]);

    const handleOpenThinkingPanel = React.useCallback(() => handleOpenMobilePanel('variant'), [handleOpenMobilePanel]);

    const dictationHeightHostRef = React.useRef<HTMLDivElement | null>(null);

    const fullChatPlaceholderFits = usePlaceholderFitsOneLine(dictationHeightHostRef, t('chat.chatInput.placeholder.chat'));

    const useCompactChatPlaceholder = isMobile || !fullChatPlaceholderFits;

    const [dictationContentHeight, setDictationContentHeight] = React.useState<number | null>(null);

    const handleDictationContentHeightChange = React.useCallback((height: number | null) => {
        setDictationContentHeight((prev) => (prev === height ? prev : height));
    }, []);

    const dictationHeightLimit = useComposerHeightLimit({
        active: dictationContentHeight !== null,
        disabled: isComposerExpanded,
        hostRef: dictationHeightHostRef,
        maxLines: isMobile ? MAX_MOBILE_COMPOSER_LINES : MAX_VISIBLE_COMPOSER_LINES,
        boundSelector: isMobile ? '[data-composer-bound]' : undefined,
        boundGapPx: isMobile ? MOBILE_COMPOSER_BOUND_GAP_PX : 0,
    });

    const updateAutocompleteState = React.useCallback((
        value: string,
        cursorPosition: number,
        inputSource: FileMentionAutocompleteInputSource = 'manual',
        insertedText?: string,
    ) => {
        const trigger = resolveAutocompleteTrigger(value, cursorPosition, {
            inputMode,
            mentionsEnabled: !isBtwActive,
            inputSource,
            insertedText,
            mentionIsCompleted: (start) => mentionCompletion.isCompleted(start),
            mentionContinuesPastSpace: (query) => continuesSessionMention(query, currentSessionId),
        });
        setOpenAutocomplete(trigger?.kind ?? null);
        setAutocompleteQuery(trigger?.query ?? '');
        setAutocompleteInline(trigger?.inline === true);
    }, [currentSessionId, inputMode, isBtwActive, mentionCompletion, setOpenAutocomplete, setAutocompleteQuery, setAutocompleteInline]);

    const insertTextAtSelection = React.useCallback((
        text: string,
        inputSource: FileMentionAutocompleteInputSource = 'manual',
        range?: { start: number; end: number },
    ) => {
        if (!text) {
            return;
        }

        const editor = composerRef.current;
        if (!editor) {
            const nextValue = composerText.get() + text;
            setMessage(nextValue);
            updateAutocompleteState(nextValue, nextValue.length, inputSource, text);
            return;
        }

        const { start, end } = range ?? editor.getSelection();
        const currentMessage = editor.getValue();
        const clampedStart = Math.max(0, Math.min(start, currentMessage.length));
        const clampedEnd = Math.max(clampedStart, Math.min(end, currentMessage.length));

        if (range) {
            const nextCaret = clampedStart + text.replace(/\r\n?/g, '\n').length;
            editor.replaceRange(clampedStart, clampedEnd, text, nextCaret, nextCaret);
        } else {
            editor.insertText(text);
        }
        const nextValue = editor.getValue();
        const cursorPosition = editor.getSelection().end;
        updateAutocompleteState(nextValue, cursorPosition, inputSource, text);
    }, [updateAutocompleteState, setMessage, composerText, composerRef]);

    const clearFileMentionPasteSuppression = React.useCallback(() => {
        suppressNextFileMentionPasteRef.current = false;
        if (suppressNextFileMentionPasteTimeoutRef.current) {
            clearTimeout(suppressNextFileMentionPasteTimeoutRef.current);
            suppressNextFileMentionPasteTimeoutRef.current = null;
        }
    }, [suppressNextFileMentionPasteRef, suppressNextFileMentionPasteTimeoutRef]);

    const markFileMentionPasteSuppression = React.useCallback(() => {
        suppressNextFileMentionPasteRef.current = true;
        if (suppressNextFileMentionPasteTimeoutRef.current) {
            clearTimeout(suppressNextFileMentionPasteTimeoutRef.current);
        }
        suppressNextFileMentionPasteTimeoutRef.current = setTimeout(() => {
            suppressNextFileMentionPasteRef.current = false;
            suppressNextFileMentionPasteTimeoutRef.current = null;
        }, 700);
    }, [suppressNextFileMentionPasteRef, suppressNextFileMentionPasteTimeoutRef]);

    const handleComposerChange = ({ value, settledValue, selection, changes, fromPaste, insertedText, fromValueProp }: ComposerChange) => {
        const pastedSessionId = pastedSessionIds.applyChange({ value, changes, fromPaste, fromValueProp });
        if (pastedSessionId) void linkPastedSessionId(pastedSessionId);
        if (fromValueProp) {
            mentionCompletion.clear();
        } else {
            mentionCompletion.applyChange(changes, completingMentionRef.current);
        }
        if (largeTextPasteBehavior === 'inline-double-paste') {
            largeTextPasteGesture.change({
                value, selection, fromPaste, insertedText,
                scope: getLargeTextPasteScope(),
            });
        }


        const pastedInsertedText = fromPaste ? insertedText : '';
        const isPasteInput = pastedInsertedText.includes('@') || suppressNextFileMentionPasteRef.current;
        if (suppressNextFileMentionPasteRef.current) {
            clearFileMentionPasteSuppression();
        }
        const inputSource: FileMentionAutocompleteInputSource = isPasteInput ? 'paste' : 'manual';

        composerText.set(settledValue);
        if (fromValueProp) {
            closeAutocomplete();
            return;
        }
        updateAutocompleteState(value, selection.start, inputSource, pastedInsertedText);
    };

    React.useEffect(() => clearFileMentionPasteSuppression, [clearFileMentionPasteSuppression]);

    return {
        insertTextAtSelection, updateAutocompleteState, markFileMentionPasteSuppression,
        handleCycleThinking,
        handleOpenThinkingPanel, handleComposerChange, updateAutocompleteOverlayPosition, handleAbort,
        autocompleteOverlayPosition, dictationHeightHostRef, dictationContentHeight, dictationHeightLimit,
        useCompactChatPlaceholder, handleDictationContentHeightChange,
    };
}
