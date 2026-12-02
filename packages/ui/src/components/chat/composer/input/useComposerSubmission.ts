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
import type { ComposerSendHandlers } from './composerSendHandlers';

import { type QueuedMessage } from '@/stores/messageQueueStore';
import { readEffortRevision } from '@/lib/modelEfforts';
import { useSessionUIStore, type SendMessageOptions, type SentMessage } from '@/sync/session-ui-store';
import { useSelectionStore } from '@/sync/selection-store';
import { useInputStore } from '@/sync/input-store';
import * as sessionActions from '@/sync/session-actions';
import { useInlineCommentDraftStore, type InlineCommentDraft } from '@/stores/useInlineCommentDraftStore';
import { loadMagicPrompts } from '@/lib/magicPrompts';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { createChatDraftIdentity, type ChatDraftIdentity } from '@/lib/chatDraftPersistence';
import { useBtwStore } from '@/stores/useBtwStore';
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
import { buildCommandVariables, canRunCommand, findMagicPromptCommand, planLocalSlashCommand } from '../../composer/submit/slashCommands';
import { buildChatInputHistorySubmissions } from '../../inputHistory';
import type { ChatInputProps, SubmitOptions } from './chatInputProps';
import { runComposerActionCommand } from './runComposerActionCommand';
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
    sendHandlers: Pick<ComposerSendHandlers, 'handleSubmitRef'>;
    sendAvailability: Pick<ReturnType<typeof useComposerSendAvailability>, 'pendingFirstSend' | 'composerQueuedMessages' | 'getCurrentInputSnapshot' | 'hasQueuedMessages'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'isBtwActive' | 'currentSessionId' | 'btwPanel' | 'btwPanelSessionId' | 'btwTakesComposer' | 'newSessionDraftOpen' | 'newSessionDraft' | 'btwDirectory' | 'currentSessionDirectoryForSync' | 'currentDirectory' | 'attachedFiles' | 'inputMode' | 'btwSessionId' | 'activeRuntimeKey' | 'chatDraftIdentity' | 'immediateBtwSubmitRef' | 'sendHeldByMissingFolder' | 'setReviewDialogOpen' | 'consumePendingSyntheticParts' | 'isPromotedBtwSession' | 'projectActionsRef' | 'clearAttachedFiles' | 'btwComposerSessionId' | 'sessionFolder'>;
    queueState: Pick<ReturnType<typeof useComposerQueueState>, 'messageQueueTarget' | 'takeForSend'>;
    selection: Pick<ReturnType<typeof useComposerSelection>, 'effectiveBtwSelection' | 'currentProviderId' | 'currentModelId' | 'currentVariant' | 'mailboxTarget'>;
    language: Pick<ReturnType<typeof useComposerLanguage>, 'readSessionMentionsBeforeSend' | 'availableSkills' | 'sessionMentionsIn'>;
    preferences: Pick<ReturnType<typeof useComposerPreferences>, 'isMobile'>;
    expansion: Pick<ReturnType<typeof useComposerExpansion>, 'setExpandedInput'>;
    permissionSettings: Pick<ReturnType<typeof useComposerPermissionSettings>, 'pendingBtwPermissionMode'>;
    draftHistory: Pick<ReturnType<typeof useComposerDraftHistory>, 'handoffDraft' | 'restoreDraft' | 'persistDraftImmediately' | 'messageHistory' | 'migrateDraft'>;
    queueActions: Pick<ReturnType<typeof useComposerQueueActions>, 'handleQueueMessage'>;
    props: Pick<ChatInputProps, 'scrollToBottom'>;
    mentionAttachments: Pick<ReturnType<typeof useComposerMentionAttachments>, 'prepareReadOnSendMentions' | 'extractInlineFileMentions' | 'sanitizeAttachmentsForSend'>;
};

export function useComposerSubmission({
    i18n, attachmentWork, draftText, historySearchState, editorState, column, sending, inlineContext,
    sendHandlers, sendAvailability, sessionScope, queueState, selection,
    language, preferences, expansion, permissionSettings, draftHistory, queueActions, props,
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
    const { handleSubmitRef } = sendHandlers;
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
    const { setExpandedInput } = expansion;
    const { pendingBtwPermissionMode } = permissionSettings;
    const { handoffDraft, restoreDraft, persistDraftImmediately, messageHistory, migrateDraft } = draftHistory;
    const { handleQueueMessage } = queueActions;
    const { scrollToBottom } = props;
    const {
        prepareReadOnSendMentions, extractInlineFileMentions,
        sanitizeAttachmentsForSend,
    } = mentionAttachments;

    const getSubmitErrorMessage = createComposerSubmitErrorMessage(t);
    const handleSubmit = async (options?: SubmitOptions) => {
        const submitRuntimeKey = getRuntimeKey();
        if (isMobileCommentOpen()) return;
        if (await waitForPendingAttachments()) {
            void handleSubmitRef.current(options);
            return;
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
        const magicPromptDirectory = isBtwActive
            ? btwDirectory ?? currentSessionDirectoryForSync ?? currentDirectory
            : capturedTarget || !capturedDraftSnapshot
                ? capturedTarget?.directory ?? currentDirectory
                : capturedDraftSnapshot.target === 'chat'
                    ? null
                    : capturedDraftSnapshot.bootstrapPendingDirectory ?? capturedDraftSnapshot.directoryOverride ?? currentDirectory;
        const inputSnapshot = options?.presetText != null
            ? {
                message: options.presetText,
                hasContent: options.presetText.trim().length > 0 || attachedFiles.length > 0 || hasDrafts,
            }
            : getCurrentInputSnapshot();
        if (!queuedOnly && !(await readSessionMentionsBeforeSend(inputSnapshot.message))) return;

        if (queuedOnly) {
            if (!composerQueuedMessages.some((message) => !queuedMessageId || message.id === queuedMessageId) || !messageQueueTarget) return;
        } else if ((!inputSnapshot.hasContent && !hasQueuedMessages) || (!currentSessionId && !newSessionDraftOpen)) {
            return;
        }

        let commandPlan = !queuedOnly && inputSnapshot.hasContent
            ? planLocalSlashCommand(inputSnapshot.message, inputMode, hasDrafts, Boolean(currentSessionId))
            : null;
        if (commandPlan?.kind === 'prompt') {
            const magicCommand = findMagicPromptCommand(commandPlan.command.name);
            const commandIsAvailable = commandPlan.command.name === 'btw'
                ? Boolean(currentSessionId)
                : magicCommand !== null && canRunCommand(magicCommand, {
                    hasSession: Boolean(currentSessionId),
                    hasDraft: newSessionDraftOpen,
                });
            if (!commandIsAvailable) commandPlan = null;
        }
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
                setMessage('');
                persistDraftImmediately(chatDraftIdentity, '');
                messageHistory.reset();
                return;
            }

            const targetComposerId = btwSessionId ?? btwPendingComposerKey(parentId);
            const targetIdentity = createChatDraftIdentity(activeRuntimeKey, directory, targetComposerId);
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
                void handleQueueMessage();
                return;
            }
            deferredQuestions = forms.deferred;
        }

        if (commandPlan?.kind === 'action' && currentSessionId) {
            await runComposerActionCommand({
                setMessage, confirmedMentionsRef, persistDraftImmediately, chatDraftIdentity, messageHistory,
                setPromptHistorySearch, isBtwActive, setExpandedInput, isMobile, composerRef,
                currentSessionId, scrollToBottom, openTimelineDialog, setReviewDialogOpen, currentProviderId,
                currentModelId, currentVariant, t, currentDirectory, getSubmitErrorMessage,
                commandPlan, capturedSendConfig, restoreComposerText,
            });
            return;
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

        const syntheticParts = isBtwActive ? [] : consumePendingSyntheticParts(mailboxTarget);
        const consumedDraftTarget = inlineDraftTarget;
        const drafts: InlineCommentDraft[] = consumedDraftTarget
            ? consumeDrafts(consumedDraftTarget)
            : [];
        const restoreConsumedDrafts = () => {
            if (consumedDraftTarget && drafts.length > 0) {
                useInlineCommentDraftStore.getState().restoreDrafts(consumedDraftTarget, drafts);
            }
        };
        const restoreConsumedInput = () => {
            restoreConsumedDrafts();
            if (syntheticParts?.length) {
                const inputState = useInputStore.getState();
                inputState.setPendingSyntheticParts([...syntheticParts, ...(inputState.getPendingSyntheticParts(mailboxTarget) ?? [])], mailboxTarget);
            }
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
            composerText: !queuedOnly && inputSnapshot.hasContent ? inputSnapshot.message : null,
            composerAttachments: sentAttachedFiles,
            inlineComments: drafts,
            syntheticTexts: [
                ...buildBtwSyntheticTexts({ isBtwActive, isPromotedBtwSession }),
                ...(syntheticParts?.map((part) => part.text) ?? []),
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

        if (!queuedOnly) {
            setMessage('');
            confirmedMentionsRef.current.clear();
            persistDraftImmediately(chatDraftIdentity, '');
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

        if (commandPlan?.kind === 'prompt') {
            const { name: commandName, argument } = commandPlan.command;

            const command = findMagicPromptCommand(commandName);
            if (command) {
                const variables = buildCommandVariables(command, argument);
                try {
                    await sessionActions.waitForConnectionOrThrow();
                    const prompts = await loadMagicPrompts(magicPromptDirectory);
                    const visibleText = prompts.render(command.visiblePrompt, variables.visible);
                    const instructionsText = prompts.render(command.instructionsPrompt, variables.instructions);
                    scrollToBottom?.();
                    await sendMessage(
                        visibleText,
                        providerIdToSend,
                        modelIdToSend,
                        sendableAttachments,
                        [...additionalParts, { text: instructionsText, synthetic: true }],
                        variantToSend,
                        inputMode,
                        sendMessageOptions,
                    );
                    if (currentSessionId) actionsNote?.commit(currentSessionId);
                } catch (error) {
                    restoreConsumedInput();
                    toast.error(getSubmitErrorMessage(error, t(command.errorToastKey)));
                }
                unconfirmedSend?.settle();
                return;
            }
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
            const restoredText = queuedOnly
                ? queuedMessagesToSend.map((message) => message.content).filter((text) => text.trim().length > 0).join('\n\n')
                : '';
            if (restoredText) useInputStore.getState().setPendingInputText(restoredText, 'append', mailboxTarget);
            handleComposerSendFailure(error, {
                currentChatDraftIdentityRef, handoffDraft, chatDraftIdentity, composerText, restoreDraft, t,
                sessionFolder, isBtwActive, allAttachments, submitRuntimeKey, restoreConsumedDrafts,
                restoreComposerText,
            });
        }).finally(() => unconfirmedSend?.settle());

        if (!isMobile) {
            composerRef.current?.focus();
        }
    };

    return { handleSubmit };
}
