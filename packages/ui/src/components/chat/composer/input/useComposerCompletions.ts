import type { useI18n } from '@/lib/i18n';
import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerMentionPaths } from './useComposerMentionPaths';
import type { useComposerLanguage } from './useComposerLanguage';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerEditorActions } from './useComposerEditorActions';
import type { useComposerDraftText } from './useComposerDraftText';
import type { useComposerAutocompleteState } from './useComposerAutocompleteState';
import type { ComposerSendHandlers } from './composerSendHandlers';
import type { CommandInfo } from '../../CommandAutocomplete';
import { sessionLinkText, sessionReference } from '../../composer/sessionReferences';
import { type Session } from '@/lib/pi/model';
import { confirmMention } from '../../composer/language/mentions';
import { insertCommandAtSlashWord, removeCommandAtSlashWord } from './commandCompletion';
import { useStableHandler } from './useStableHandler';
import { piClient } from '@/lib/pi/client';
import { useUIStore } from '@/stores/useUIStore';

type Dependencies = {
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    autocompleteState: Pick<ReturnType<typeof useComposerAutocompleteState>, 'completingMentionRef' | 'closeAutocomplete' | 'openAutocomplete' | 'autocompleteQuery'>;
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'confirmedMentionsRef' | 'composerText' | 'setMessage' | 'currentChatDraftIdentityRef'>;
    i18n: Pick<ReturnType<typeof useI18n>, 't'>;
    mentionPaths: Pick<ReturnType<typeof useComposerMentionPaths>, 'toMentionPath'>;
    language: Pick<ReturnType<typeof useComposerLanguage>, 'rememberSessionMentions'>;
    editorActions: Pick<ReturnType<typeof useComposerEditorActions>, 'updateAutocompleteState'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'currentSessionId'>;
    sendHandlers: Pick<ComposerSendHandlers, 'handleSubmitRef'>;
};

export function useComposerCompletions({
    editorState, autocompleteState, draftText, i18n, mentionPaths, language, editorActions,
    sessionScope, sendHandlers,
}: Dependencies) {
    const { composerRef } = editorState;
    const { completingMentionRef, closeAutocomplete, openAutocomplete: _openAutocomplete, autocompleteQuery } = autocompleteState;
    const { confirmedMentionsRef, composerText, setMessage, currentChatDraftIdentityRef: _currentChatDraftIdentityRef } = draftText;
    const { t: _t } = i18n;
    const { toMentionPath } = mentionPaths;
    const { rememberSessionMentions } = language;
    const { updateAutocompleteState } = editorActions;
    const { currentSessionId } = sessionScope;
    const { handleSubmitRef } = sendHandlers;

    const completeMentionSelection = useStableHandler((name: string) => {
        const editor = composerRef.current;
        if (!editor) return;
        const value = editor.getValue();
        const cursorPosition = editor.getSelection().start;
        const lastAtSymbol = value.substring(0, cursorPosition).lastIndexOf('@');
        const start = lastAtSymbol === -1 ? cursorPosition : lastAtSymbol;

        completingMentionRef.current = true;
        try {
            editor.replaceRange(start, cursorPosition, `@${name} `);
        } finally {
            completingMentionRef.current = false;
        }
        closeAutocomplete();
        editor.focus();
    });

    const handleFileSelect = useStableHandler((file: { name: string; path: string; relativePath?: string }) => {
        const mentionPath = (file.relativePath && file.relativePath.trim().length > 0)
            ? file.relativePath.trim()
            : (toMentionPath(file.path) || file.name);
        confirmMention(mentionPath, confirmedMentionsRef.current);
        completeMentionSelection(mentionPath);
    });

    const handleSessionSelect = useStableHandler((session: Session) => {
        const message = composerText.get();
        const cursorPosition = composerRef.current?.getSelection().start ?? message.length;
        const lastAtSymbol = message.substring(0, cursorPosition).lastIndexOf('@');
        const start = lastAtSymbol === -1 ? cursorPosition : lastAtSymbol;
        const inserted = `${sessionLinkText(session.id)} `;
        rememberSessionMentions([sessionReference(session)]);
        const newMessage = message.substring(0, start) + inserted + message.substring(cursorPosition);
        setMessage(newMessage);
        const nextCursor = start + inserted.length;
        requestAnimationFrame(() => {
            composerRef.current?.setSelection(nextCursor);
            updateAutocompleteState(newMessage, nextCursor);
        });
        closeAutocomplete();
        composerRef.current?.focus();
    });

    const handleEmojiSelect = useStableHandler((emoji: string) => {
        const message = composerText.get();
        const cursorPosition = composerRef.current?.getSelection().start ?? message.length;
        const startIndex = Math.max(0, cursorPosition - autocompleteQuery.length - 1);
        const inserted = `${emoji} `;
        const newMessage = `${message.substring(0, startIndex)}${inserted}${message.substring(cursorPosition)}`;
        setMessage(newMessage);
        const nextCursor = startIndex + inserted.length;
        requestAnimationFrame(() => {
            composerRef.current?.setSelection(nextCursor);
            updateAutocompleteState(newMessage, nextCursor);
        });
        closeAutocomplete();
        composerRef.current?.focus();
    });

    const refocusComposerEnd = useStableHandler(() => {
        const refocus = () => {
            if (composerRef.current) {
                try {
                    composerRef.current.focus({ preventScroll: true });
                } catch {
                    composerRef.current.focus();
                }
                composerRef.current.setSelection(composerRef.current.getValue().length, composerRef.current.getValue().length);
            }
        };

        requestAnimationFrame(() => {
            refocus();
            requestAnimationFrame(refocus);
        });
        setTimeout(refocus, 60);
    });

    const clearCommandWord = useStableHandler(() => {
        const editor = composerRef.current;
        const message = editor?.getValue() ?? composerText.get();
        const cursorPosition = editor?.getSelection().start ?? message.length;
        const removal = removeCommandAtSlashWord(message, cursorPosition);
        if (!removal) return;

        if (editor) {
            editor.replaceRange(removal.start, removal.end, '', removal.cursor);
        } else {
            setMessage(removal.nextValue);
        }
        updateAutocompleteState(removal.nextValue, removal.cursor);
    });

    const handleCommandSelect = useStableHandler((command: CommandInfo) => {
        if (command.name === 'compact' && currentSessionId) {
            clearCommandWord();
            closeAutocomplete();
            void piClient.compactSession(currentSessionId);
            return;
        }
        if (command.name === 'tree') {
            clearCommandWord();
            closeAutocomplete();
            useUIStore.getState().setTimelineDialogOpen(true);
            return;
        }
        if (command.name === 'btw' && currentSessionId) {
            closeAutocomplete();
            void handleSubmitRef.current({ presetText: '/btw' });
            return;
        }

        const editor = composerRef.current;
        const message = editor?.getValue() ?? composerText.get();
        const cursorPosition = editor?.getSelection().start ?? message.length;
        const insertion = insertCommandAtSlashWord(message, cursorPosition, command.name);
        if (!insertion) {
            setMessage(`/${command.name} `);
            closeAutocomplete();
            refocusComposerEnd();
            return;
        }

        if (editor) {
            editor.replaceRange(insertion.start, insertion.end, insertion.inserted, insertion.cursor);
            updateAutocompleteState(insertion.nextValue, insertion.cursor);
            closeAutocomplete();
            try {
                editor.focus({ preventScroll: true });
            } catch {
                editor.focus();
            }
            return;
        }

        setMessage(insertion.nextValue);
        updateAutocompleteState(insertion.nextValue, insertion.cursor);
        closeAutocomplete();
        requestAnimationFrame(() => {
            composerRef.current?.setSelection(insertion.cursor);
            composerRef.current?.focus();
        });
    });

    return {
        handleCommandSelect, handleFileSelect, handleSessionSelect,
        handleEmojiSelect,
    };
}
