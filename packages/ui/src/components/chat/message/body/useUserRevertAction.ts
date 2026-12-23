import React from 'react';
import { toast } from '@/components/ui';
import { useChatTranscriptDirectory } from '@/components/chat/chatColumnSession';
import { createChatDraftIdentity, readChatDraft } from '@/lib/chatDraftPersistence';
import { useI18n } from '@/lib/i18n';
import { scheduleNextFrame } from '@/lib/timing/nextFrame';
import { piClient } from '@/lib/pi/client';
import { captureRuntimeInstance, getRuntimeKey } from '@/lib/runtime-switch';
import { useInputStore } from '@/sync/input-store';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSessionMessageLoader } from '@/sync/sync-context';

type UserRevertActionParams = {
  sessionId: string | undefined;
  messageId: string;
  entryId: string | undefined;
  enabled: boolean;
  pinned: boolean;
  isMobile: boolean;
  focusInput: () => void;
};

export const useUserRevertAction = ({
  sessionId,
  messageId,
  entryId,
  enabled,
  pinned,
  isMobile,
  focusInput,
}: UserRevertActionParams) => {
  const { t } = useI18n();
  const messageLoader = useSessionMessageLoader();
  const transcriptDirectory = useChatTranscriptDirectory();
  const [isRevertDialogOpen, setIsRevertDialogOpen] = React.useState(false);
  const [isRevertDialogMounted, setIsRevertDialogMounted] = React.useState(false);
  const [isReverting, setIsReverting] = React.useState(false);

  const handleOpenRevertDialog = React.useCallback(() => {
    if (!enabled || !sessionId) return;
    setIsRevertDialogMounted(true);
    setIsRevertDialogOpen(true);
  }, [enabled, sessionId]);

  const handleConfirmRevert = React.useCallback(async () => {
    if (!sessionId || isReverting) return;
    setIsReverting(true);
    const runtimeKey = getRuntimeKey();
    const isCurrent = captureRuntimeInstance();
    try {
      const directory = transcriptDirectory ?? useSessionUIStore.getState().getDirectoryForSession(sessionId) ?? null;
      let targetEntryId = entryId;
      if (!targetEntryId) {
        const message = await piClient.getSessionMessage(sessionId, messageId, directory ?? undefined);
        if (!isCurrent()) return;
        targetEntryId = message.info.entryID;
      }
      if (!targetEntryId) throw new Error(t('chat.messageBody.revertDialog.toast.failed'));
      const result = await piClient.navigateSessionTree({ sessionId, targetId: targetEntryId });
      if (!isCurrent()) return;
      if (result.cancelled) {
        setIsRevertDialogOpen(false);
        return;
      }
      if (result.editorText) {
        const identity = createChatDraftIdentity(runtimeKey, directory, sessionId);
        if (identity && !readChatDraft(identity).text.trim()) {
          useInputStore.getState().setPendingInputText(result.editorText, 'append', sessionId);
        }
      }
      if (directory) {
        const target = { directory, sessionID: sessionId };
        await messageLoader.replaceBranchHistory(target, 500);
        if (!isCurrent()) return;
        const snapshot = messageLoader.getSnapshot(target);
        if (snapshot.status === 'error') {
          throw snapshot.error ?? new Error(t('chat.messageBody.revertDialog.toast.failed'));
        }
      }
      setIsRevertDialogOpen(false);
      if (!isMobile && (pinned || useSessionUIStore.getState().currentSessionId === sessionId)) {
        scheduleNextFrame(focusInput);
      }
    } catch (error) {
      if (!isCurrent()) return;
      toast.error(error instanceof Error && error.message ? error.message : t('chat.messageBody.revertDialog.toast.failed'));
    } finally {
      setIsReverting(false);
    }
  }, [entryId, focusInput, isMobile, isReverting, messageId, messageLoader, pinned, sessionId, t, transcriptDirectory]);

  return {
    isRevertDialogOpen,
    isRevertDialogMounted,
    isReverting,
    setIsRevertDialogOpen,
    handleOpenRevertDialog,
    handleConfirmRevert,
  };
};
