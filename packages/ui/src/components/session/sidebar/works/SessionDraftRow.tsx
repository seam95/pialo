import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { SessionRelativeTime } from '@/components/session/SessionRelativeTime';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import type { SessionDraft } from '@/stores/useSessionDraftsStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useGitBranchLabel } from '@/stores/useGitStore';
import { formatProjectLabel } from '../utils';
import { TimelineProjectIcon, TimelineProjectName } from '../sessions/SessionTimelineRowBody';
import { useZoneProjectNames } from '../sessions/useZoneProjectNames';
import { isRowBoxClick } from '../sessions/rowBoxClick';
import { sessionDetailedRowPaddingLeft, sessionTreeRowPaddingLeft } from '../sessions/sessionTreeGeometry';
import { useSessionDraftRow } from './useSessionDraftRow';

type Props = {
  draft: SessionDraft;
  depth: number;
  detailed: boolean;
  mixed: boolean;
  alwaysShowActions: boolean;
  mobileVariant: boolean;
  setSessionSwitcherOpen: (open: boolean) => void;
};

export function SessionDraftRow({ draft, depth, detailed: detailedRequested, mixed, alwaysShowActions, mobileVariant, setSessionSwitcherOpen }: Props): React.ReactNode {
  const { t } = useI18n();
  const { isOpen, firstLine, attachmentCount, label, open, discard: discardDraft } = useSessionDraftRow(draft, () => {
    if (mobileVariant) setSessionSwitcherOpen(false);
  });
  const project = useProjectsStore(React.useCallback(
    (state) => (detailedRequested && mixed && draft.projectId ? state.projects.find((entry) => entry.id === draft.projectId) ?? null : null),
    [detailedRequested, mixed, draft.projectId],
  ));
  const projectNamed = useZoneProjectNames();
  const showSessionTime = useSessionDisplayStore((state) => state.showSessionTime);
  const branch = useGitBranchLabel(detailedRequested ? draft.directory : null);
  const detailed = detailedRequested && Boolean(project || branch || (firstLine && attachmentCount > 0));
  const discard = (event: React.MouseEvent): void => {
    event.stopPropagation();
    discardDraft();
  };

  return (
    <div
      role="presentation"
      style={{ paddingInlineStart: detailed ? sessionDetailedRowPaddingLeft(depth) : sessionTreeRowPaddingLeft(depth) }}
      onClick={(event) => {
        if (isRowBoxClick(event)) open();
      }}
      className={cn(
        'group/draft relative my-0.5 flex cursor-pointer select-none rounded-md pe-2 transition-[background-color,color] duration-150 ease-out motion-reduce:transition-none',
        detailed ? 'py-1.5' : 'py-1',
        detailed ? 'flex-col gap-px' : 'items-center gap-1.5',
        isOpen ? 'tr-selected text-interactive-selection-foreground' : 'hover:bg-interactive-hover/60',
        '[&:has([role="button"]:focus-visible)]:ring-2 [&:has([role="button"]:focus-visible)]:ring-inset [&:has([role="button"]:focus-visible)]:ring-ring',
      )}
    >
      <div className={cn('flex w-full min-w-0 flex-1 items-center gap-1.5', detailed && 'h-5')}>
      {detailed ? null : (
        <span className="inline-flex flex-none items-center">
          <span aria-hidden className="w-3.5 flex-shrink-0" />
          <span className="inline-flex size-4 flex-shrink-0 items-center justify-center text-muted-foreground">
            <Icon name="edit" className="h-3 w-3" />
          </span>
        </span>
      )}
      <div className="@container relative flex min-w-0 flex-1 items-center [--tr-actions-reserve:1.5rem]">
        <div
          role="button"
          tabIndex={0}
          className={cn('flex min-w-0 flex-1 items-center focus-visible:outline-none', alwaysShowActions && 'pe-7')}
          aria-label={t('sessions.sidebar.draft.openAria', { label })}
          onClick={open}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
            event.preventDefault();
            open();
          }}
        >
          <span
            dir="auto"
            className={cn(
              'tr-ui-start-align min-w-0 flex-1 truncate typography-ui-label italic',
              isOpen ? 'text-interactive-selection-foreground' : 'tr-title-rest',
              !alwaysShowActions && 'group-hover/draft:tr-actions-mask group-has-[:focus-visible]/draft:tr-actions-mask',
            )}
          >
            {label}
          </span>
        </div>
        <div className={cn(
          'absolute inset-e-0 top-1/2 z-10 flex -translate-y-1/2 items-center',
          alwaysShowActions
            ? 'opacity-100'
            : 'pointer-events-none opacity-0 group-hover/draft:pointer-events-auto group-hover/draft:opacity-100 group-has-[:focus-visible]/draft:pointer-events-auto group-has-[:focus-visible]/draft:opacity-100',
        )}>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={t('sessions.sidebar.draft.discard')}
                onClick={discard}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <Icon name="close" className="h-3.5 w-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={6}>{t('sessions.sidebar.draft.discard')}</TooltipContent>
          </Tooltip>
        </div>
      </div>
      <span className="flex flex-shrink-0 items-center gap-1">
        {!detailed && firstLine && attachmentCount > 0 ? <Icon name="attachment-2" className="h-3 w-3 text-muted-foreground" /> : null}
        {showSessionTime && draft.updatedAt > 0 ? (
          <span className="typography-micro leading-none text-muted-foreground tabular-nums">
            <SessionRelativeTime timestamp={draft.updatedAt} className="typography-micro" />
          </span>
        ) : null}
      </span>
      </div>
      {detailed ? (
        <div className="flex h-4 w-full min-w-0 items-center gap-1">
          {project ? <TimelineProjectIcon project={project} label={projectNamed ? null : formatProjectLabel(project.label?.trim() || project.path)} /> : null}
          {project && projectNamed ? <TimelineProjectName project={project} separated={false} /> : null}
          <Icon name="edit" className="h-3 w-3 flex-shrink-0 text-muted-foreground" />
          {branch ? <span dir="ltr" className="min-w-0 truncate typography-micro text-muted-foreground">{branch}</span> : null}
          {firstLine && attachmentCount > 0 ? <Icon name="attachment-2" className="ms-auto h-3 w-3 flex-shrink-0 text-muted-foreground" /> : null}
        </div>
      ) : null}
    </div>
  );
}
