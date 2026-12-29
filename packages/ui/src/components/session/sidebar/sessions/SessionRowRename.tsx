import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { handleSessionRenameKeyDown } from '@/components/session/sessionRenameKeyboard';
import { useI18n } from '@/lib/i18n';
import type { ProjectEntry } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { SessionTimelineRowBody } from './SessionTimelineRowBody';
import { sessionDetailedRowPaddingLeft, sessionTreeRowPaddingLeft } from './sessionTreeGeometry';

type SessionRowRenameProps = {
  sessionRowKey: string;
  depth: number;
  isTwoLineRow: boolean;
  isOneLineTimelineRow: boolean;
  isActive: boolean;
  repeat: boolean;
  timelineProject: ProjectEntry | null;
  tooltipProjectLabel: string | null;
  tooltipBranchLabel: string | null;
  draft: string;
  setDraft: (value: string) => void;
  onSave: (titleOverride?: string) => void;
  onCancel: () => void;
  formRef: React.RefObject<HTMLFormElement | null>;
  inputRef: React.RefObject<HTMLInputElement | null>;
};

export function SessionRowRename({
  sessionRowKey,
  depth,
  isTwoLineRow,
  isOneLineTimelineRow,
  isActive,
  repeat,
  timelineProject,
  tooltipProjectLabel,
  tooltipBranchLabel,
  draft,
  setDraft,
  onSave,
  onCancel,
  formRef,
  inputRef,
}: SessionRowRenameProps): React.ReactNode {
  const { t } = useI18n();
  const renameForm = (
    <form
      ref={formRef}
      data-session-rename-form={sessionRowKey}
      className="flex h-[1lh] w-full items-center gap-2 typography-ui-label"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(draft);
      }}
    >
      <input
        ref={inputRef}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        className="flex-1 min-w-0 bg-transparent typography-ui-label outline-none placeholder:text-muted-foreground"
        placeholder={t('sessions.sidebar.session.menu.rename')}
        onKeyDown={(event) => handleSessionRenameKeyDown(event, onCancel)}
      />
      <button
        type="submit"
        aria-label={t('sessions.sidebar.session.rename.save')}
        title={t('sessions.sidebar.session.rename.save')}
        className="shrink-0 text-muted-foreground hover:text-foreground"
      >
        <Icon name="check" className="size-3.5" />
      </button>
      <button
        type="button"
        onClick={onCancel}
        aria-label={t('sessions.sidebar.session.rename.cancel')}
        title={t('sessions.sidebar.session.rename.cancel')}
        className="shrink-0 text-muted-foreground hover:text-foreground"
      >
        <Icon name="close" className="size-3.5" />
      </button>
    </form>
  );
  if (isTwoLineRow) {
    return (
      <div
        data-session-row-box=""
        style={{ paddingInlineStart: sessionDetailedRowPaddingLeft(depth) }}
        className={cn(
          'group relative my-0.5 flex items-center rounded-md pe-2',
          'py-1.5',
          isActive && !repeat && 'tr-selected text-interactive-selection-foreground',
        )}
      >
        <SessionTimelineRowBody
          compact={isOneLineTimelineRow}
          project={timelineProject}
          projectLabel={tooltipProjectLabel}
          title={renameForm}
          titleClassName="text-foreground"
          branchLabel={tooltipBranchLabel}
          statusDot={null}
          pinnedMarker={null}
          timeSlot={null}
          directoryIndicator={null}
          zombieIndicator={null}
          hideMetaOnHoverClass=""
        />
      </div>
    );
  }
  return (
    <div
      data-session-row-box=""
      style={{ paddingInlineStart: sessionTreeRowPaddingLeft(depth) }}
      className="group relative my-0.5 flex items-center gap-1.5 rounded-md py-1 pe-2"
    >
      <span aria-hidden className="inline-flex flex-none items-center">
        <span className="w-3.5 flex-shrink-0" />
        <span className="h-4 w-4 flex-shrink-0" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0">
        {renameForm}
      </div>
    </div>
  );
}
