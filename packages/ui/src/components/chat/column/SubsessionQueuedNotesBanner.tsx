import React from 'react';

import type {
  SubsessionQueuedNote,
  SubsessionQueuedNotesSnapshot,
  SubsessionWakePauseReason,
} from '@pialo/contracts';

import { useOpenSessionInView } from '@/components/chat/useOpenSessionInView';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { useSubsessionQueuedNotes } from '@/hooks/useSubsessionQueuedNotes';
import { resumeSubsessionWake } from '@/lib/pi/host-api';
import { piClient } from '@/lib/pi/client';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export interface SubsessionQueuedNotesBannerViewProps {
  notes: readonly SubsessionQueuedNote[];
  wakePausedReason: SubsessionWakePauseReason | null;
  onOpenSession: (childSessionId: string, title: string) => void;
  onResumeWake?: (() => Promise<void>) | undefined;
  resumePending?: boolean | undefined;
}

const endingStatusKey = (note: SubsessionQueuedNote) => {
  if (note.waitsOnUser) return 'chat.subsession.queuedNotes.waiting' as const;
  switch (note.ending) {
    case 'failed':
      return 'chat.subsession.queuedNotes.ending.failed' as const;
    case 'stopped':
      return 'chat.subsession.queuedNotes.ending.stopped' as const;
    case 'lost':
      return 'chat.subsession.queuedNotes.ending.lost' as const;
    default:
      return 'chat.subsession.queuedNotes.ending.finished' as const;
  }
};

const endingToneClass = (note: SubsessionQueuedNote): string => {
  if (note.waitsOnUser) return 'text-[var(--status-warning-text)]';
  if (note.ending === 'failed' || note.ending === 'lost') return 'text-[var(--status-error)]';
  if (note.ending === 'stopped') return 'text-muted-foreground';
  return 'text-[var(--status-success)]';
};

export const SubsessionQueuedNotesBannerView: React.FC<SubsessionQueuedNotesBannerViewProps> = ({
  notes,
  wakePausedReason,
  onOpenSession,
  onResumeWake,
  resumePending,
}) => {
  const { t } = useI18n();
  const [expanded, setExpanded] = React.useState(false);

  if (notes.length === 0) return null;

  const isPaused = wakePausedReason !== null;
  const heading = notes.length === 1
    ? t('chat.subsession.queuedNotes.single', { title: notes[0]?.title ?? '' })
    : t('chat.subsession.queuedNotes.multiple', { count: notes.length });
  const pauseHint = wakePausedReason === 'wake_cap'
    ? t('chat.subsession.queuedNotes.pausedWakeCap')
    : wakePausedReason === 'stopped'
      ? t('chat.subsession.queuedNotes.pausedStopped')
      : wakePausedReason === 'error'
        ? t('chat.subsession.queuedNotes.pausedError')
        : null;

  return (
    <div className="chat-message-column">
      <div
        role="status"
        className={cn(
          'mt-2 max-w-full rounded-lg border px-3 py-2',
          isPaused
            ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-background)]'
            : 'border-[var(--interactive-border)] bg-[var(--surface-elevated)]',
        )}
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-2 text-start focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--interactive-focus-ring)] rounded"
            aria-expanded={expanded}
            aria-label={expanded ? t('chat.subsession.queuedNotes.hide') : t('chat.subsession.queuedNotes.show')}
            onClick={() => setExpanded((current) => !current)}
          >
            <Icon
              name="chat-ai-3"
              className={cn(
                'size-3.5 shrink-0',
                isPaused ? 'text-[var(--status-warning-text)]' : 'text-muted-foreground',
              )}
            />
            <span className="min-w-0 flex-1 truncate typography-meta font-medium text-foreground" dir="auto">
              {heading}
            </span>
            {isPaused ? (
              <span className="shrink-0 rounded bg-[var(--surface-background)]/70 px-1.5 py-0.5 typography-micro font-medium text-[var(--status-warning-text)]">
                {t('chat.subsession.queuedNotes.pausedBadge')}
              </span>
            ) : null}
            <Icon
              name={expanded ? 'arrow-down-s' : 'arrow-right-s'}
              className="size-4 shrink-0 text-muted-foreground"
            />
          </button>
        </div>

        {pauseHint ? (
          <div className="mt-1 flex items-center gap-2 ps-[1.375rem]">
            <p className="min-w-0 flex-1 typography-meta text-[var(--status-warning-text)]">
              {pauseHint}
            </p>
            {onResumeWake ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="shrink-0"
                disabled={resumePending}
                onClick={() => void onResumeWake()}
              >
                {resumePending ? t('chat.subsession.queuedNotes.resuming') : t('chat.subsession.queuedNotes.resumeAutoWake')}
              </Button>
            ) : null}
          </div>
        ) : null}

        {expanded ? (
          <div className="mt-2 space-y-2 border-t border-[var(--interactive-border)]/60 pt-2">
            {notes.map((note) => (
              <div
                key={note.noteId}
                className="rounded-md bg-[var(--surface-background)]/70 px-2.5 py-2"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="min-w-0 flex-1 truncate typography-ui-label font-medium text-foreground" dir="auto">
                    {note.title}
                  </span>
                  <span className={cn('shrink-0 typography-micro font-medium', endingToneClass(note))}>
                    {t(endingStatusKey(note))}
                  </span>
                  {note.contextUsage ? (
                    <span className="shrink-0 typography-micro text-muted-foreground" dir="auto">
                      {t('chat.subsession.queuedNotes.contextPercent', {
                        percent: Math.round(note.contextUsage.percent),
                      })}
                    </span>
                  ) : null}
                  {note.worktreeBranch ? (
                    <span className="inline-flex max-w-[14rem] items-center gap-1 truncate typography-micro text-muted-foreground" dir="ltr">
                      <Icon name="git-branch" className="size-3 shrink-0" />
                      <span className="truncate">{note.worktreeBranch}</span>
                    </span>
                  ) : null}
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="shrink-0"
                    onClick={() => onOpenSession(note.childSessionId, note.title)}
                  >
                    {t('chat.subsession.queuedNotes.open')}
                    <Icon name="external-link" className="ms-1 size-3" />
                  </Button>
                </div>
                {note.excerpt ? (
                  <p
                    className="mt-1 line-clamp-4 whitespace-pre-wrap break-words typography-meta text-muted-foreground"
                    dir="auto"
                  >
                    {note.excerpt.replaceAll(' ⏎ ', '\n')}
                    {note.totalChars > [...note.excerpt].length ? '…' : ''}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
};

export interface SubsessionQueuedNotesBannerProps {
  sessionId: string | null;
  directory?: string;
  sessionIsWorking: boolean;
  isMobile: boolean;
  snapshotOverride?: SubsessionQueuedNotesSnapshot | null;
}

export const SubsessionQueuedNotesBanner: React.FC<SubsessionQueuedNotesBannerProps> = ({
  sessionId,
  directory,
  sessionIsWorking,
  isMobile,
  snapshotOverride,
}) => {
  const liveSnapshot = useSubsessionQueuedNotes(snapshotOverride === undefined ? sessionId : null);
  const openSessionInView = useOpenSessionInView();
  const snapshot = snapshotOverride === undefined ? liveSnapshot : snapshotOverride;
  const { t } = useI18n();
  const [resumePending, setResumePending] = React.useState(false);

  const handleResumeWake = React.useCallback(async () => {
    if (!sessionId || resumePending) return;
    setResumePending(true);
    try {
      await resumeSubsessionWake(piClient, sessionId);
    } catch {
      toast.error(t('chat.subsession.queuedNotes.resumeFailed'));
    } finally {
      setResumePending(false);
    }
  }, [resumePending, sessionId, t]);

  const handleOpen = React.useCallback((childSessionId: string, title: string) => {
    openSessionInView({
      sessionId: childSessionId,
      directory,
      label: title,
      readOnly: false,
      isMobile,
    });
  }, [directory, isMobile, openSessionInView]);

  if (sessionIsWorking || !snapshot || snapshot.notes.length === 0) return null;

  const wakePaused = snapshot.wakePausedReason !== null;
  return (
    <SubsessionQueuedNotesBannerView
      key={snapshot.parentSessionId}
      onResumeWake={wakePaused && sessionId ? handleResumeWake : undefined}
      resumePending={resumePending}
      notes={snapshot.notes}
      wakePausedReason={snapshot.wakePausedReason}
      onOpenSession={handleOpen}
    />
  );
};
