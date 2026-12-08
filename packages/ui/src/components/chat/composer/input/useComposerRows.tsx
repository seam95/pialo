import type { useI18n } from '@/lib/i18n';
import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerSessionLifecycle } from './useComposerSessionLifecycle';
import type { useComposerSendAvailability } from './useComposerSendAvailability';
import type { useComposerSelection } from './useComposerSelection';
import type { useComposerReferenceActions } from './useComposerReferenceActions';
import type { useComposerQueueState } from './useComposerQueueState';
import type { useComposerQueueActions } from './useComposerQueueActions';
import type { useComposerPreferences } from './useComposerPreferences';
import type { useComposerMobileShell } from './useComposerMobileShell';
import type { useComposerInlineContext } from './useComposerInlineContext';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerEditorActions } from './useComposerEditorActions';
import type { useComposerDraftText } from './useComposerDraftText';
import React from 'react';
import { QueuedMessagesStrip } from '../../QueuedMessagesStrip';
import { ModelControls } from '../../ModelControls';
import { ComposerContextRows } from '../../composer/ui/ComposerContextRows';
import { RevertedMessagesStrip } from '../../RevertedMessagesStrip';
import { SessionFolderMissingRow } from '../../SessionFolderMissingRow';
import { BackgroundShellsStrip } from '@/components/chat/BackgroundShellsStrip';
import { SessionWaitsStrip } from '@/components/chat/SessionWaitsStrip';
import { ManagedSubsessionBanner } from '@/components/chat/column/ManagedSubsessionBanner';
import { ComposerStatusStrip } from '@/components/chat/ComposerStatusStrip';
import { useWorktreeBootstrapPending } from '@/hooks/useWorktreeBootstrapPending';
import { useShownAfter } from '@/hooks/useShownAfter';
import { MemoMobileModelButton, MemoMobileEffortButton } from './memoComposerControls';

const CREATING_SESSION_LINE_DELAY_MS = 300;

type Dependencies = {
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'setMessage'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    i18n: Pick<ReturnType<typeof useI18n>, 't'>;
    preferences: Pick<ReturnType<typeof useComposerPreferences>, 'isMobile'>;
    mobileShell: Pick<ReturnType<typeof useComposerMobileShell>, 'mobileComposerExpanded' | 'mobileShell'>;
    inlineContext: Pick<ReturnType<typeof useComposerInlineContext>, 'hasDrafts' | 'inlineDraftTarget'>;
    referenceActions: Pick<ReturnType<typeof useComposerReferenceActions>, 'openAttachmentByName'>;
    sendAvailability: Pick<ReturnType<typeof useComposerSendAvailability>, 'hasContent' | 'pendingFirstSend'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'newSessionDraftOpen' | 'isBtwActive' | 'isBtwPanelVisible' | 'hasPendingForm' | 'currentSessionId' | 'currentSessionDirectoryForSync' | 'currentDirectory' | 'sessionFolder' | 'btwComposerSessionId'>;
    queueState: Pick<ReturnType<typeof useComposerQueueState>, 'queuedMessages' | 'messageQueueTarget'>;
    selection: Pick<ReturnType<typeof useComposerSelection>, 'effectiveBtwSelection' | 'currentModelId' | 'currentProviderId' | 'currentVariant' | 'hasCurrentModelVariants'>;
    queueActions: Pick<ReturnType<typeof useComposerQueueActions>, 'handleQueuedMessageEdit' | 'handleQueuedMessageSend'>;
    sessionLifecycle: Pick<ReturnType<typeof useComposerSessionLifecycle>, 'sessionPhase' | 'handleOpenMobilePanel'>;
    editorActions: Pick<ReturnType<typeof useComposerEditorActions>, 'handleCycleThinking' | 'handleOpenThinkingPanel'>;
};

export function useComposerRows({
    draftText, editorState, i18n, preferences, mobileShell: mobile, inlineContext, referenceActions,
    sendAvailability, sessionScope, queueState, selection, queueActions, sessionLifecycle,
    editorActions,
}: Dependencies) {
    const { setMessage: _setMessage } = draftText;
    const { composerRef: _composerRef } = editorState;
    const { t } = i18n;
    const { isMobile } = preferences;
    const { mobileComposerExpanded: _mobileComposerExpanded, mobileShell: _mobileShell } = mobile;
    const { hasDrafts, inlineDraftTarget } = inlineContext;
    const { openAttachmentByName } = referenceActions;
    const { hasContent: _hasContent, pendingFirstSend } = sendAvailability;
    const {
        newSessionDraftOpen, isBtwActive, isBtwPanelVisible: _isBtwPanelVisible, hasPendingForm: _hasPendingForm, currentSessionId,
        currentSessionDirectoryForSync, currentDirectory, sessionFolder,
        btwComposerSessionId,
    } = sessionScope;
    const { queuedMessages: _queuedMessages, messageQueueTarget } = queueState;
    const { effectiveBtwSelection, currentModelId, currentProviderId, currentVariant, hasCurrentModelVariants } = selection;
    const { handleQueuedMessageEdit, handleQueuedMessageSend } = queueActions;
    const { handleOpenMobilePanel } = sessionLifecycle;
    const { handleCycleThinking, handleOpenThinkingPanel } = editorActions;

    const contextRows = hasDrafts ? (
        <ComposerContextRows draftTarget={inlineDraftTarget} isMobile={isMobile} onOpenAttachment={openAttachmentByName} />
    ) : null;

    const backgroundShellsRow = !isBtwActive && !newSessionDraftOpen ? (
        <BackgroundShellsStrip
            key={currentSessionId ?? ''}
            sessionId={currentSessionId}
            directory={currentSessionDirectoryForSync ?? currentDirectory}
        />
    ) : null;

    const sessionWaitsRow = !isBtwActive && !newSessionDraftOpen ? (
        <SessionWaitsStrip key={currentSessionId ?? ''} sessionId={currentSessionId} />
    ) : null;

    const managedSubsessionRow = !isBtwActive && !newSessionDraftOpen ? (
        <ManagedSubsessionBanner key={currentSessionId ?? ''} sessionId={currentSessionId} directory={currentSessionDirectoryForSync ?? currentDirectory} />
    ) : null;

    const worktreeSetupDirectory = currentSessionDirectoryForSync ?? currentDirectory ?? null;

    const worktreeSetupPending = useWorktreeBootstrapPending(isBtwActive ? null : worktreeSetupDirectory);

    const worktreeSetupRow = worktreeSetupPending
        ? <ComposerStatusStrip icon="loader-4" spin text={t('chat.worktreeSetup.running')} />
        : null;

    const creatingSession = Boolean(pendingFirstSend && !pendingFirstSend.sessionCreated && !worktreeSetupPending);

    const creatingSessionRow = useShownAfter(creatingSession, CREATING_SESSION_LINE_DELAY_MS)
        ? <ComposerStatusStrip icon="loader-4" spin text={t('chat.draft.creatingSession')} />
        : null;

    const revertRow = !isBtwActive && !newSessionDraftOpen ? (
        <RevertedMessagesStrip
            sessionId={currentSessionId}
            directory={currentSessionDirectoryForSync ?? currentDirectory}
        />
    ) : null;

    const queueRow = !newSessionDraftOpen ? (
        <QueuedMessagesStrip
            target={messageQueueTarget}
            onEditMessage={handleQueuedMessageEdit}
            onSendMessage={handleQueuedMessageSend}
        />
    ) : null;

    const folderMissingRow = sessionFolder.missing && currentSessionId && currentSessionDirectoryForSync && !isBtwActive && !newSessionDraftOpen
        ? <SessionFolderMissingRow sessionId={currentSessionId} directory={currentSessionDirectoryForSync} />
        : null;

    const composerTopRows = folderMissingRow || worktreeSetupRow || creatingSessionRow || managedSubsessionRow || backgroundShellsRow || sessionWaitsRow || revertRow || queueRow ? (
        <>
            {folderMissingRow}
                {worktreeSetupRow}
            {creatingSessionRow}
            {managedSubsessionRow}
            {backgroundShellsRow}
            {sessionWaitsRow}
            {revertRow}
            {queueRow}
        </>
    ) : null;

    const mobileModelAgentRow = isMobile ? (
        <div className="flex items-center gap-x-2 px-3.5 pb-2 pt-0.5">
            {isBtwActive ? (
                <ModelControls
                    sessionId={btwComposerSessionId}
                    selection={effectiveBtwSelection}
                    rememberVariantPicks={false}
                />
            ) : (
                <div className="flex min-w-0 items-center gap-0.5">
                    <MemoMobileModelButton
                        model={currentSessionId ? currentProviderId && currentModelId ? { providerId: currentProviderId, modelId: currentModelId } : null : undefined}
                        onOpenModel={() => handleOpenMobilePanel('model')}
                        className="min-w-0 px-0"
                    />
                    <MemoMobileEffortButton hasVariants={hasCurrentModelVariants} variant={currentVariant} onCycleThinking={handleCycleThinking} onOpenThinking={handleOpenThinkingPanel} />
                </div>
            )}
        </div>
    ) : null;

    return {
        composerTopRows, contextRows, mobileModelAgentRow,
    };
}
