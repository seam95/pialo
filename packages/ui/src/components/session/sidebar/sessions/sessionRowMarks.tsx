import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { PendingRequestIcon } from '@/components/session/PendingRequestIcon';
import { useI18n } from '@/lib/i18n';
import { RowMarkTooltip } from './RowMarkTooltip';

export function WorktreeMark({ label }: { label: string | null }): React.ReactNode {
  const { t } = useI18n();
  const markLabel = label?.trim() || t('sessions.sidebar.work.worktreeMark');
  return (
    <RowMarkTooltip label={markLabel}>
      <span className="inline-flex flex-shrink-0 items-center" aria-label={markLabel}>
        <Icon name="worktree" className="h-3 w-3 text-muted-foreground" />
      </span>
    </RowMarkTooltip>
  );
}

export function LeadMark(): React.ReactNode {
  const { t } = useI18n();
  const leadLabel = t('sessions.sidebar.session.status.lead');
  return (
    <RowMarkTooltip label={leadLabel}>
      <span className="inline-flex flex-shrink-0 items-center" aria-label={leadLabel}>
        <Icon name="chat-ai-3" className="h-3 w-3 text-muted-foreground" />
      </span>
    </RowMarkTooltip>
  );
}

export function PinnedMark(): React.ReactNode {
  const { t } = useI18n();
  const pinnedLabel = t('sessions.sidebar.session.status.pinned');
  return (
    <RowMarkTooltip label={pinnedLabel}>
      <span className="inline-flex flex-shrink-0 items-center" aria-label={pinnedLabel}>
        <Icon name="pushpin" className="h-3 w-3 text-muted-foreground" />
      </span>
    </RowMarkTooltip>
  );
}

export function UnsentInputMark(): React.ReactNode {
  const { t } = useI18n();
  const label = t('sessions.sidebar.session.status.unsentInput');
  return (
    <RowMarkTooltip label={label}>
      <span className="inline-flex flex-shrink-0 items-center text-muted-foreground" aria-label={label}>
        <Icon name="pencil" className="h-3 w-3" />
      </span>
    </RowMarkTooltip>
  );
}

export function SessionWorktreeMoveSpinner(): React.ReactNode {
  const { t } = useI18n();
  return (
    <Icon
      name="loader-4"
      className="h-3 w-3 flex-shrink-0 animate-spin text-status-info"
      aria-label={t('sessions.sidebar.session.status.movingToWorktree')}
    />
  );
}

export function PendingRequestMark({ hasPermission, hasForm }: { hasPermission: boolean; hasForm: boolean }): React.ReactNode {
  const { t } = useI18n();
  if (!hasPermission && !hasForm) return null;
  const label = hasPermission
    ? t('sessions.sidebar.session.status.permissionRequired')
    : t('sessions.sidebar.session.status.questionPending');
  return (
    <RowMarkTooltip label={label}>
      <span className="inline-flex flex-shrink-0 items-center text-status-warning" aria-label={label}>
        <PendingRequestIcon kind={hasPermission ? 'permission' : 'form'} />
      </span>
    </RowMarkTooltip>
  );
}
