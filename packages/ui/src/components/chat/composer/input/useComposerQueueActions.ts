import type { useI18n } from '@/lib/i18n';
import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerSendAvailability } from './useComposerSendAvailability';
import type { useComposerSelection } from './useComposerSelection';
import type { useComposerQueueState } from './useComposerQueueState';
import type { MobileComposerShell } from '../state/useMobileComposerShell';
import type { useComposerPreferences } from './useComposerPreferences';
import type { useComposerMentionAttachments } from './useComposerMentionAttachments';
import type { useComposerLanguage } from './useComposerLanguage';
import type { useComposerInlineContext } from './useComposerInlineContext';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerDraftText } from './useComposerDraftText';
import type { useComposerDraftHistory } from './useComposerDraftHistory';
import type { useComposerAttachmentWork } from './useComposerAttachmentWork';
import { beginPreparation, type ComposerSendHandlers } from './composerSendHandlers';
import React from 'react';
import { useMessageQueueStore, type QueuedContextPart, type QueuedMessage, type QueuedMessageSendConfig } from '@/stores/messageQueueStore';
import { holdForDraft, readPendingPartsForSend, takeOwnPendingParts } from '@/stores/useHeldQueuedSendStore';
import { useSelectionStore } from '@/sync/selection-store';
import { prepareUserMessageResume } from '@/sync/user-message-resume';
import { attachedFilesForModel, ImageSaveForTextModelError } from '@/sync/text-model-images';
import { isSavedCopyNoteAttachment } from '@/sync/attachment-files';
import { useInputStore, type SyntheticContextPart } from '@/sync/input-store';
import { withContextIds } from '@/sync/synthetic-context-part';
import { useInlineCommentDraftStore, type InlineCommentDraftTarget } from '@/stores/useInlineCommentDraftStore';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { getChatDraftIdentityKey } from '@/lib/chatDraftPersistence';
import { CONTEXT_METADATA_KEY, draftFromContextPayload } from '@/lib/messages/contextParts';
import { toast } from '@/components/ui';
import { collectRunningActions, planRunningActionsNote } from '../../lib/runningActionsNote';
import { buildBtwSyntheticTexts } from '@/lib/btw';
import { type SessionReference } from '../../composer/sessionReferences';
import { piClient } from '@/lib/pi/client';
import { buildSkillMentionInstruction } from '@/lib/skillMentionInstruction';
import { withMissingCitations } from '@/lib/attachmentIdentity';
import { filterMissingInlineAttachments } from '../../composer/attachments/inlineMentionAttachments';
import { buildComposerContext } from '../../composer/submit/buildOutgoingMessage';
import { planLocalSlashCommand } from '../../composer/submit/slashCommands';
import { drainQueuedCompactionForSession } from '@/sync/queued-compaction';
import { collectInlineSkillMentions } from './composerMentionTokens';

type QueuedContextOwner = {
    runtimeKey: string;
    inlineDraftTarget: InlineCommentDraftTarget | null;
};

type Dependencies = {
    inlineContext: Pick<ReturnType<typeof useComposerInlineContext>, 'isMobileCommentOpen' | 'hasDrafts' | 'attachmentsToSend' | 'inlineDraftTarget' | 'consumeDrafts'>;
    attachmentWork: Pick<ReturnType<typeof useComposerAttachmentWork>, 'waitForPendingAttachments'>;
    i18n: Pick<ReturnType<typeof useI18n>, 't'>;
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'setMessage' | 'composerText'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    sendHandlers: Pick<ComposerSendHandlers, 'preparationsRef' | 'handleSubmitRef'>;
    sendAvailability: Pick<ReturnType<typeof useComposerSendAvailability>, 'getCurrentInputSnapshot'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'inputMode' | 'sendHeldByMissingFolderRef' | 'consumePendingSyntheticParts' | 'projectActionsRef' | 'clearAttachedFiles' | 'chatDraftIdentity' | 'isBtwActive' | 'isPromotedBtwSession'>;
    queueState: Pick<ReturnType<typeof useComposerQueueState>, 'messageQueueTarget' | 'addToQueue' | 'popQueuedToInput' | 'withdrawSteeringMessage' | 'deferSteeringToFollowUp'>;
    language: Pick<ReturnType<typeof useComposerLanguage>, 'readSessionMentionsBeforeSend' | 'availableSkills' | 'sessionMentionsIn' | 'rememberSessionMentions'>;
    selection: Pick<ReturnType<typeof useComposerSelection>, 'currentProviderId' | 'currentModelId' | 'mailboxTarget' | 'currentVariant' | 'effectiveBtwSelection'>;
    mentionAttachments: Pick<ReturnType<typeof useComposerMentionAttachments>, 'sanitizeAttachmentsForSend' | 'prepareReadOnSendMentions' | 'extractInlineFileMentions'>;
    draftHistory: Pick<ReturnType<typeof useComposerDraftHistory>, 'restoreDraft' | 'clearDraft'>;
    preferences: Pick<ReturnType<typeof useComposerPreferences>, 'isMobile'>;
    mobileShell: { mobileShell: Pick<MobileComposerShell, 'holdSend'> };
};

export function useComposerQueueActions({
    inlineContext, attachmentWork, i18n, draftText, editorState, sendHandlers, sendAvailability,
    sessionScope, queueState, language, selection, mentionAttachments, preferences, draftHistory, mobileShell: mobile,
}: Dependencies) {
    const { isMobileCommentOpen, hasDrafts, attachmentsToSend, inlineDraftTarget, consumeDrafts } = inlineContext;
    const { waitForPendingAttachments } = attachmentWork;
    const { t } = i18n;
    const { setMessage, composerText } = draftText;
    const { composerRef } = editorState;
    const { preparationsRef, handleSubmitRef } = sendHandlers;
    const { getCurrentInputSnapshot } = sendAvailability;
    const {
        inputMode, sendHeldByMissingFolderRef, consumePendingSyntheticParts,
        projectActionsRef, clearAttachedFiles, chatDraftIdentity, isBtwActive, isPromotedBtwSession,
    } = sessionScope;
    const { messageQueueTarget, addToQueue, popQueuedToInput, withdrawSteeringMessage, deferSteeringToFollowUp } = queueState;
    const {
        readSessionMentionsBeforeSend, availableSkills,
        sessionMentionsIn, rememberSessionMentions,
    } = language;
    const { currentProviderId, currentModelId, mailboxTarget, currentVariant, effectiveBtwSelection } = selection;
    const {
        sanitizeAttachmentsForSend, prepareReadOnSendMentions,
        extractInlineFileMentions,
    } = mentionAttachments;
    const { isMobile } = preferences;
    const { holdSend } = mobile.mobileShell;
    const { restoreDraft, clearDraft } = draftHistory;

    const queueComposerRef = React.useRef<(startedInDraft: string | null | undefined, endPreparation: () => void) => Promise<void>>(async () => {});

    const queueComposer = React.useCallback(async (startedInDraft: string | null | undefined, endPreparation: () => void) => {
        if (isMobileCommentOpen()) return;
        const draftKey = chatDraftIdentity ? getChatDraftIdentityKey(chatDraftIdentity) : null;
        if (startedInDraft !== undefined && startedInDraft !== draftKey) return;
        const pendingPartsAtStart = readPendingPartsForSend(mailboxTarget, draftKey);
        const editor = composerRef.current;
        if (isMobile && editor) holdSend(true);
        let input: Awaited<ReturnType<NonNullable<typeof editor>['waitForPendingInput']>> | undefined;
        try {
            input = await editor?.waitForPendingInput();
        } finally {
            if (isMobile && editor) holdSend(false);
        }
        if (input === 'gone') return;
        if (input === 'read') {
            return queueComposerRef.current(draftKey, endPreparation);
        }
        if (await waitForPendingAttachments()) {
            return queueComposerRef.current(draftKey, endPreparation);
        }
        const inputSnapshot = getCurrentInputSnapshot();
        if (!inputSnapshot.hasContent || !messageQueueTarget) return;

        const localCommand = planLocalSlashCommand(inputSnapshot.message, inputMode, hasDrafts, true);
        if (localCommand && localCommand.command.name !== 'compact') {
            endPreparation();
            void handleSubmitRef.current({ startedInDraft: draftKey });
            return;
        }
        if (sendHeldByMissingFolderRef.current()) return;
        const queueRuntimeKey = getRuntimeKey();
        const queueTarget = messageQueueTarget;
        const queueSessionId = queueTarget.sessionId;
        const queueProviderId = (isBtwActive ? effectiveBtwSelection.model?.providerId : currentProviderId) ?? '';
        const queueModelId = (isBtwActive ? effectiveBtwSelection.model?.modelId : currentModelId) ?? '';
        const queueVariant = isBtwActive ? effectiveBtwSelection.variant : currentVariant;
        const settleModelPick = useSelectionStore.getState().captureSessionModelPickSettlement(
            queueSessionId, queueProviderId, queueModelId, queueRuntimeKey,
        );
        const resumeAfterQueue = prepareUserMessageResume(queueSessionId, queueRuntimeKey);
        if (localCommand?.command.name === 'compact') {
            const compactContent = inputSnapshot.message.trim();
            const compactInstructions = localCommand.command.argument;
            endPreparation();
            clearDraft(chatDraftIdentity, inputSnapshot.message);
            if (!isMobile) composerRef.current?.focus();
            try {
                await addToQueue(queueTarget, {
                    content: compactContent,
                    text: compactInstructions,
                    action: 'compact',
                    sendConfig: queueProviderId && queueModelId ? {
                        providerID: queueProviderId,
                        modelID: queueModelId,
                        variant: queueVariant ?? undefined,
                    } : undefined,
                });
            } catch (error) {
                console.warn('[queue] failed to queue message:', error);
                toast.error(t('chat.queuedMessage.toast.queueFailed'));
                if (chatDraftIdentity) {
                    restoreDraft(chatDraftIdentity, compactContent, new Set());
                } else {
                    const currentInput = composerRef.current?.getSettledValue() ?? composerText.get();
                    if (!currentInput) setMessage(compactContent);
                    else useInputStore.getState().setPendingInputText(compactContent, 'append', mailboxTarget);
                }
                return;
            }
            if (inputMode !== 'shell') settleModelPick();
            void resumeAfterQueue().catch(console.warn);
            drainQueuedCompactionForSession(queueTarget);
            return;
        }
        const messageToQueue = inputSnapshot.message.replace(/^\n+|\n+$/g, '');
        if (!(await readSessionMentionsBeforeSend(messageToQueue))) return;
        const composerAttachments = sanitizeAttachmentsForSend(attachmentsToSend(messageToQueue));

        const readOnSendMentions = await prepareReadOnSendMentions(
            isBtwActive ? [] : [messageToQueue],
            new Set(composerAttachments.map((attachment) => attachment.filename)),
            queueRuntimeKey,
            composerAttachments,
        );
        if (readOnSendMentions.status === 'runtime-changed') return;
        if (readOnSendMentions.status === 'failed') {
            toast.error(t('chat.chatInput.toast.attachNamedFailed', { name: readOnSendMentions.filename }));
            return;
        }
        // external: #3898 the host rejects the entire prompt when an inline file mention does not exist.
        const { sendable: mentionAttachments } = await filterMissingInlineAttachments(
            isBtwActive ? [] : extractInlineFileMentions(messageToQueue, readOnSendMentions.prepared).attachments,
            piClient,
        );
        let attachmentsToQueue = [...composerAttachments, ...mentionAttachments];
        try {
            attachmentsToQueue = await attachedFilesForModel(
                { providerID: queueProviderId, modelID: queueModelId },
                attachmentsToQueue,
                queueTarget.directory,
                messageToQueue,
            );
        } catch (error) {
            if (!(error instanceof ImageSaveForTextModelError)) throw error;
            toast.error(t(error.toastKey, { files: error.filenames.join(', ') }));
            return;
        }
        if (getRuntimeKey() !== queueRuntimeKey) return;
        const availableSkillNames = new Set(
            availableSkills.map((skill) => skill.name),
        );
        const skillInstruction = buildSkillMentionInstruction(collectInlineSkillMentions(messageToQueue, availableSkillNames));
        const textToQueue = messageToQueue;

        const syntheticParts = isBtwActive
            ? []
            : takeOwnPendingParts(pendingPartsAtStart, consumePendingSyntheticParts(mailboxTarget, pendingPartsAtStart), draftKey);
        const draftTarget = inlineDraftTarget;
        const drafts = draftTarget ? consumeDrafts(draftTarget) : [];
        const actionsNote = isBtwActive ? null : queueSessionId
            ? planRunningActionsNote(queueSessionId, collectRunningActions(projectActionsRef.current))
            : null;
        const context = buildComposerContext({
            inlineComments: drafts,
            synthetic: [
                ...buildBtwSyntheticTexts({ isBtwActive, isPromotedBtwSession }).map((text) => ({ text })),
                ...syntheticParts,
                ...(actionsNote?.text ? [{ text: actionsNote.text }] : []),
            ],
            references: isBtwActive ? [] : [...sessionMentionsIn(messageToQueue)],
        }, skillInstruction);

        endPreparation();
        clearDraft(chatDraftIdentity, inputSnapshot.message);
        if (composerAttachments.length > 0) {
            clearAttachedFiles(chatDraftIdentity);
        }
        if (!isMobile) {
            composerRef.current?.focus();
        }

        try {
            await addToQueue(queueTarget, {
                content: messageToQueue,
                text: textToQueue,
                attachments: attachmentsToQueue.length > 0 ? attachmentsToQueue : undefined,
                context: context.length > 0 ? context : undefined,
                sendConfig: queueProviderId && queueModelId ? {
                    providerID: queueProviderId,
                    modelID: queueModelId,
                    variant: queueVariant ?? undefined,
                } : undefined,
            });
        } catch (error) {
            console.warn('[queue] failed to queue message:', error);
            toast.error(t('chat.queuedMessage.toast.queueFailed'));
            if (chatDraftIdentity) {
                restoreDraft(chatDraftIdentity, messageToQueue, new Set());
            } else {
                const currentInput = composerRef.current?.getSettledValue() ?? composerText.get();
                if (!currentInput) setMessage(messageToQueue);
                else useInputStore.getState().setPendingInputText(messageToQueue, 'append', mailboxTarget);
            }
            if (composerAttachments.length > 0) {
                useInputStore.getState().restoreAttachedFiles(composerAttachments, chatDraftIdentity);
            }
            if (draftTarget && drafts.length > 0) {
                useInlineCommentDraftStore.getState().restoreDrafts({ ...draftTarget, runtimeKey: queueRuntimeKey }, drafts);
            }
            if (syntheticParts.length > 0) {
                const tagged = withContextIds(syntheticParts);
                if (chatDraftIdentity) holdForDraft(chatDraftIdentity, { synthetic: tagged });
                else useInputStore.getState().setPendingSyntheticParts(tagged, mailboxTarget);
            }
            return;
        }
        if (inputMode !== 'shell') settleModelPick();
        void resumeAfterQueue().catch(console.warn);
        if (queueSessionId) actionsNote?.commit(queueSessionId);
    }, [getCurrentInputSnapshot, messageQueueTarget, isBtwActive, isPromotedBtwSession, effectiveBtwSelection, inputMode, hasDrafts, attachmentsToSend, sanitizeAttachmentsForSend, prepareReadOnSendMentions, extractInlineFileMentions, availableSkills, consumePendingSyntheticParts, mailboxTarget, inlineDraftTarget, consumeDrafts, clearAttachedFiles, chatDraftIdentity, isMobile, isMobileCommentOpen, addToQueue, currentProviderId, currentModelId, currentVariant, t, readSessionMentionsBeforeSend, sessionMentionsIn, composerText, setMessage, restoreDraft, clearDraft, waitForPendingAttachments, projectActionsRef, handleSubmitRef, sendHeldByMissingFolderRef, composerRef, holdSend]);

    queueComposerRef.current = queueComposer;

    const handleQueueMessage = React.useCallback(async (startedInDraft?: string | null) => {
        if (isMobileCommentOpen()) return;
        const draftKey = chatDraftIdentity ? getChatDraftIdentityKey(chatDraftIdentity) : null;
        if (startedInDraft !== undefined && startedInDraft !== draftKey) return;
        if (preparationsRef.current.has(draftKey)) return;
        const endPreparation = beginPreparation(preparationsRef.current, draftKey);
        try {
            await queueComposerRef.current(draftKey, endPreparation);
        } finally {
            endPreparation();
        }
    }, [chatDraftIdentity, isMobileCommentOpen, preparationsRef]);

    const restoreQueuedContext = React.useCallback((
        context: readonly QueuedContextPart[],
        owner?: QueuedContextOwner,
    ) => {
        const restoreComment = (draft: NonNullable<ReturnType<typeof draftFromContextPayload>>) => {
            const drafts = useInlineCommentDraftStore.getState();
            if (!owner) {
                if (inlineDraftTarget) drafts.addDraft(inlineDraftTarget, draft, { written: true });
                return;
            }
            if (owner.inlineDraftTarget) drafts.restoreWrittenDraft({ ...owner.inlineDraftTarget, runtimeKey: owner.runtimeKey }, draft);
        };
        const synthetic: SyntheticContextPart[] = [];
        const mentions: SessionReference[] = [];
        for (const part of context) {
            if (part.kind === 'synthetic') {
                synthetic.push({ text: part.text, synthetic: true, ...(part.id && { id: part.id }) });
                continue;
            }
            if (part.kind !== 'context') continue;
            const payload = part.metadata[CONTEXT_METADATA_KEY];

            if (payload.kind === 'session' || payload.kind === 'session-message') {
                if (part.text) mentions.push({ ...payload, contextText: part.text });
            } else {
                const draft = draftFromContextPayload(payload);
                if (draft) restoreComment(draft);
            }
        }
        rememberSessionMentions(mentions);
        if (synthetic.length > 0) {
            const tagged = withContextIds(synthetic);
            if (chatDraftIdentity) {
                holdForDraft(chatDraftIdentity, { synthetic: tagged });
            } else {
                const pending = useInputStore.getState().getPendingSyntheticParts(mailboxTarget) ?? [];
                useInputStore.getState().setPendingSyntheticParts([...pending, ...tagged], mailboxTarget);
            }
        }
    }, [chatDraftIdentity, inlineDraftTarget, mailboxTarget, rememberSessionMentions]);

    const restoreQueuedToDraft = React.useCallback((messages: readonly QueuedMessage[], runtimeKey: string) => {
        const owner: QueuedContextOwner = {
            runtimeKey,
            inlineDraftTarget,
        };
        const texts = messages
            .map((queued) => {
                const rawAttachments = queued.attachments ?? [];
                const editableAttachments = rawAttachments.filter((file) => !isSavedCopyNoteAttachment(file, rawAttachments));
                return withMissingCitations(queued.content, editableAttachments);
            })
            .filter(Boolean);
        if (texts.length > 0) restoreDraft(chatDraftIdentity, texts.join('\n\n'), new Set());
        for (const queued of messages) {
            const rawAttachments = queued.attachments ?? [];
            const editableAttachments = rawAttachments.filter((file) => !isSavedCopyNoteAttachment(file, rawAttachments));
            if (editableAttachments.length > 0) {
                useInputStore.getState().restoreAttachedFiles(editableAttachments, chatDraftIdentity);
            }
            const context = queued.context ?? [];
            restoreQueuedContext(context.filter((part) => part.kind !== 'synthetic'), owner);
            const synthetic = withContextIds(context.flatMap((part) => (
                part.kind === 'synthetic' ? [{ text: part.text, synthetic: true as const, ...(part.id && { id: part.id }) }] : []
            )));
            if (synthetic.length > 0) {
                if (chatDraftIdentity) {
                    holdForDraft(chatDraftIdentity, { synthetic });
                } else {
                    const pending = useInputStore.getState().getPendingSyntheticParts(mailboxTarget) ?? [];
                    useInputStore.getState().setPendingSyntheticParts([...pending, ...synthetic], mailboxTarget);
                }
            }
        }
    }, [chatDraftIdentity, inlineDraftTarget, mailboxTarget, restoreDraft, restoreQueuedContext]);

    const handleQueuedMessageEdit = React.useCallback((messageId: string) => {
        if (!messageQueueTarget) return;
        const editRuntimeKey = getRuntimeKey();
        const candidate = useMessageQueueStore.getState().getQueueForTarget(messageQueueTarget)
            .find((entry) => entry.id === messageId);
        if (candidate && (candidate.lane === 'steering' || candidate.submitted === true)) {
            void withdrawSteeringMessage(messageQueueTarget, messageId).then((result) => {
                if (result.status === 'delivered') {
                    toast.info(t('chat.queuedMessage.toast.steerAlreadyDelivered'));
                    return;
                }
                if (result.status !== 'withdrawn') return;
                restoreQueuedToDraft([result.message], editRuntimeKey);
                setTimeout(() => {
                    composerRef.current?.focus();
                }, 0);
            }).catch((error) => {
                console.warn('[queue] failed to withdraw the steering message:', error);
                toast.error(t('chat.queuedMessage.toast.takeFailed'));
            });
            return;
        }
        void popQueuedToInput(messageQueueTarget, messageId).then((queued) => {
            if (!queued) return;
            restoreQueuedToDraft([queued], editRuntimeKey);
            setTimeout(() => {
                composerRef.current?.focus();
            }, 0);
        }).catch((error) => {
            console.warn('[queue] failed to move the message to the composer:', error);
            toast.error(t('chat.queuedMessage.toast.takeFailed'));
        });
    }, [composerRef, messageQueueTarget, popQueuedToInput, restoreQueuedToDraft, t, withdrawSteeringMessage]);

    const handleQueuedMessageDefer = React.useCallback((messageId: string) => {
        if (!messageQueueTarget) return;
        const deferRuntimeKey = getRuntimeKey();
        const providerID = (isBtwActive ? effectiveBtwSelection.model?.providerId : currentProviderId) ?? '';
        const modelID = (isBtwActive ? effectiveBtwSelection.model?.modelId : currentModelId) ?? '';
        const variant = isBtwActive ? effectiveBtwSelection.variant : currentVariant;
        const fallbackSendConfig: QueuedMessageSendConfig | undefined = providerID && modelID
            ? (variant ? { providerID, modelID, variant } : { providerID, modelID })
            : undefined;
        void deferSteeringToFollowUp(messageQueueTarget, messageId, fallbackSendConfig).then((result) => {
            if (result.status === 'delivered') {
                toast.info(t('chat.queuedMessage.toast.steerAlreadyDelivered'));
                return;
            }
            if (result.status !== 'restore') return;
            restoreQueuedToDraft([result.message], deferRuntimeKey);
            toast.error(t('chat.queuedMessage.toast.deferFailed'));
            setTimeout(() => {
                composerRef.current?.focus();
            }, 0);
        }).catch((error) => {
            console.warn('[queue] failed to defer the steering message:', error);
            toast.error(t('chat.queuedMessage.toast.takeFailed'));
        });
    }, [
        composerRef,
        currentModelId,
        currentProviderId,
        currentVariant,
        deferSteeringToFollowUp,
        effectiveBtwSelection?.model?.modelId,
        effectiveBtwSelection?.model?.providerId,
        effectiveBtwSelection?.variant,
        isBtwActive,
        messageQueueTarget,
        restoreQueuedToDraft,
        t,
    ]);

    const handleQueuedMessageSend = React.useCallback((messageId: string) => {
        if (!messageQueueTarget) return;
        void handleSubmitRef.current({ queuedOnly: true, queuedMessageId: messageId, delivery: 'steer' });
    }, [handleSubmitRef, messageQueueTarget]);

    return {
        handleQueueMessage,
        handleQueuedMessageEdit,
        handleQueuedMessageDefer,
        handleQueuedMessageSend,
        restoreQueuedToDraft,
    };
}
