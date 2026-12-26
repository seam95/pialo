import React from 'react';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/components/ui';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { useConfigStore } from '@/stores/useConfigStore';
import { createMessageQueueTarget, useMessageQueueStore } from '@/stores/messageQueueStore';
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
  const pendingInputText = useInputStore((state) => state.pendingInputText);
  const attachedFiles = useInputStore((state) => state.attachedFiles);
  const setPendingInputText = useInputStore((state) => state.setPendingInputText);
  const clearAttachedFiles = useInputStore((state) => state.clearAttachedFiles);
  const followUpBehavior = useMessageQueueStore((state) => state.followUpBehavior);
  const addToQueue = useMessageQueueStore((state) => state.addToQueue);
  const providerID = useConfigStore((state) => state.currentProviderId);
  const modelID = useConfigStore((state) => state.currentModelId);
  const variant = useConfigStore((state) => state.currentVariant);
  const [text, setText] = React.useState(pendingInputText ?? '');
  const [submitting, setSubmitting] = React.useState(false);
  const lastPendingInputRef = React.useRef<string | null>(pendingInputText);

  React.useEffect(() => {
    if (pendingInputText === lastPendingInputRef.current) return;
    lastPendingInputRef.current = pendingInputText;
    setText(pendingInputText ?? '');
  }, [pendingInputText]);

  const busy = sessionId ? isSessionBusyNow(sessionId) : false;
  const shouldQueue = busy && followUpBehavior === 'queue';
  const canSend = Boolean((text.trim() || attachedFiles.length > 0) && providerID && modelID && !submitting);

  const handleChange = React.useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    setText(value);
    lastPendingInputRef.current = value;
    setPendingInputText(value, 'replace');
  }, [setPendingInputText]);

  const handleSubmit = React.useCallback(async (event?: React.FormEvent) => {
    event?.preventDefault();
    const trimmed = text.trim();
    if ((!trimmed && attachedFiles.length === 0) || !providerID || !modelID || submitting) return;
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
          sendConfig: { providerID, modelID, variant: variant || undefined },
        });
      } else {
        await sessionUI.sendMessage(
          trimmed,
          providerID,
          modelID,
          files.length > 0 ? files : undefined,
          undefined,
          variant || undefined,
          'normal',
          { sessionId: targetSessionId },
        );
      }

      setText('');
      lastPendingInputRef.current = null;
      setPendingInputText(null);
      clearAttachedFiles();
      onSent();
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t('chat.chatInput.toast.messageSendFailed'));
    } finally {
      setSubmitting(false);
    }
  }, [addToQueue, attachedFiles, clearAttachedFiles, directory, followUpBehavior, modelID, onSent, providerID, sessionId, setPendingInputText, submitting, t, text, variant]);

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
