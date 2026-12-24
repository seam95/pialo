import type { useI18n } from '@/lib/i18n';
import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerSendAvailability } from './useComposerSendAvailability';
import type { useComposerSelection } from './useComposerSelection';
import type { useComposerQueueState } from './useComposerQueueState';
import type { useComposerQueueActions } from './useComposerQueueActions';
import type { useComposerPreferences } from './useComposerPreferences';
import type { useComposerPermissionSettings } from './useComposerPermissionSettings';
import type { useComposerMentionAttachments } from './useComposerMentionAttachments';
import type { useComposerLanguage } from './useComposerLanguage';
import type { useComposerInlineContext } from './useComposerInlineContext';
import type { useComposerHistorySearchState } from './useComposerHistorySearchState';
import type { useComposerExpansion } from './useComposerExpansion';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerDraftText } from './useComposerDraftText';
import type { useComposerDraftHistory } from './useComposerDraftHistory';
import type { useComposerColumn } from './useComposerColumn';
import type { useComposerAttachmentWork } from './useComposerAttachmentWork';
import React from 'react';
import { beginPreparation, type ComposerSendHandlers } from './composerSendHandlers';

import { type QueuedMessage } from '@/stores/messageQueueStore';
import { holdForDraft, readPendingPartsForSend, takeOwnPendingParts } from '@/stores/useHeldQueuedSendStore';
import { readEffortRevision } from '@/lib/modelEfforts';
import { useSessionUIStore, type SendMessageOptions, type SentMessage } from '@/sync/session-ui-store';
import { useSelectionStore } from '@/sync/selection-store';
import { useInputStore } from '@/sync/input-store';
import { ascendingId } from '@/lib/chat/ids';
import { withContextIds } from '@/sync/synthetic-context-part';
import * as sessionActions from '@/sync/session-actions';
import { useInlineCommentDraftStore, type InlineCommentDraft } from '@/stores/useInlineCommentDraftStore';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { createChatDraftIdentity, getChatDraftIdentityKey, type ChatDraftIdentity } from '@/lib/chatDraftPersistence';
import { useBtwStore } from '@/stores/useBtwStore';
import { usePlanModeStore } from '@/stores/usePlanModeStore';
import { BtwCreateCancelledError, buildBtwSyntheticTexts, btwPendingComposerKey, preparePendingBtwSend, startBtwSession } from '@/lib/btw';
import { openBtwTab } from '../../btw/openBtwTab';
import { toast } from '@/components/ui';
import { collectRunningActions, planRunningActionsNote } from '../../lib/runningActionsNote';
import { type FormRequest } from '@/lib/pi/model';
import { piClient } from '@/lib/pi/client';
import { buildSkillMentionInstruction } from '@/lib/skillMentionInstruction';
import { useAuthSessionStore } from '@/lib/runtime-auth-expiry';
import { trackUnconfirmedSend } from '@/lib/unconfirmedSends';
import { filterMissingInlineAttachments } from '../../composer/attachments/inlineMentionAttachments';
import { buildOutgoingMessage } from '../../composer/submit/buildOutgoingMessage';
import { planLocalSlashCommand } from '../../composer/submit/slashCommands';
import { buildChatInputHistorySubmissions } from '../../inputHistory';
import type { ChatInputProps, SubmitOptions } from './chatInputProps';
import { runComposerActionCommand } from './runComposerActionCommand';
import type { MobileComposerShell } from '../state/useMobileComposerShell';
import { collectInlineSkillMentions } from './composerMentionTokens';
import { handleComposerSendFailure } from './handleComposerSendFailure';
import { createComposerSubmitErrorMessage } from './createComposerSubmitErrorMessage';

type Dependencies = {
    i18n: Pick<ReturnType<typeof useI18n>, 't'>;
    attachmentWork: Pick<ReturnType<typeof useComposerAttachmentWork>, 'waitForPendingAttachments'>;
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'confirmedMentionsRef' | 'setMessage' | 'currentChatDraftIdentityRef' | 'composerText'>;
    historySearchState: Pick<ReturnType<typeof useComposerHistorySearchState>, 'setPromptHistorySearch'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    column: Pick<ReturnType<typeof useComposerColumn>, 'openTimelineDialog'>;
    sending: Pick<ReturnType<typeof useSessionUIStore.getState>, 'sendMessage'>;
    inlineContext: Pick<ReturnType<typeof useComposerInlineContext>, 'isMobileCommentOpen' | 'hasDrafts' | 'attachmentsToSend' | 'inlineDraftTarget' | 'consumeDrafts'>;
    sendHandlers: Pick<ComposerSendHandlers, 'preparationsRef' | 'handleQueueMessageRef'>;
    sendAvailability: Pick<ReturnType<typeof useComposerSendAvailability>, 'pendingFirstSend' | 'composerQueuedMessages' | 'getCurrentInputSnapshot' | 'hasQueuedMessages'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'isBtwActive' | 'currentSessionId' | 'btwPanel' | 'btwPanelSessionId' | 'btwTakesComposer' | 'newSessionDraftOpen' | 'newSessionDraft' | 'btwDirectory' | 'currentSessionDirectoryForSync' | 'currentDirectory' | 'attachedFiles' | 'inputMode' | 'btwSessionId' | 'activeRuntimeKey' | 'chatDraftIdentity' | 'immediateBtwSubmitRef' | 'sendHeldByMissingFolder' | 'setReviewDialogOpen' | 'consumePendingSyntheticParts' | 'isPromotedBtwSession' | 'projectActionsRef' | 'clearAttachedFiles' | 'btwComposerSessionId' | 'sessionFolder'>;
    queueState: Pick<ReturnType<typeof useComposerQueueState>, 'messageQueueTarget' | 'takeForSend'>;
    selection: Pick<ReturnType<typeof useComposerSelection>, 'effectiveBtwSelection' | 'currentProviderId' | 'currentModelId' | 'currentVariant' | 'mailboxTarget'>;
    language: Pick<ReturnType<typeof useComposerLanguage>, 'readSessionMentionsBeforeSend' | 'availableSkills' | 'sessionMentionsIn'>;
    preferences: Pick<ReturnType<typeof useComposerPreferences>, 'isMobile'>;
    expansion: Pick<ReturnType<typeof useComposerExpansion>, 'setExpandedInput'>;
    permissionSettings: Pick<ReturnType<typeof useComposerPermissionSettings>, 'pendingBtwPermissionMode'>;
    draftHistory: Pick<ReturnType<typeof useComposerDraftHistory>, 'handoffDraft' | 'restoreDraft' | 'persistDraftImmediately' | 'clearDraft' | 'messageHistory' | 'migrateDraft'>;
    mobileShell: { mobileShell: Pick<MobileComposerShell, 'holdSend'> };
    queueActions: Pick<ReturnType<typeof useComposerQueueActions>, 'restoreQueuedToDraft'>;
    props: Pick<ChatInputProps, 'scrollToBottom'>;
    mentionAttachments: Pick<ReturnType<typeof useComposerMentionAttachments>, 'prepareReadOnSendMentions' | 'extractInlineFileMentions' | 'sanitizeAttachmentsForSend'>;
};

export function useComposerSubmission({
    i18n, attachmentWork, draftText, historySearchState, editorState, column, sending, inlineContext,
    sendHandlers, sendAvailability, sessionScope, queueState, selection,
    language, preferences, expansion, permissionSettings, draftHistory, mobileShell: mobile, queueActions, props,
    mentionAttachments,
}: Dependencies) {
    const { t } = i18n;
    const { waitForPendingAttachments } = attachmentWork;
    const { confirmedMentionsRef, setMessage, currentChatDraftIdentityRef, composerText } = draftText;
    const { setPromptHistorySearch } = historySearchState;
    const { composerRef } = editorState;
    const { openTimelineDialog } = column;
    const { sendMessage } = sending;
    const { isMobileCommentOpen, hasDrafts, attachmentsToSend, inlineDraftTarget, consumeDrafts } = inlineContext;
    const { preparationsRef, handleQueueMessageRef } = sendHandlers;
    const { pendingFirstSend, composerQueuedMessages, getCurrentInputSnapshot, hasQueuedMessages } = sendAvailability;
    const {
        isBtwActive, currentSessionId, btwPanel, btwPanelSessionId, btwTakesComposer, newSessionDraftOpen, newSessionDraft, btwDirectory,
        currentSessionDirectoryForSync, currentDirectory, attachedFiles, inputMode, btwSessionId,
        activeRuntimeKey, chatDraftIdentity, immediateBtwSubmitRef, sendHeldByMissingFolder,
        setReviewDialogOpen, consumePendingSyntheticParts, isPromotedBtwSession, projectActionsRef,
        clearAttachedFiles, btwComposerSessionId, sessionFolder,
    } = sessionScope;
    const { messageQueueTarget, takeForSend } = queueState;
    const {
        effectiveBtwSelection, currentProviderId, currentModelId, currentVariant,
        mailboxTarget,
    } = selection;
    const {
        readSessionMentionsBeforeSend, availableSkills, sessionMentionsIn,
    } = language;
    const { isMobile } = preferences;
    const { holdSend } = mobile.mobileShell;
    const { setExpandedInput } = expansion;
    const { pendingBtwPermissionMode } = permissionSettings;
    const { handoffDraft, restoreDraft, persistDraftImmediately, clearDraft, messageHistory, migrateDraft } = draftHistory;
    const { restoreQueuedToDraft } = queueActions;
    const { scrollToBottom } = props;
    const {
        prepareReadOnSendMentions, extractInlineFileMentions,
        sanitizeAttachmentsForSend,
    } = mentionAttachments;

    const draftKey = chatDraftIdentity ? getChatDraftIdentityKey(chatDraftIdentity) : null;
    const getSubmitErrorMessage = createComposerSubmitErrorMessage(t);
    const submitComposerRef = React.useRef<(options: SubmitOptions | undefined, endPreparation: () => void) => Promise<void>>(async () => {});
    const submitComposer = async (options: SubmitOptions | undefined, endPreparation: () => void) => {
        const submitRuntimeKey = getRuntimeKey();
        if (isMobileCommentOpen()) return;
        if (options?.startedInDraft !== undefined && options.startedInDraft !== draftKey) return;
        const pendingPartsAtStart = readPendingPartsForSend(mailboxTarget, draftKey);
        const composerTextAtStart = options?.composerTextAtStart ?? composerText.get();
        const resumed = { ...options, startedInDraft: draftKey, composerTextAtStart };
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
            return submitComposerRef.current({ ...options, startedInDraft: draftKey }, endPreparation);
        }
        if (await waitForPendingAttachments()) {
            return submitComposerRef.current(resumed, endPreparation);
        }
        const btwTargetParentId = btwPanelSessionId ?? currentSessionId;
        if (isBtwActive && btwTargetParentId && (btwPanel.creating || useBtwStore.getState().byParent[btwTargetParentId]?.pendingSend)) return;
        if (pendingFirstSend) return;
        const queuedOnly = options?.queuedOnly ?? false;
        const queuedMessageId = options?.queuedMessageId;
        const delivery = options?.delivery === 'steer' ? 'steer' : undefined;
        const capturedTarget = messageQueueTarget;
        const capturedDraftSnapshot = newSessionDraftOpen ? { ...newSessionDraft } : null;
        const queuedProjection = queuedMessageId
            ? composerQueuedMessages.filter((message) => message.id === queuedMessageId)
            : composerQueuedMessages;
        const capturedSendConfig = queuedOnly ? queuedProjection[0]?.sendConfig : undefined;
        const providerIdToSend = capturedSendConfig?.providerID ?? (isBtwActive ? effectiveBtwSelection.model?.providerId : currentProviderId);
        const modelIdToSend = capturedSendConfig?.modelID ?? (isBtwActive ? effectiveBtwSelection.model?.modelId : currentModelId);
        const variantToSend = capturedSendConfig ? capturedSendConfig.variant : isBtwActive ? effectiveBtwSelection.variant : currentVariant;
        const effortRevision = providerIdToSend && modelIdToSend
            ? readEffortRevision(providerIdToSend, modelIdToSend)
            : undefined;
        const inputSnapshot = options?.presetText != null
            ? {
                message: options.presetText,
                hasContent: options.presetText.trim().length > 0 || hasDrafts,
            }
            : getCurrentInputSnapshot();
        const takenComposerText = options?.presetText != null ? composerTextAtStart : inputSnapshot.message;
        if (!queuedOnly && !(await readSessionMentionsBeforeSend(inputSnapshot.message))) return;

        if (queuedOnly) {
            if (!composerQueuedMessages.some((message) => !queuedMessageId || message.id === queuedMessageId) || !messageQueueTarget) return;
        } else if ((!inputSnapshot.hasContent && !hasQueuedMessages) || (!currentSessionId && !newSessionDraftOpen)) {
            return;
        }

        let commandPlan = !queuedOnly && inputSnapshot.hasContent
            ? planLocalSlashCommand(inputSnapshot.message, inputMode, hasDrafts, Boolean(currentSessionId))
            : null;
        if (commandPlan?.command.name === 'handoff-review' && (isMobile)) commandPlan = null;

        if (commandPlan?.kind === 'prompt' && commandPlan.command.name === 'btw' && currentSessionId) {
            const argument = commandPlan.command.argument.trim();
            const directory = btwDirectory ?? currentSessionDirectoryForSync ?? currentDirectory;
            const parentId = btwTargetParentId ?? currentSessionId;
            const btwBusy = btwPanel.creating || btwPanel.destroying || btwPanel.promoting
                || Boolean(useBtwStore.getState().byParent[parentId]?.pendingSend);
            if (btwBusy) {
                if (!isBtwActive && !btwTakesComposer && directory) {
                    openBtwTab(directory, parentId);
                }
                return;
            }

            if (!isBtwActive) {
                if (!btwTakesComposer && !directory) return;
                const livePanel = useBtwStore.getState().byParent[parentId];
                const hasExistingFork = Boolean(btwSessionId || livePanel?.replacing);
                const replaceExisting = Boolean(hasExistingFork && argument);
                const targetComposerId = (!hasExistingFork || replaceExisting)
                    ? btwPendingComposerKey(parentId)
                    : btwSessionId ?? btwPendingComposerKey(parentId);
                const targetIdentity = createChatDraftIdentity(activeRuntimeKey, directory, targetComposerId);
                if (targetIdentity) useInputStore.getState().moveAttachedFiles(chatDraftIdentity, targetIdentity);
                if (btwTakesComposer) {
                    useBtwStore.getState().setPanelState(
                        parentId,
                        replaceExisting
                            ? { collapsed: false, pending: true, replacing: true }
                            : livePanel?.replacing && !livePanel.creating
                                ? { collapsed: false, pending: false, replacing: false }
                                : btwSessionId
                                    ? { collapsed: false }
                                    : { collapsed: false, pending: true },
                    );
                } else if (directory) {
                    openBtwTab(directory, parentId, { pending: !hasExistingFork || replaceExisting, replacing: replaceExisting });
                }
                useInputStore.getState().requestBtwComposer({
                    parentSessionId: parentId,
                    text: argument,
                    autoSubmit: Boolean(argument),
                    replaceExisting,
                });
                endPreparation();
                setMessage('');
                persistDraftImmediately(chatDraftIdentity, '');
                messageHistory.reset();
                return;
            }

            const targetComposerId = btwSessionId ?? btwPendingComposerKey(parentId);
            const targetIdentity = createChatDraftIdentity(activeRuntimeKey, directory, targetComposerId);
            endPreparation();
            handoffDraft(targetIdentity, argument || null);
            useInputStore.getState().moveAttachedFiles(chatDraftIdentity, targetIdentity);
            if (argument && targetIdentity) immediateBtwSubmitRef.current = { identity: targetIdentity, text: argument };
            if (btwSessionId) {
                useBtwStore.getState().setPanelState(parentId, { collapsed: false });
                return;
            }
            useBtwStore.getState().setPanelState(parentId, { pending: true, creating: false, collapsed: false });
            return;
        }

        const exitFailedReplacement = () => {
            if (isBtwActive && !btwSessionId && btwTargetParentId && useBtwStore.getState().byParent[btwTargetParentId]?.replacing) {
                useBtwStore.getState().setPanelState(btwTargetParentId, { pending: false, replacing: false, pendingSend: undefined });
            }
        };

        if (useAuthSessionStore.getState().state !== 'ok') {
            exitFailedReplacement();
            toast.error(t('sessionAuth.expired.sendBlocked'));
            return;
        }

        if (sendHeldByMissingFolder()) return;

        const confirmedMentionsSnapshot = new Set(confirmedMentionsRef.current);
        const restoreComposerText = (target: ChatDraftIdentity | null = chatDraftIdentity) => {
            if (queuedOnly || !inputSnapshot.message) return;
            restoreDraft(target, inputSnapshot.message, confirmedMentionsSnapshot);
        };

        if (!providerIdToSend || !modelIdToSend) {
            exitFailedReplacement();
            console.warn('Cannot send message: provider or model not selected');
            toast.error(t('chat.chatInput.toast.noModelSelected'));
            return;
        }

        let deferredQuestions: readonly FormRequest[] = [];
        if (currentSessionId && !queuedOnly && !isBtwActive && !commandPlan) {
            const [deniedPermissions, forms] = await Promise.all([
                sessionActions.dismissOpenPermissionsForSession(currentSessionId),
                sessionActions.dismissOpenFormsForSession(currentSessionId, { deferQuestions: inputMode !== 'shell' }),
            ]);
            if ((deniedPermissions || forms.dismissed) && delivery !== 'steer' && forms.deferred.length === 0) {
                endPreparation();
                void handleQueueMessageRef.current(draftKey);
                return;
            }
            deferredQuestions = forms.deferred;
        }

        if (commandPlan?.kind === 'action' && commandPlan.command.name === 'plan' && isBtwActive) {
            endPreparation();
            toast.error(t('chat.planMode.toggleFailed'));
            return;
        }

        if (commandPlan?.kind === 'action' && (currentSessionId || commandPlan.command.name === 'plan')) {
            endPreparation();
            await runComposerActionCommand({
                setMessage, confirmedMentionsRef, persistDraftImmediately, chatDraftIdentity, messageHistory,
                setPromptHistorySearch, isBtwActive, setExpandedInput, isMobile, composerRef,
                currentSessionId, scrollToBottom, openTimelineDialog, setReviewDialogOpen, currentProviderId,
                currentModelId, currentVariant, t, currentDirectory, getSubmitErrorMessage,
                commandPlan, capturedSendConfig, restoreComposerText,
            });
            return;
        }

        const planPromptMode = !isBtwActive && commandPlan?.kind === 'prompt' && commandPlan.command.name === 'plan';
        if (isBtwActive && commandPlan?.kind === 'prompt' && commandPlan.command.name === 'plan') {
            endPreparation();
            toast.error(t('chat.planMode.toggleFailed'));
            return;
        }
        const effectiveComposerMessage = planPromptMode && commandPlan ? commandPlan.command.argument : inputSnapshot.message;
        let confirmedPlanLeafId: string | undefined;
        if (planPromptMode && currentSessionId) {
            const planStore = usePlanModeStore.getState();
            const planDirectory = currentSessionDirectoryForSync ?? currentDirectory ?? undefined;
            const existingPlan = planStore.getSessionPlan(currentSessionId, submitRuntimeKey);
            let confirmedPlan = existingPlan?.status === 'planning'
                ? existingPlan
                : null;
            if (!confirmedPlan) {
                try {
                    confirmedPlan = await planStore.setSessionPlanMode(currentSessionId, true, planDirectory, submitRuntimeKey);
                } catch (error) {
                    endPreparation();
                    toast.error(getSubmitErrorMessage(error, t('chat.planMode.toggleFailed')));
                    return;
                }
            } else if (!confirmedPlan.leafId) {
                confirmedPlan = await planStore.loadSessionPlan(currentSessionId, planDirectory, submitRuntimeKey);
            }
            if (!confirmedPlan || confirmedPlan.status !== 'planning' || !confirmedPlan.leafId) {
                endPreparation();
                toast.error(t('chat.planMode.toggleFailed'));
                return;
            }
            confirmedPlanLeafId = confirmedPlan.leafId;
        }

        let sendMessageOptions: SendMessageOptions | undefined;
        if (isBtwActive && btwSessionId && btwDirectory) {
            sendMessageOptions = {
                target: { runtimeKey: submitRuntimeKey, sessionId: btwSessionId, directory: btwDirectory },
                sessionId: btwSessionId,
                directory: btwDirectory,
            };
        } else if (capturedTarget || capturedDraftSnapshot || delivery) {
            sendMessageOptions = {};
            if (capturedTarget) sendMessageOptions.target = capturedTarget;
            if (capturedDraftSnapshot) sendMessageOptions.draftSnapshot = capturedDraftSnapshot;
        }
        if (delivery && sendMessageOptions) sendMessageOptions.delivery = queuedOnly ? 'sendQueued' : delivery;
        sendMessageOptions = { ...sendMessageOptions, userInitiated: true, recordEffort: !isBtwActive && !queuedOnly, effortRevision };
        if (planPromptMode && !currentSessionId && newSessionDraftOpen) {
            sendMessageOptions.planMode = true;
        }
        if (confirmedPlanLeafId) {
            sendMessageOptions.expectedLeafId = confirmedPlanLeafId;
        }
        let sent: SentMessage | undefined;
        if (deferredQuestions.length > 0) sendMessageOptions.onSent = (route) => { sent = route; };

        const reservedFilenames = new Set([
            ...attachedFiles.map((attachment) => attachment.filename),
            ...queuedProjection.flatMap((queued) => queued.attachments?.map((attachment) => attachment.filename) ?? []),
        ]);
        const readOnSendMentions = await prepareReadOnSendMentions(
            !isBtwActive && !queuedOnly && inputSnapshot.hasContent ? [inputSnapshot.message] : [],
            reservedFilenames,
            submitRuntimeKey,
            attachedFiles,
        );
        if (readOnSendMentions.status === 'runtime-changed') return;
        if (readOnSendMentions.status === 'failed') {
            toast.error(t('chat.chatInput.toast.attachNamedFailed', { name: readOnSendMentions.filename }));
            return;
        }
        const preparedMentions = readOnSendMentions.prepared;

        let queuedMessagesToSend: QueuedMessage[] = [];
        if (capturedTarget && hasQueuedMessages && !commandPlan) {
            try {
                queuedMessagesToSend = await takeForSend(capturedTarget, queuedMessageId);
            } catch (error) {
                console.warn('[queue] failed to take queued messages for sending:', error);
                toast.error(t('chat.queuedMessage.toast.takeFailed'));
                return;
            }
            if (queuedOnly && queuedMessagesToSend.length === 0) return;
        }

        const sentAttachedFiles = attachmentsToSend(inputSnapshot.message);
        const historySubmissions = buildChatInputHistorySubmissions({
            inputMode,
            queuedMessages: queuedMessagesToSend,
            composerText: inputSnapshot.message,
            composerAttachments: sentAttachedFiles,
            includeComposer: !queuedOnly && inputSnapshot.hasContent,
        });
        if (historySubmissions?.length) {
            sendMessageOptions = { ...sendMessageOptions, historySubmissions };
        }

        const syntheticParts = isBtwActive || queuedOnly
            ? []
            : withContextIds(takeOwnPendingParts(pendingPartsAtStart, consumePendingSyntheticParts(mailboxTarget, pendingPartsAtStart), draftKey));
        queuedMessagesToSend = queuedMessagesToSend.map((queued) => ({
            ...queued,
            context: queued.context?.map((part) => (part.kind === 'synthetic' ? { ...part, id: part.id ?? ascendingId('msg') } : part)),
        }));
        const consumedDraftTarget = inlineDraftTarget;
        const consumedDraftRuntimeKey = getRuntimeKey();
        const drafts: InlineCommentDraft[] = consumedDraftTarget
            ? consumeDrafts(consumedDraftTarget)
            : [];
        const restoreConsumedContext = (owner: ChatDraftIdentity | null = chatDraftIdentity) => {
            if (consumedDraftTarget && drafts.length > 0) {
                useInlineCommentDraftStore.getState().restoreDrafts({ ...consumedDraftTarget, runtimeKey: consumedDraftRuntimeKey }, drafts);
            }
            if (syntheticParts.length > 0) {
                if (owner) holdForDraft(owner, { synthetic: syntheticParts });
                else {
                    const inputState = useInputStore.getState();
                    inputState.setPendingSyntheticParts([...syntheticParts, ...(inputState.getPendingSyntheticParts(mailboxTarget) ?? [])], mailboxTarget);
                }
            }
        };
        const restoreConsumedInput = () => {
            restoreConsumedContext();
            restoreComposerText();
            if (!queuedOnly && attachedFiles.length > 0) {
                useInputStore.getState().restoreAttachedFiles(attachedFiles, chatDraftIdentity);
            }
        };

        const availableSkillNames = new Set(
            availableSkills.map((skill) => skill.name),
        );

        const _sentComposerText = !queuedOnly && inputSnapshot.hasContent ? inputSnapshot.message : '';
        const outgoing = buildOutgoingMessage({
            queued: queuedMessagesToSend,
            composerText: !queuedOnly && inputSnapshot.hasContent ? effectiveComposerMessage : null,
            composerAttachments: sentAttachedFiles,
            inlineComments: drafts,
            synthetic: [
                ...buildBtwSyntheticTexts({ isBtwActive, isPromotedBtwSession }).map((text) => ({ text })),
                ...syntheticParts,
            ],
            references: isBtwActive ? [] : (
                !queuedOnly && inputSnapshot.hasContent ? sessionMentionsIn(inputSnapshot.message) : []
            ),
        }, {
            extractFileMentions: (text) => {
                if (isBtwActive) return { text, attachments: [] };
                const { sanitizedText, attachments } = extractInlineFileMentions(text, preparedMentions);
                return { text: sanitizedText, attachments };
            },
            sanitizeAttachments: sanitizeAttachmentsForSend,
            collectSkillNames: (text) => collectInlineSkillMentions(text, availableSkillNames),
        });

        const primaryText = outgoing.primaryText;
        if (isBtwActive || isPromotedBtwSession) {
            sendMessageOptions = { ...sendMessageOptions, displayText: primaryText };
        }
        const { primaryAttachments, additionalParts, skillNames } = outgoing;

        if (outgoing.isEmpty) return;

        const actionsNote = isBtwActive ? null : planRunningActionsNote(currentSessionId ?? null, collectRunningActions(projectActionsRef.current));
        if (actionsNote?.text) additionalParts.push({ text: actionsNote.text, synthetic: true });

        if (skillNames.length > 0) {
            sendMessageOptions = {
                ...sendMessageOptions,
                skills: { names: skillNames, instructionFor: buildSkillMentionInstruction },
            };
        }

        // external: #3898 the host rejects the entire prompt when an inline file mention does not exist.
        const { sendable: sendableAttachments } = await filterMissingInlineAttachments(
            primaryAttachments,
            piClient,
        );

        const unconfirmedSend = !queuedOnly && !isBtwActive && chatDraftIdentity && inputSnapshot.message
            ? trackUnconfirmedSend({
                identity: chatDraftIdentity,
                text: inputSnapshot.message,
                confirmedMentions: confirmedMentionsSnapshot,
                attachmentNames: sentAttachedFiles.map((file) => file.filename),
            })
            : null;
        if (unconfirmedSend) sendMessageOptions = { ...sendMessageOptions, progress: unconfirmedSend.progress };

        endPreparation();
        if (!queuedOnly) {
            clearDraft(chatDraftIdentity, takenComposerText);
            messageHistory.reset();
            setPromptHistorySearch(null);
            if (attachedFiles.length > 0) {
                clearAttachedFiles(chatDraftIdentity);
            }
            if (!isBtwActive) setExpandedInput(false);
        }

        if (isMobile) {
            composerRef.current?.blur();
        }

        const expandOutgoingSnippets = async () => {};
        let pendingBtwSend: symbol | null = null;
        if (isBtwActive && !btwSessionId && btwTargetParentId) {
            pendingBtwSend = await preparePendingBtwSend(btwTargetParentId, submitRuntimeKey, expandOutgoingSnippets);
            if (!pendingBtwSend) {
                if (getRuntimeKey() !== submitRuntimeKey) restoreComposerText();
                return;
            }
        } else {
            await expandOutgoingSnippets();
        }
        const ownsPendingBtwSend = () => Boolean(pendingBtwSend && btwTargetParentId
            && useBtwStore.getState().byParent[btwTargetParentId]?.pendingSend === pendingBtwSend);

        const allAttachments = [
            ...sendableAttachments,
            ...additionalParts.flatMap(p => p.attachments ?? []),
        ];

        scrollToBottom?.();

        if (isBtwActive && !btwSessionId && btwTargetParentId && btwComposerSessionId) {
            const targetDirectory = useSessionUIStore.getState().getDirectoryForSession(btwTargetParentId)
                || currentDirectory
                || null;
            if (!targetDirectory) {
                const wasReplacing = Boolean(useBtwStore.getState().byParent[btwTargetParentId]?.replacing);
                useBtwStore.getState().setPanelState(btwTargetParentId, {
                    pendingSend: undefined,
                    ...(wasReplacing ? { pending: false, replacing: false } : {}),
                });
                restoreConsumedInput();
                toast.error(t('chat.btw.toast.createFailed'));
                return;
            }
            try {
                const fork = await startBtwSession({
                    parentSessionId: btwTargetParentId,
                    expectedRuntimeKey: submitRuntimeKey,
                    question: primaryText,
                    directory: targetDirectory,
                    providerID: providerIdToSend,
                    modelID: modelIdToSend,
                    variant: variantToSend,
                    attachments: sendableAttachments,
                    additionalParts,
                    skills: sendMessageOptions?.skills,
                    permissionMode: pendingBtwPermissionMode,
                });
                if (!ownsPendingBtwSend()) return;
                if (getRuntimeKey() !== submitRuntimeKey) {
                    useBtwStore.getState().clearPanelState(btwTargetParentId);
                    return;
                }
                const forkDirectory = fork.directory ?? targetDirectory;
                const forkIdentity = createChatDraftIdentity(activeRuntimeKey, forkDirectory, fork.id);
                migrateDraft(chatDraftIdentity, forkIdentity);
                useInputStore.getState().moveAttachedFiles(chatDraftIdentity, forkIdentity);
                if (inlineDraftTarget) {
                    const drafts = useInlineCommentDraftStore.getState();
                    drafts.restoreDrafts({ directory: forkDirectory, sessionKey: fork.id }, drafts.consumeDrafts(inlineDraftTarget));
                }
                useBtwStore.getState().setPanelState(btwTargetParentId, { pending: false, creating: false, replacing: false, pendingSend: undefined });
                useSelectionStore.getState().clearSessionSelections(btwComposerSessionId);
                scrollToBottom?.();
            } catch (error) {
                if (error instanceof BtwCreateCancelledError) {
                    if (ownsPendingBtwSend()) {
                        useBtwStore.getState().clearPanelState(btwTargetParentId);
                    }
                    return;
                }
                if (!ownsPendingBtwSend()) return;
                if (getRuntimeKey() !== submitRuntimeKey) {
                    useBtwStore.getState().clearPanelState(btwTargetParentId);
                    restoreComposerText();
                    return;
                }
                useBtwStore.getState().setPanelState(btwTargetParentId, { pending: true, creating: false, collapsed: false, pendingSend: undefined });
                restoreConsumedInput();
                toast.error(getSubmitErrorMessage(error, t('chat.btw.toast.createFailed')));
            }
            return;
        }

        const restoreTakenMessages = () => {
            if (queuedMessagesToSend.length > 0) {
                restoreQueuedToDraft(queuedMessagesToSend, submitRuntimeKey);
            }
        };
        const sendPromise = sendMessage(
            primaryText,
            providerIdToSend,
            modelIdToSend,
            sendableAttachments,
            additionalParts.length > 0 ? additionalParts : undefined,
            variantToSend,
            inputMode,
            sendMessageOptions,
        );
        void sendPromise.then(() => {
            if (deferredQuestions.length > 0 && getRuntimeKey() === submitRuntimeKey) {
                void sessionActions.deferQuestionsAfterSend(deferredQuestions, sent);
            }
            if (isBtwActive) return;
            const sessionState = useSessionUIStore.getState();
            const linkTargetSessionId = currentSessionId ?? sessionState.currentSessionId;
            if (linkTargetSessionId) {
                actionsNote?.commit(linkTargetSessionId);
            }
        }).catch((error) => {
            restoreTakenMessages();
            handleComposerSendFailure(error, {
                currentChatDraftIdentityRef, handoffDraft, chatDraftIdentity, composerText, restoreDraft, t,
                sessionFolder, isBtwActive, allAttachments, submitRuntimeKey, restoreConsumedContext,
                restoreComposerText,
            });
        }).finally(() => unconfirmedSend?.settle());

        if (!isMobile) {
            composerRef.current?.focus();
        }
    };

    submitComposerRef.current = submitComposer;

    const handleSubmit = async (options?: SubmitOptions) => {
        if (isMobileCommentOpen()) return;
        if (options?.startedInDraft !== undefined && options.startedInDraft !== draftKey) return;
        const presetText = options?.presetText;
        const preparationKey = options?.queuedOnly
            ? JSON.stringify([draftKey, options.queuedMessageId ?? null])
            : draftKey;
        const preparing = preparationsRef.current.get(preparationKey);
        if (preparing) {
            if (presetText !== undefined && presetText !== preparing.presetText) {
                const draft = getCurrentInputSnapshot().message;
                const trimmed = draft.trimEnd();
                setMessage(
                    presetText.includes(draft.trim())
                        ? presetText
                        : trimmed.length > 0
                            ? `${trimmed}\n\n${presetText}`
                            : presetText,
                );
            }
            return;
        }
        const endPreparation = beginPreparation(preparationsRef.current, preparationKey, presetText);
        try {
            await submitComposer(options, endPreparation);
        } finally {
            endPreparation();
        }
    };

    return { handleSubmit };
}
