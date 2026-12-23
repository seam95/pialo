import type { useI18n } from '@/lib/i18n';
import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerSendAvailability } from './useComposerSendAvailability';
import type { useComposerSelection } from './useComposerSelection';
import type { useComposerQueueState } from './useComposerQueueState';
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
import type { MobileComposerShell } from '../state/useMobileComposerShell';
import type { useComposerColumn } from './useComposerColumn';
import type { useComposerAttachmentWork } from './useComposerAttachmentWork';
import React from 'react';
import { useSessionUIStore } from '@/sync/session-ui-store';
import type { SubmitOptions, ChatInputProps } from './chatInputProps';
import type { ComposerPreparations } from './composerSendHandlers';
import { useComposerQueueActions } from './useComposerQueueActions';
import { useComposerSubmission } from './useComposerSubmission';
type Dependencies = {
    inlineContext: Pick<ReturnType<typeof useComposerInlineContext>, 'isMobileCommentOpen' | 'hasDrafts' | 'attachmentsToSend' | 'inlineDraftTarget' | 'consumeDrafts'>;
    attachmentWork: Pick<ReturnType<typeof useComposerAttachmentWork>, 'waitForPendingAttachments'>;
    i18n: Pick<ReturnType<typeof useI18n>, 't'>;
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'setMessage' | 'confirmedMentionsRef' | 'composerText' | 'currentChatDraftIdentityRef'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    sendAvailability: Pick<ReturnType<typeof useComposerSendAvailability>, 'getCurrentInputSnapshot' | 'pendingFirstSend' | 'composerQueuedMessages' | 'hasQueuedMessages'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'currentSessionId' | 'inputMode' | 'sendHeldByMissingFolderRef' | 'consumePendingSyntheticParts' | 'projectActionsRef' | 'clearAttachedFiles' | 'chatDraftIdentity' | 'isBtwActive' | 'btwPanel' | 'btwPanelSessionId' | 'btwTakesComposer' | 'newSessionDraftOpen' | 'newSessionDraft' | 'btwDirectory' | 'currentSessionDirectoryForSync' | 'currentDirectory' | 'attachedFiles' | 'btwSessionId' | 'activeRuntimeKey' | 'immediateBtwSubmitRef' | 'sendHeldByMissingFolder' | 'setReviewDialogOpen' | 'isPromotedBtwSession' | 'btwComposerSessionId' | 'sessionFolder'>;
    queueState: Pick<ReturnType<typeof useComposerQueueState>, 'messageQueueTarget' | 'addToQueue' | 'popQueuedToInput' | 'takeForSend' | 'withdrawSteeringMessage' | 'deferSteeringToFollowUp'>;
    language: Pick<ReturnType<typeof useComposerLanguage>, 'readSessionMentionsBeforeSend' | 'availableSkills' | 'sessionMentionsIn' | 'rememberSessionMentions'>;
    selection: Pick<ReturnType<typeof useComposerSelection>, 'currentProviderId' | 'currentModelId' | 'mailboxTarget' | 'currentVariant' | 'effectiveBtwSelection'>;
    mentionAttachments: Pick<ReturnType<typeof useComposerMentionAttachments>, 'sanitizeAttachmentsForSend' | 'prepareReadOnSendMentions' | 'extractInlineFileMentions'>;
    props: Pick<ChatInputProps, 'scrollToBottom'>;
    preferences: Pick<ReturnType<typeof useComposerPreferences>, 'isMobile'>;
    historySearchState: Pick<ReturnType<typeof useComposerHistorySearchState>, 'setPromptHistorySearch'>;
    column: Pick<ReturnType<typeof useComposerColumn>, 'openTimelineDialog'>;
    expansion: Pick<ReturnType<typeof useComposerExpansion>, 'setExpandedInput'>;
    permissionSettings: Pick<ReturnType<typeof useComposerPermissionSettings>, 'pendingBtwPermissionMode'>;
    draftHistory: Pick<ReturnType<typeof useComposerDraftHistory>, 'handoffDraft' | 'restoreDraft' | 'persistDraftImmediately' | 'clearDraft' | 'messageHistory' | 'migrateDraft'>;
    mobileShell: { mobileShell: Pick<MobileComposerShell, 'holdSend'> };
};

export function useComposerSending(dependencies: Dependencies) {
    const preparationsRef = React.useRef<ComposerPreparations>(new Map());
    const handleSubmitRef = React.useRef<(options?: SubmitOptions) => Promise<void>>(async () => {});
    const handleQueueMessageRef = React.useRef<(startedInDraft?: string | null) => Promise<void>>(async () => {});
    const sendHandlers = { preparationsRef, handleSubmitRef, handleQueueMessageRef };
    const sendMessage = React.useRef<ReturnType<typeof useSessionUIStore.getState>['sendMessage']>((...args) =>
        Promise.resolve(useSessionUIStore.getState().sendMessage(...args)),
    ).current;
    const queueActions = useComposerQueueActions({ ...dependencies, sendHandlers });
    handleQueueMessageRef.current = queueActions.handleQueueMessage;
    const submission = useComposerSubmission({ ...dependencies, sendHandlers, queueActions, sending: { sendMessage } });
    handleSubmitRef.current = submission.handleSubmit;
    return { ...queueActions, ...submission, ...sendHandlers, sendMessage };
}
