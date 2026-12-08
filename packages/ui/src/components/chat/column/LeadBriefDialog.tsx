import React from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import type { PiClient } from '@/lib/pi/client';
import { useLeadBrief } from '@/hooks/useLeadBrief';

interface LeadBriefDialogProps {
  sessionId: string;
  client: PiClient;
  onClose: () => void;
}

export const LeadBriefDialog: React.FC<LeadBriefDialogProps> = ({ sessionId, client, onClose }) => {
  const { t } = useI18n();
  const { brief, failed } = useLeadBrief(client, sessionId);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('chat.leadBrief.title')}
      tabIndex={-1}
      onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}
      className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--surface-background)]/70 p-6"
    >
      <div className="max-h-[70vh] w-full max-w-2xl overflow-auto rounded-lg border border-edge bg-[var(--surface-elevated)] p-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="typography-ui-label font-medium text-foreground">{t('chat.leadBrief.title')}</h3>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>{t('chat.leadBrief.close')}</Button>
        </div>
        {failed ? (
          <p className="typography-meta text-muted-foreground">{t('chat.leadBrief.readFailed')}</p>
        ) : brief === null ? (
          <p className="typography-meta text-muted-foreground">{t('chat.leadBrief.loading')}</p>
        ) : brief.text.length === 0 ? (
          <p className="typography-meta text-muted-foreground">{t('chat.leadBrief.empty')}</p>
        ) : (
          <div dir="auto" className="typography-markdown min-w-0 whitespace-pre-wrap break-words text-foreground">
            {brief.text}
          </div>
        )}
      </div>
    </div>
  );
};
