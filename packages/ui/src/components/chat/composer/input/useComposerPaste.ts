import type { useI18n } from '@/lib/i18n';
import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerPreferences } from './useComposerPreferences';
import type { useComposerMobileShell } from './useComposerMobileShell';
import type { useComposerLargePasteState } from './useComposerLargePasteState';
import type { useComposerLargePasteScope } from './useComposerLargePasteScope';
import type { useComposerLanguage } from './useComposerLanguage';
import type { useComposerFileIntake } from './useComposerFileIntake';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerEditorActions } from './useComposerEditorActions';
import type { useComposerDraftText } from './useComposerDraftText';
import type { useComposerAttachmentWork } from './useComposerAttachmentWork';
import React from 'react';
import { useInputStore } from '@/sync/input-store';
import { toast } from '@/components/ui';
import { isCapacitorApp } from '@/lib/platform';
import { bareSessionId, findSessionLinks } from '@/lib/sessionLinks';
import { buildAttachmentCitationText, nextPastedContextFilename } from '../../attachmentCitations';
import { createPastedContextFile, isLargePlainTextPaste, type LargeTextPasteCandidate } from '../../composer/largeTextPaste';
import { beginLargeTextPasteOffer, resolveLargeTextPasteOffer } from '../../composer/largeTextPasteOffer';
import type { LargeTextPasteBehavior } from '@/stores/useUIStore';
import { shouldWrapSelectionAsLink, withInlineInsertionBoundaries } from '../../composer/text';
import { type LargeTextPasteChoiceAction } from '../../composer/ui/LargeTextPasteChoice';
import { getFileMentionInputSourceForInsertedText } from './composerMentionTokens';
import { richTextFromClipboard } from '../richTextPaste';

type Dependencies = {
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'inputMode' | 'isBtwActive' | 'currentSessionId' | 'newSessionDraftOpen' | 'addAttachedFile' | 'chatDraftIdentity'>;
    language: Pick<ReturnType<typeof useComposerLanguage>, 'sessionLinkOrigins' | 'resolveSessionLinks' | 'pastedSessionIds'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'composerText' | 'setMessage'>;
    largePasteState: Pick<ReturnType<typeof useComposerLargePasteState>, 'largeTextPasteGesture' | 'largeTextPasteOfferIdRef' | 'setLargeTextPasteOffer'>;
    attachmentWork: Pick<ReturnType<typeof useComposerAttachmentWork>, 'pendingPastedAttachmentFilenamesRef'>;
    i18n: Pick<ReturnType<typeof useI18n>, 't'>;
    editorActions: Pick<ReturnType<typeof useComposerEditorActions>, 'updateAutocompleteState' | 'markFileMentionPasteSuppression' | 'insertTextAtSelection'>;
    preferences: Pick<ReturnType<typeof useComposerPreferences>, 'largeTextPasteBehavior'>;
    largePasteScope: Pick<ReturnType<typeof useComposerLargePasteScope>, 'readLargeTextPasteSnapshot'>;
    fileIntake: Pick<ReturnType<typeof useComposerFileIntake>, 'attachFilesWithCitation'>;
    mobileShell: Pick<ReturnType<typeof useComposerMobileShell>, 'mobileShell'>;
};

export function useComposerPaste({
    sessionScope, language, editorState, draftText, largePasteState, attachmentWork, i18n,
    editorActions, preferences, largePasteScope, fileIntake, mobileShell: mobile,
}: Dependencies) {
    const { inputMode, isBtwActive, currentSessionId, newSessionDraftOpen, addAttachedFile, chatDraftIdentity } = sessionScope;
    const { sessionLinkOrigins, resolveSessionLinks, pastedSessionIds } = language;
    const { composerRef } = editorState;
    const { composerText, setMessage } = draftText;
    const { largeTextPasteGesture, largeTextPasteOfferIdRef, setLargeTextPasteOffer } = largePasteState;
    const { pendingPastedAttachmentFilenamesRef } = attachmentWork;
    const { t } = i18n;
    const { updateAutocompleteState, markFileMentionPasteSuppression, insertTextAtSelection } = editorActions;
    const { largeTextPasteBehavior } = preferences;
    const { readLargeTextPasteSnapshot } = largePasteScope;
    const { attachFilesWithCitation } = fileIntake;
    const { mobileShell } = mobile;

    const handlePaste = React.useCallback(async (event: ClipboardEvent) => {
        const clipboardData = event.clipboardData;
        if (!clipboardData) return;
        if (chatDraftIdentity) useInputStore.getState().selectAttachmentDraft(chatDraftIdentity);
        const e = { ...event, clipboardData, preventDefault: () => event.preventDefault() };

        const clipboardPlainText = e.clipboardData.getData('text');
        const richText = inputMode === 'normal'
            ? richTextFromClipboard(e.clipboardData, {
                isReferenceLink: (url) => findSessionLinks(url, sessionLinkOrigins).length > 0,
            })
            : null;
        const pastedText = richText ?? clipboardPlainText;

        if (inputMode === 'normal') {
            const links = findSessionLinks(pastedText, sessionLinkOrigins);
            if (links.length > 0) void resolveSessionLinks(links.map((range) => range.target), true);
        }
        const readLinksOfPaste = (_text: string) => {
        };

        if (inputMode === 'normal' && (currentSessionId || newSessionDraftOpen)) {
            const ta = composerRef.current;
            const selStart = ta?.getSelection().start ?? -1;
            const selEnd = ta?.getSelection().end ?? -1;
            if (ta && selEnd > selStart) {
                const url = clipboardPlainText.trim();
                const message = composerText.get();
                const selected = message.slice(selStart, selEnd);
                if (shouldWrapSelectionAsLink(url, selected)) {
                    e.preventDefault();
                    const next = `${message.slice(0, selStart)}[${selected}](${url})${message.slice(selEnd)}`;
                    const caret = selStart + 1 + selected.length + 2 + url.length + 1;
                    setMessage(next);
                    composerRef.current?.setSelection(caret, caret);
                    updateAutocompleteState(next, caret, getFileMentionInputSourceForInsertedText(url), url);
                    largeTextPasteGesture.invalidate();
                    return;
                }
            }
        }

        const imageMap = new Map<string, File>();
        const otherFileMap = new Map<string, File>();
        const collectClipboardFile = (file: File) => {
            const target = file.type.startsWith('image/') ? imageMap : otherFileMap;
            target.set(`${file.name}-${file.size}`, file);
        };

        Array.from(e.clipboardData.files || []).forEach(collectClipboardFile);

        Array.from(e.clipboardData.items || []).forEach(item => {
            if (item.kind !== 'file') return;
            const file = item.getAsFile();
            if (file) collectClipboardFile(file);
        });

        const imageFiles = Array.from(imageMap.values());
        const otherFiles = Array.from(otherFileMap.values());
        const sessionReady = Boolean(currentSessionId || newSessionDraftOpen);

        let conversion: LargeTextPasteCandidate | null = null;
        if (largeTextPasteBehavior === 'inline-double-paste') {
            const snapshot = readLargeTextPasteSnapshot();
            if (snapshot && sessionReady && inputMode === 'normal' && imageFiles.length === 0 && otherFiles.length === 0) {
                conversion = largeTextPasteGesture.beginPaste(pastedText, snapshot);
            } else {
                largeTextPasteGesture.invalidate();
            }
        }

        if (imageFiles.length === 0 && otherFiles.length > 0) {
            e.preventDefault();
            if (!sessionReady) return;
            await attachFilesWithCitation(otherFiles);
            return;
        }

        if (imageFiles.length === 0) {
            const behavior: LargeTextPasteBehavior = largeTextPasteBehavior;
            const shouldOfferLargePaste = sessionReady
                && inputMode === 'normal'
                && behavior !== 'inline'
                && (behavior !== 'inline-double-paste' || conversion !== null)
                && isLargePlainTextPaste(pastedText);

            if (!shouldOfferLargePaste) {
                if (pastedText.includes('@')) {
                    markFileMentionPasteSuppression();
                }
                const sessionId = inputMode === 'normal' ? bareSessionId(pastedText) : null;
                if (sessionId) pastedSessionIds.expect(sessionId);
                readLinksOfPaste(pastedText);
                const editor = composerRef.current;
                if (richText !== null && editor && richText !== clipboardPlainText.replace(/\r\n?/g, '\n')) {
                    e.preventDefault();
                    editor.insertText(richText, { paste: true });
                }
                return;
            }

            e.preventDefault();

            const pasteSelection = composerRef.current?.getSelection() ?? null;

            const pasteInline = () => {
                if (pastedText.includes('@')) {
                    markFileMentionPasteSuppression();
                }
                insertTextAtSelection(
                    pastedText,
                    getFileMentionInputSourceForInsertedText(pastedText),
                    pasteSelection ?? undefined,
                );
                readLinksOfPaste(pastedText);
            };

            const attachAsFile = async (candidate: LargeTextPasteCandidate | null = null) => {
                const liveAttachedFiles = useInputStore.getState().getAttachedFiles(chatDraftIdentity);
                const filename = nextPastedContextFilename([
                    ...liveAttachedFiles.map((file) => file.filename),
                    ...pendingPastedAttachmentFilenamesRef.current,
                ]);
                const citationText = buildAttachmentCitationText([filename]);
                const editor = composerRef.current;
                const currentMessage = editor?.getValue() ?? composerText.get();
                const selectionStart = Math.max(0, Math.min(candidate?.from ?? pasteSelection?.start ?? currentMessage.length, currentMessage.length));
                const selectionEnd = Math.max(selectionStart, Math.min(candidate?.to ?? pasteSelection?.end ?? currentMessage.length, currentMessage.length));
                const insertionText = withInlineInsertionBoundaries(
                    citationText,
                    currentMessage.slice(0, selectionStart),
                    currentMessage.slice(selectionEnd),
                );

                const file = createPastedContextFile(pastedText, filename);
                pendingPastedAttachmentFilenamesRef.current.add(filename);
                try {
                    if (!candidate) {
                        insertTextAtSelection(
                            insertionText,
                            getFileMentionInputSourceForInsertedText(insertionText),
                            { start: selectionStart, end: selectionEnd },
                        );
                    }

                    if (candidate) {
                        await largeTextPasteGesture.convert(
                            candidate, async () => {
                                const accepted = await addAttachedFile(file, chatDraftIdentity);
                                if (!accepted && readLargeTextPasteSnapshot()?.scope === candidate.scope) {
                                    toast.error(t('chat.chatInput.toast.clipboardTextAttachFailed'));
                                }
                                return accepted;
                            }, readLargeTextPasteSnapshot,
                            (from, to, citation) => composerRef.current?.replaceRange(from, to, citation),
                            insertionText,
                        );
                    } else {
                        const accepted = await addAttachedFile(file, chatDraftIdentity);
                        if (!accepted) {
                            toast.error(t('chat.chatInput.toast.clipboardTextAttachFailed'));
                        }
                    }
                } catch (error) {
                    console.error('Clipboard text attach failed', error);
                    toast.error(
                        error instanceof Error
                            ? error.message
                            : t('chat.chatInput.toast.clipboardTextAttachFailed'),
                    );
                } finally {
                    pendingPastedAttachmentFilenamesRef.current.delete(filename);
                }
            };

            if (conversion) {
                await attachAsFile(conversion);
                return;
            }

            if (behavior === 'attach') {
                await attachAsFile();
                return;
            }

            const offerId = beginLargeTextPasteOffer(largeTextPasteOfferIdRef.current);
            largeTextPasteOfferIdRef.current = offerId;

            const resolveLargePaste = (action: LargeTextPasteChoiceAction, explicitlyChosen: boolean, typedText?: string) => {
                const resolution = resolveLargeTextPasteOffer(
                    largeTextPasteOfferIdRef.current,
                    offerId,
                    { explicitlyChosen },
                );
                largeTextPasteOfferIdRef.current = resolution.nextOfferId;
                if (!resolution.accepted) {
                    return;
                }
                setLargeTextPasteOffer(null);
                if (action === 'attach') {
                    void attachAsFile();
                } else {
                    pasteInline();
                }
                if (typedText) {
                    insertTextAtSelection(typedText);
                }
                if (resolution.restoreFocus) {
                    if (composerRef.current) {
                        composerRef.current.focus({ preventScroll: isCapacitorApp() });
                    } else {
                        mobileShell.expand();
                    }
                }
            };

            setLargeTextPasteOffer({ id: offerId, resolve: resolveLargePaste });
            return;
        }

        if (!sessionReady) {
            if (pastedText.includes('@')) {
                markFileMentionPasteSuppression();
            }
            return;
        }

        e.preventDefault();
        await attachFilesWithCitation([...imageFiles, ...otherFiles], pastedText);
    }, [addAttachedFile, attachFilesWithCitation, chatDraftIdentity, currentSessionId, inputMode, largeTextPasteBehavior, largeTextPasteGesture, readLargeTextPasteSnapshot, markFileMentionPasteSuppression, composerText, mobileShell, newSessionDraftOpen, insertTextAtSelection, setMessage, t, updateAutocompleteState, resolveSessionLinks, sessionLinkOrigins, pastedSessionIds, isBtwActive, pendingPastedAttachmentFilenamesRef, largeTextPasteOfferIdRef, setLargeTextPasteOffer, composerRef]);

    return {
        handlePaste,
    };
}
