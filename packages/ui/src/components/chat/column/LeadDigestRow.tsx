import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { formatDateTime } from '@/lib/timeFormat';
import { dismissLeadSuggestion } from '@/lib/pi/host-api';
import { getLeadDigest } from '@/lib/sessionLead';
import { sendLeadReply } from '@/sync/session-lead';
import { piClient } from '@/lib/pi/client';
import type { Metadata } from '@/lib/pi/model';
import { LeadBriefDialog } from './LeadBriefDialog';

interface LeadDigestRowProps {
  sessionId: string;
  directory?: string;
  metadata: Metadata | undefined;
}

export const LeadDigestRow: React.FC<LeadDigestRowProps> = ({ sessionId, directory, metadata }) => {
  const { t } = useI18n();
  const digest = getLeadDigest(metadata);
  const [expanded, setExpanded] = React.useState(false);
  const [briefOpen, setBriefOpen] = React.useState(false);
  const [answered, setAnswered] = React.useState<ReadonlySet<number>>(() => new Set());
  const [dismissed, setDismissed] = React.useState<ReadonlySet<number>>(() => new Set());

  if (digest === null) return null;

  const handleAnswer = (index: number, question: string, option: string): void => {
    setAnswered((current) => new Set([...current, index]));
    void sendLeadReply(piClient, sessionId, directory ?? null, question, option).catch(() => {
      toast.error(t('chat.leadDigest.replyFailed'));
      setAnswered((current) => {
        const next = new Set(current);
        next.delete(index);
        return next;
      });
    });
  };

  const handleDismiss = (index: number, suggestion: string): void => {
    setDismissed((current) => new Set([...current, index]));
    void dismissLeadSuggestion(piClient, sessionId, suggestion).catch(() => {
      setDismissed((current) => {
        const next = new Set(current);
        next.delete(index);
        return next;
      });
    });
  };

  return (
    <div role="status" className="border-b border-edge">
      <div className="flex tr-composer-row items-center gap-2 ps-3 pe-1.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setExpanded((value) => !value)}
          onMouseDown={(event) => event.preventDefault()}
          aria-expanded={expanded}
          className="min-w-0 flex-1 shrink justify-start gap-2 px-0 typography-meta font-normal normal-case text-muted-foreground hover:!bg-transparent hover:text-foreground has-[>svg]:px-0"
        >
          <Icon name="chat-ai-3" className="size-3.5 shrink-0" aria-hidden="true" />
          {digest.needsYou.length > 0 ? (
            <span className="shrink-0 rounded bg-[var(--status-warning-background)] px-1.5 py-0.5 typography-micro font-medium text-[var(--status-warning-text)]">
              {t('chat.leadDigest.decisions', { count: digest.needsYou.filter((_, index) => !answered.has(index)).length })}
            </span>
          ) : null}
          <span className="min-w-0 flex-1 truncate text-start">
            {t('chat.leadDigest.active', { count: digest.now.length })}
          </span>
          <span className="shrink-0 typography-micro text-muted-foreground">
            {formatDateTime(digest.updatedAt, { hour: 'numeric', minute: '2-digit' })}
          </span>
          <Icon name={expanded ? 'arrow-up-s' : 'arrow-down-s'} className="size-4 shrink-0" aria-hidden="true" />
        </Button>
      </div>
      {expanded ? (
        <div className="space-y-2 border-t border-edge px-3 py-2">
          <div className="flex items-center justify-between">
            <p className="typography-ui-label font-medium text-foreground">{t('chat.leadDigest.needsYou')}</p>
            <Button type="button" variant="ghost" size="xs" onClick={() => setBriefOpen(true)}>
              {t('chat.leadDigest.viewBrief')}
            </Button>
          </div>
          {digest.needsYou.map((question, index) => (
            <div key={`${index}-${question.question.slice(0, 12)}`} className="rounded-md bg-[var(--surface-elevated)] px-2.5 py-2">
              <p dir="auto" className="typography-meta text-foreground">{question.question}</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {(question.recommended !== undefined ? [question.recommended, ...question.options.filter((option) => option !== question.recommended)] : question.options).map((option) => (
                  <Button
                    key={option}
                    type="button"
                    size="xs"
                    variant={option === question.recommended ? 'default' : 'outline'}
                    disabled={answered.has(index)}
                    onClick={() => handleAnswer(index, question.question, option)}
                  >
                    {option}
                  </Button>
                ))}
              </div>
            </div>
          ))}
          <p className="typography-ui-label font-medium text-foreground">{t('chat.leadDigest.now')}</p>
          {digest.now.map((line) => (
            <p dir="auto" key={line} className="typography-meta text-muted-foreground">{line}</p>
          ))}
          <p className="typography-ui-label font-medium text-foreground">{t('chat.leadDigest.news')}</p>
          {digest.news.map((line) => (
            <p dir="auto" key={line} className="typography-meta text-muted-foreground">{line}</p>
          ))}
          <p className="typography-ui-label font-medium text-foreground">{t('chat.leadDigest.suggestions')}</p>
          {digest.suggestions.map((suggestion, index) => (
            dismissed.has(index) ? null : (
              <div key={suggestion} className="flex items-center gap-2">
                <span dir="auto" className="min-w-0 flex-1 truncate typography-meta text-muted-foreground">{suggestion}</span>
                <Button type="button" variant="ghost" size="xs" onClick={() => handleDismiss(index, suggestion)}>
                  {t('chat.leadDigest.ignore')}
                </Button>
              </div>
            )
          ))}
        </div>
      ) : null}
      {briefOpen ? (
        <LeadBriefDialog sessionId={sessionId} client={piClient} onClose={() => setBriefOpen(false)} />
      ) : null}
    </div>
  );
};
