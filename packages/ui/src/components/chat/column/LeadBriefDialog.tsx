import React from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import type { LeadBriefContent } from '@pialo/contracts';

interface LeadBriefDialogProps {
  sessionId: string;
  directory?: string;
  fetchBrief: (sessionId: string) => Promise<LeadBriefContent>;
  onClose: () => void;
}

export const LeadBriefDialog: React.FC<LeadBriefDialogProps> = ({ sessionId, fetchBrief, onClose }) => {
  const { t } = useI18n();
  const [brief, setBrief] = React.useState<LeadBriefContent | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    fetchBrief(sessionId)
      .then((content) => {
        if (active) setBrief(content);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [fetchBrief, sessionId]);

  return (
    <div role="dialog" aria-label={t('chat.leadBrief.title')} className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--surface-background)]/70 p-6">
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
          <pre dir="auto" className="whitespace-pre-wrap break-words font-mono typography-code text-foreground">{brief.text}</pre>
        )}
      </div>
    </div>
  );
};
