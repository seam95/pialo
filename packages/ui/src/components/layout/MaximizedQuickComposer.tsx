import React from 'react';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/components/ui';
import {
  clearChatDraft,
  createChatDraftIdentity,
  readChatDraft,
  subscribeChatDraftChanges,
  workDraftComposerKey,
  writeChatDraft,
} from '@/lib/chatDraftPersistence';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { useSessionActivity } from '@/hooks/useSessionActivity';
import { useConfigStore } from '@/stores/useConfigStore';
import { createMessageQueueTarget, useMessageQueueStore } from '@/stores/messageQueueStore';
import { readSessionComposerModel } from '@/sync/composer-model';
import { useInputStore } from '@/sync/input-store';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { isSessionBusyNow } from '@/sync/session-actions';

export type MaximizedQuickComposerProps = {
  sessionId: string | null;
  directory: string | null;
  onSent: () => void;
};

export const MaximizedQuickComposer: React.FC<MaximizedQuickComposerProps> = ({
  sessionId,
  directory,
  onSent,
}) => {
  const { t } = useI18n();
  const newSessionDraft = useSessionUIStore((state) => state.newSessionDraft);
  const attachedFiles = useInputStore((state) => state.attachedFiles);
  const clearAttachedFiles = useInputStore((state) => state.clearAttachedFiles);
  const followUpBehavior = useMessageQueueStore((state) => state.followUpBehavior);
  const addToQueue = useMessageQueueStore((state) => state.addToQueue);
  const defaultProviderID = useConfigStore((state) => state.currentProviderId);
  const defaultModelID = useConfigStore((state) => state.currentModelId);
  const defaultVariant = useConfigStore((state) => state.currentVariant);
  const activity = useSessionActivity(sessionId, directory ?? undefined);

  const draftSessionKey = sessionId
    ?? (newSessionDraft?.open && newSessionDraft.workDraftId
      ? workDraftComposerKey(newSessionDraft.workDraftId)
      : null);
  const draftIdentity = React.useMemo(
    () => createChatDraftIdentity(getRuntimeKey(), directory, draftSessionKey),
    [directory, draftSessionKey],
  );
  const [text, setText] = React.useState(() => readChatDraft(draftIdentity).text);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    setText(readChatDraft(draftIdentity).text);
    if (!draftIdentity) return undefined;
    return subscribeChatDraftChanges(() => {
      const nextText = readChatDraft(draftIdentity).text;
      setText((current) => (current === nextText ? current : nextText));
    });
  }, [draftIdentity]);

  const resolvedModel = React.useMemo(() => {
    const sessionModel = sessionId
      ? readSessionComposerModel(sessionId, directory ?? undefined)
      : null;
    if (sessionModel) return sessionModel;
    if (!defaultProviderID || !defaultModelID) return null;
    return {
      providerId: defaultProviderID,
      modelId: defaultModelID,
      variant: defaultVariant || undefined,
    };
  }, [defaultModelID, defaultProviderID, defaultVariant, directory, sessionId]);

  const shouldQueue = activity.isWorking && followUpBehavior === 'queue';
  const canSend = Boolean((text.trim() || attachedFiles.length > 0) && resolvedModel && !submitting);

  const handleChange = React.useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    setText(value);
    if (draftIdentity) {
      const existing = readChatDraft(draftIdentity);
      writeChatDraft(draftIdentity, value, existing.confirmedMentions);
    }
  }, [draftIdentity]);

  const handleSubmit = React.useCallback(async (event?: React.FormEvent) => {
    event?.preventDefault();
    const trimmed = text.trim();
    if ((!trimmed && attachedFiles.length === 0) || !resolvedModel || submitting) return;
    setSubmitting(true);
    try {
      const files = [...attachedFiles];
      const sessionUI = useSessionUIStore.getState();
      let targetSessionId = sessionId;
      let targetDirectory = directory;
      if (!targetSessionId) {
        const created = await sessionUI.createSession(undefined, directory);
        if (!created) return;
        targetSessionId = created.id;
        targetDirectory = created.directory ?? directory;
      }

      const sendModel = (sessionId ? readSessionComposerModel(sessionId, targetDirectory ?? undefined) : null)
        ?? resolvedModel;
      const targetBusy = targetSessionId ? isSessionBusyNow(targetSessionId) : false;
      if (targetBusy && followUpBehavior === 'queue') {
        const target = targetSessionId
          ? createMessageQueueTarget(targetSessionId, targetDirectory, getRuntimeKey())
          : null;
        if (!target) {
          toast.error(t('chat.chatInput.toast.messageSendFailed'));
          return;
        }
        await addToQueue(target, {
          content: trimmed,
          text: trimmed,
          attachments: files.length > 0 ? files : undefined,
          sendConfig: {
            providerID: sendModel.providerId,
            modelID: sendModel.modelId,
            variant: sendModel.variant || undefined,
          },
        });
      } else {
        await sessionUI.sendMessage(
          trimmed,
          sendModel.providerId,
          sendModel.modelId,
          files.length > 0 ? files : undefined,
          undefined,
          sendModel.variant || undefined,
          'normal',
          { sessionId: targetSessionId },
        );
      }

      setText('');
      if (draftIdentity) clearChatDraft(draftIdentity, true);
      clearAttachedFiles();
      onSent();
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t('chat.chatInput.toast.messageSendFailed'));
    } finally {
      setSubmitting(false);
    }
  }, [addToQueue, attachedFiles, clearAttachedFiles, directory, draftIdentity, followUpBehavior, onSent, resolvedModel, sessionId, submitting, t, text]);

  return (
    <form
      onSubmit={(event) => { void handleSubmit(event); }}
      data-maximized-quick-composer="true"
      className="pointer-events-auto absolute bottom-3 inset-x-0 z-30 mx-auto flex w-[min(640px,calc(100%-2rem))] items-center gap-2 rounded-[14px] border border-edge-muted bg-popover px-3 py-2 shadow-lg"
    >
      <input
        type="text"
        value={text}
        onChange={handleChange}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.nativeEvent.isComposing) {
            event.preventDefault();
          }
        }}
        placeholder={t('workspace.quickComposer.placeholder')}
        aria-label={t('workspace.quickComposer.placeholder')}
        className="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
      />
      {attachedFiles.length > 0 ? (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-secondary px-1.5 py-0.5 typography-micro text-muted-foreground">
          <Icon name="attachment-2" className="size-3" />
          {attachedFiles.length}
        </span>
      ) : null}
      <Button type="submit" size="sm" variant="default" disabled={!canSend} className="shrink-0">
        {shouldQueue
          ? t('workspace.quickComposer.queue')
          : t('workspace.quickComposer.send')}
      </Button>
    </form>
  );
};
