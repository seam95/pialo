import React from 'react';
import type { LeadDigestTaskStatus } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { formatCompactElapsed } from '@/components/chat/work-status/telemetry';
import { useOpenChildSession } from '@/components/chat/work-status/useOpenChildSession';
import { useI18n, type I18nKey } from '@/lib/i18n';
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

const TASK_STATUS_KEY = {
  active: 'chat.leadDigest.taskStatus.active',
  waiting: 'chat.leadDigest.taskStatus.waiting',
  blocked: 'chat.leadDigest.taskStatus.blocked',
  done: 'chat.leadDigest.taskStatus.done',
  failed: 'chat.leadDigest.taskStatus.failed',
} as const satisfies Record<LeadDigestTaskStatus, I18nKey>;

const TASK_STATUS_STYLE = {
  active: { backgroundColor: 'var(--status-info-background)', color: 'var(--status-info-text)' },
  waiting: { backgroundColor: 'var(--surface-muted)', color: 'var(--muted-foreground)' },
  blocked: { backgroundColor: 'var(--status-warning-background)', color: 'var(--status-warning-text)' },
  done: { backgroundColor: 'var(--status-success-background)', color: 'var(--status-success-text)' },
  failed: { backgroundColor: 'var(--status-error-background)', color: 'var(--status-error-text)' },
} as const satisfies Record<LeadDigestTaskStatus, React.CSSProperties>;

export const LeadDigestRow: React.FC<LeadDigestRowProps> = ({ sessionId, directory, metadata }) => {
  const { t } = useI18n();
  const digest = getLeadDigest(metadata);
  const openChildSession = useOpenChildSession(directory ?? null, sessionId);
  const [expanded, setExpanded] = React.useState(false);
  const [briefOpen, setBriefOpen] = React.useState(false);
  const [answered, setAnswered] = React.useState<ReadonlySet<number>>(() => new Set());
  const [dismissed, setDismissed] = React.useState<ReadonlySet<number>>(() => new Set());

  if (digest === null) return null;

  const tasks = digest.tasks ?? [];
  const activeCount = tasks.length > 0
    ? tasks.filter((task) => task.status !== 'done' && task.status !== 'failed').length
    : digest.now.length;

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
            {t('chat.leadDigest.active', { count: activeCount })}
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
            <p className="typography-ui-label font-medium text-foreground">
              {digest.needsYou.length > 0 ? t('chat.leadDigest.needsYou') : t('chat.leadDigest.tasks')}
            </p>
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
          {tasks.length > 0 ? (
            <div data-lead-digest-tasks="" className="space-y-1.5">
              {digest.needsYou.length > 0 ? (
                <p className="typography-ui-label font-medium text-foreground">{t('chat.leadDigest.tasks')}</p>
              ) : null}
              {tasks.map((task, index) => {
                const status = task.status ?? 'active';
                return (
                  <article key={`${task.sessionId ?? index}-${task.title}`} className="rounded-md bg-[var(--surface-elevated)] px-2.5 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="shrink-0 rounded px-1.5 py-0.5 typography-micro font-medium"
                        style={TASK_STATUS_STYLE[status]}
                      >
                        {t(TASK_STATUS_KEY[status])}
                      </span>
                      <span dir="auto" className="min-w-0 flex-1 truncate typography-meta font-medium text-foreground">
                        {task.title}
                      </span>
                      {task.elapsedMs !== undefined && task.elapsedMs > 0 ? (
                        <span
                          aria-label={`${t('chat.leadDigest.elapsed')} ${formatCompactElapsed(task.elapsedMs)}`}
                          className="shrink-0 typography-micro tabular-nums text-muted-foreground"
                        >
                          {formatCompactElapsed(task.elapsedMs)}
                        </span>
                      ) : null}
                      {task.sessionId && directory ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => openChildSession(task.sessionId ?? '', task.title)}
                        >
                          {t('chat.leadDigest.openSession')}
                        </Button>
                      ) : null}
                    </div>
                    {task.dependsOn && task.dependsOn.length > 0 ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1 typography-micro text-muted-foreground">
                        <span>{t('chat.leadDigest.dependsOn')}</span>
                        {task.dependsOn.map((dependency) => (
                          <span key={dependency} dir="auto" className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-foreground">
                            {dependency}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {task.evidence && task.evidence.length > 0 ? (
                      <div className="mt-1.5 space-y-1">
                        <p className="typography-micro text-muted-foreground">{t('chat.leadDigest.evidence')}</p>
                        <ul className="space-y-0.5">
                          {task.evidence.map((entry) => (
                            <li key={entry} className="flex items-start gap-1.5 typography-micro text-muted-foreground">
                              <Icon name="checkbox-circle" className="mt-0.5 size-3 shrink-0 text-[var(--status-success)]" aria-hidden="true" />
                              <span dir="auto" className="min-w-0 break-words">{entry}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          ) : null}
          {digest.now.length > 0 ? (
            <>
              <p className="typography-ui-label font-medium text-foreground">{t('chat.leadDigest.now')}</p>
              {digest.now.map((line) => (
                <p dir="auto" key={line} className="typography-meta text-muted-foreground">{line}</p>
              ))}
            </>
          ) : null}
          {digest.news.length > 0 ? (
            <>
              <p className="typography-ui-label font-medium text-foreground">{t('chat.leadDigest.news')}</p>
              {digest.news.map((line) => (
                <p dir="auto" key={line} className="typography-meta text-muted-foreground">{line}</p>
              ))}
            </>
          ) : null}
          {digest.suggestions.length > 0 ? (
            <>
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
            </>
          ) : null}
        </div>
      ) : null}
      {briefOpen ? (
        <LeadBriefDialog sessionId={sessionId} client={piClient} onClose={() => setBriefOpen(false)} />
      ) : null}
    </div>
  );
};
