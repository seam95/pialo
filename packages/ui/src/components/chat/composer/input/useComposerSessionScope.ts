import type { useComposerDraftText } from './useComposerDraftText';
import type { useComposerColumn } from './useComposerColumn';
import React from 'react';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSelectionStore } from '@/sync/selection-store';
import { useDraftAttachedFiles, useInputStore } from '@/sync/input-store';
import * as sessionActions from '@/sync/session-actions';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { createChatDraftIdentity, type ChatDraftIdentity } from '@/lib/chatDraftPersistence';
import { BtwComposerOwnerContext } from '../../btw/btwComposerScope';
import { btwHoldsDock, useBtwPanelState } from '../../btw/useBtwPanelState';
import { btwPendingComposerKey } from '@/lib/btw';
import { useProjectActions } from '@/components/layout/projectActionsRunnerContext';
import { piClient } from '@/lib/pi/client';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useUIStore } from '@/stores/useUIStore';
import { useRetryModelPick } from '@/hooks/useRetryModelPick';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useComposerTextEffect } from '../../composer/state/composerText';
import { useFolderMissing } from '@/components/session/sidebar/projects/useProjectFolderMissing';
import { useMessageSelecting } from '@/stores/useMessageSelectionStore';
import { useScopedBlockingForms, useScopedBlockingPermissions, useDirectorySync } from '@/sync/sync-context';
import { useObserveSessionPlan } from '@/hooks/useObserveSessionPlan';
import { resolveWorkDraftComposerKey, NEW_CHAT_DRAFT_DIRECTORY } from './composerDraftIdentity';

const probeSessionLocation = async (directory: string) => {
    const availability = await piClient.getLocationAvailability(directory);
    return availability === 'available' || availability === 'missing' ? availability : 'unknown';
};

type Dependencies = {
    column: Pick<ReturnType<typeof useComposerColumn>, 'chatColumnSession' | 'columnPinned'>;
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'inputModeParentRef' | 'setInputMode' | 'storedInputMode' | 'composerText'>;
};

export function useComposerSessionScope({
    column, draftText,
}: Dependencies) {
    const { chatColumnSession, columnPinned } = column;
    const { inputModeParentRef, setInputMode, storedInputMode, composerText } = draftText;

    const liveSessionId = useSessionUIStore((s) => (chatColumnSession ? null : s.currentSessionId));

    const currentSessionId = chatColumnSession ? chatColumnSession.sessionId : liveSessionId;

    const messageSelectionActive = useMessageSelecting(currentSessionId);

    React.useEffect(() => {
        if (inputModeParentRef.current !== null && inputModeParentRef.current !== currentSessionId) {
            setInputMode('normal');
        }
        inputModeParentRef.current = currentSessionId;
    }, [currentSessionId, inputModeParentRef, setInputMode]);

    const fallbackDirectory = useDirectoryStore((s) => s.currentDirectory);

    const liveEffectiveDirectory = useEffectiveDirectory();

    const currentDirectory = liveEffectiveDirectory ?? fallbackDirectory;

    const currentSessionDirectoryForSync = useSessionUIStore(
        React.useCallback((s) => currentSessionId ? s.getDirectoryForSession(currentSessionId) : null, [currentSessionId]),
    );
    const btwScope = React.useContext(BtwComposerOwnerContext);
    const isMobileLayout = useUIStore((s) => s.isMobile);
    const isSideBtw = btwScope.owner === 'side';
    const btwTakesComposer = isSideBtw || isMobileLayout;
    const btwPanelSessionId = isSideBtw ? btwScope.parentSessionId : currentSessionId;
    const btwPanel = useBtwPanelState(
        btwPanelSessionId,
        currentSessionDirectoryForSync ?? currentDirectory ?? undefined,
    );

    const pendingForms = useScopedBlockingForms(currentSessionId, currentSessionDirectoryForSync ?? currentDirectory ?? undefined);

    const pendingPermissions = useScopedBlockingPermissions(currentSessionId, currentSessionDirectoryForSync ?? currentDirectory ?? undefined);

    const hasPendingPermission = pendingPermissions.length > 0;

    const hasPendingForm = pendingForms.length > 0 || hasPendingPermission;

    const btwSessionId = btwPanel.btwSessionId;

    const btwDirectory = btwPanel.btwDirectory;

    const btwComposerSessionId = isSideBtw
        ? btwSessionId ?? (btwPanelSessionId ? btwPendingComposerKey(btwPanelSessionId) : null)
        : btwPanel.pending && currentSessionId
            ? btwPendingComposerKey(currentSessionId)
            : btwSessionId;

    const isBtwActive = Boolean(btwComposerSessionId) && btwTakesComposer
        && !btwPanel.destroying && (isSideBtw || !btwPanel.collapsed);
    const planSessionId = isBtwActive ? null : currentSessionId;
    const planSessionDirectory = currentSessionDirectoryForSync ?? currentDirectory ?? undefined;
    const planSessionBusy = useDirectorySync(
        (state) => {
            if (!planSessionId) return false;
            const statusType = state.session_status[planSessionId]?.type;
            return statusType === 'busy' || statusType === 'retry';
        },
        planSessionDirectory,
    );
    useObserveSessionPlan(planSessionId, planSessionDirectory, planSessionBusy);

    useRetryModelPick(
        isBtwActive ? btwSessionId : currentSessionId,
        (isBtwActive ? btwDirectory : null) ?? currentSessionDirectoryForSync ?? currentDirectory ?? undefined,
    );

    const isBtwPanelVisible = btwTakesComposer && btwHoldsDock(btwPanel, hasPendingForm);

    const immediateBtwSubmitRef = React.useRef<{ identity: ChatDraftIdentity; text: string } | null>(null);

    const draftCaretModeRef = React.useRef({ btw: isBtwActive, atEnd: isBtwActive });

    const inputMode = isBtwActive ? 'normal' : storedInputMode;

    const isPromotedBtwSession = btwPanel.parentPromoted;

    const activeRuntimeKey = getRuntimeKey();

    const isNewChatDraft = useSessionUIStore((s) => (
        !columnPinned && !currentSessionId && Boolean(s.newSessionDraft?.open) && s.newSessionDraft.target === 'chat'
    ));

    const workDraftKey = useSessionUIStore((s) => (columnPinned || currentSessionId ? null : resolveWorkDraftComposerKey(s.newSessionDraft)));

    const chatDraftIdentity = React.useMemo(
        () => createChatDraftIdentity(
            activeRuntimeKey,
            isNewChatDraft ? NEW_CHAT_DRAFT_DIRECTORY : currentSessionDirectoryForSync ?? currentDirectory,
            isBtwActive ? btwComposerSessionId : currentSessionId ?? workDraftKey,
        ),
        [activeRuntimeKey, btwComposerSessionId, currentDirectory, currentSessionDirectoryForSync, currentSessionId, isBtwActive, isNewChatDraft, workDraftKey],
    );

    const claimAttachmentSlot = React.useCallback(() => {
        useInputStore.getState().selectAttachmentDraft(chatDraftIdentity);
    }, [chatDraftIdentity]);

    const newSessionDraft = useSessionUIStore((s) => s.newSessionDraft);

    const newSessionDraftOpen = !columnPinned && Boolean(newSessionDraft?.open);

    const sessionFolder = useFolderMissing(
        !newSessionDraftOpen ? currentSessionDirectoryForSync ?? undefined : undefined,
        probeSessionLocation,
    );

    const sendHeldByMissingFolder = () => {
        if (!sessionFolder.missing || isBtwActive) return false;
        if (!sessionFolder.confirmed) {
            sessionFolder.clearSendMark();
            return false;
        }
        sessionFolder.recheck();
        return true;
    };

    const sendHeldByMissingFolderRef = React.useRef(sendHeldByMissingFolder);

    sendHeldByMissingFolderRef.current = sendHeldByMissingFolder;

    const draftPermissionMode = useSessionUIStore((s) => (
        s.newSessionDraft?.open ? s.newSessionDraft.permissionMode : undefined
    ));

    const setNewSessionDraftTarget = useSessionUIStore((s) => s.setNewSessionDraftTarget);

    const setDraftPermissionMode = useSessionUIStore((s) => s.setDraftPermissionMode);

    const prepareChatDraftDirectory = useSessionUIStore((s) => s.prepareChatDraftDirectory);

    const abortPromptSessionId = useSessionUIStore((s) => s.abortPromptSessionId);

    const clearAbortPrompt = useSessionUIStore((s) => s.clearAbortPrompt);

    const attachedFiles = useDraftAttachedFiles(chatDraftIdentity);

    const addAttachedFile = useInputStore((s) => s.addAttachedFile);

    const clearAttachedFiles = useInputStore((s) => s.clearAttachedFiles);

    const btwModelSelection = useSelectionStore(React.useCallback(
        (s) => btwComposerSessionId ? s.sessionModelSelections.get(btwComposerSessionId) ?? null : null,
        [btwComposerSessionId],
    ));

    const consumePendingBtwComposerRequest = useInputStore((s) => s.consumePendingBtwComposerRequest);

    const pendingBtwComposerRequest = useInputStore((s) => s.pendingBtwComposerRequest);

    const pendingDraftSubmit = useInputStore((s) => s.pendingDraftSubmit);

    const setPendingInputText = useInputStore((s) => s.setPendingInputText);

    useComposerTextEffect(composerText, (message) => {
        if (!newSessionDraftOpen || newSessionDraft.target !== 'chat' || message.trim().length === 0) return;
        void prepareChatDraftDirectory();
    }, [newSessionDraft.target, newSessionDraftOpen, prepareChatDraftDirectory]);

    const consumePendingSyntheticParts = useInputStore((s) => s.consumePendingSyntheticParts);

    const projectActions = useProjectActions();

    const projectActionsRef = React.useRef(projectActions);

    projectActionsRef.current = projectActions;

    const acknowledgeSessionAbort = useSessionUIStore((s) => s.acknowledgeSessionAbort);

    const abortCurrentOperation = React.useCallback(
        (sessionIdOverride?: string) => sessionActions.abortCurrentOperation(sessionIdOverride ?? currentSessionId ?? ''),
        [currentSessionId],
    );

    const currentManagementSessionId = currentSessionId;

    const [reviewDialogOpen, setReviewDialogOpen] = React.useState(false);

    const [reviewDialogMounted, setReviewDialogMounted] = React.useState(false);

    if (reviewDialogOpen && !reviewDialogMounted) setReviewDialogMounted(true);

    const closeReviewDialog = React.useCallback(() => setReviewDialogOpen(false), []);

    return {
        currentSessionId, currentDirectory, isBtwActive, isBtwSideScope: isSideBtw, btwComposerSessionId,
        btwTakesComposer, btwPanelSessionId,
        btwModelSelection, activeRuntimeKey, chatDraftIdentity, inputMode, attachedFiles,
        closeReviewDialog, newSessionDraftOpen, newSessionDraft, currentSessionDirectoryForSync,
        btwSessionId, isBtwPanelVisible, draftCaretModeRef, immediateBtwSubmitRef, pendingBtwComposerRequest,
        consumePendingBtwComposerRequest, btwDirectory, btwPanel, sendHeldByMissingFolderRef,
        consumePendingSyntheticParts, projectActionsRef, clearAttachedFiles, sendHeldByMissingFolder,
        setReviewDialogOpen, isPromotedBtwSession, sessionFolder, pendingDraftSubmit,
        clearAbortPrompt, abortCurrentOperation, addAttachedFile, setPendingInputText,
        setNewSessionDraftTarget,
        hasPendingForm, currentManagementSessionId, draftPermissionMode,
        setDraftPermissionMode, abortPromptSessionId, acknowledgeSessionAbort, claimAttachmentSlot,
        messageSelectionActive, hasPendingPermission, reviewDialogMounted, reviewDialogOpen,
    };
}
