import * as React from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n';

import { FOLLOW_UP_MAX_TITLE_LENGTH } from '@/hooks/useVisualizationFollowUp';

export interface FollowUpConfirmDialogProps {
  open: boolean;
  title: string;
  prompt: string;
  contextBytes?: number;
  sending: boolean;
  onPromptChange: (prompt: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

export const FollowUpConfirmDialog = ({
  open,
  title,
  prompt,
  contextBytes = 0,
  sending,
  onPromptChange,
  onConfirm,
  onCancel,
}: FollowUpConfirmDialogProps) => {
  const { t } = useI18n();
  const heading = title.trim().slice(0, FOLLOW_UP_MAX_TITLE_LENGTH);

  return (
    <Dialog
      open={open}
      onOpenChange={(next: boolean) => {
        if (!next && !sending) onCancel();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('chat.visualize.followUp.title')}</DialogTitle>
          <DialogDescription>{t('chat.visualize.followUp.description')}</DialogDescription>
        </DialogHeader>
        {heading ? (
          <p dir="auto" className="rounded-lg bg-[var(--surface-muted)] px-3 py-2 typography-meta leading-relaxed break-words text-[var(--surface-foreground)]">
            {heading}
          </p>
        ) : null}
        {contextBytes > 0 ? (
          <p className="typography-micro text-muted-foreground">
            {t('chat.visualize.followUp.contextBytes', { bytes: contextBytes })}
          </p>
        ) : null}
        <textarea
          dir="auto"
          aria-label={t('chat.visualize.followUp.promptAria')}
          value={prompt}
          placeholder={t('chat.visualize.followUp.placeholder')}
          rows={4}
          onChange={(event) => onPromptChange(event.target.value)}
          className="w-full resize-y rounded-lg border border-edge bg-background px-3 py-2 typography-body text-foreground outline-none focus-visible:border-foreground/40"
        />
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} disabled={sending}>
            {t('chat.visualize.followUp.cancel')}
          </Button>
          <Button onClick={onConfirm} disabled={sending || prompt.trim() === ''}>
            {sending ? t('chat.visualize.followUp.sending') : t('chat.visualize.followUp.send')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
