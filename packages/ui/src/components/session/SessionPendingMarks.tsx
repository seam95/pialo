import React from 'react';
import { useI18n, type I18nKey } from '@/lib/i18n';
import type { BlockingRequestKinds } from '@/sync/global-blocking-requests';
import { PendingRequestIcon } from './PendingRequestIcon';

const MARKS = [
  {
    kind: 'permission',
    enabled: 'hasPermission',
    labelKey: 'sessions.sidebar.session.status.permissionRequired',
  },
  {
    kind: 'form',
    enabled: 'hasForm',
    labelKey: 'sessions.sidebar.session.status.questionPending',
  },
] as const satisfies ReadonlyArray<{
  kind: 'permission' | 'form';
  enabled: keyof BlockingRequestKinds;
  labelKey: I18nKey;
}>;

export const SessionPendingMarks: React.FC<BlockingRequestKinds> = ({ hasPermission, hasForm }) => {
  const { t } = useI18n();
  if (!hasPermission && !hasForm) return null;

  return (
    <>
      {MARKS.filter((mark) => (mark.enabled === 'hasPermission' ? hasPermission : hasForm)).map((mark) => {
        const label = t(mark.labelKey);
        return (
          <span
            key={mark.kind}
            className="inline-flex shrink-0 items-center"
            aria-label={label}
            title={label}
            data-session-pending-mark={mark.kind}
          >
            <PendingRequestIcon kind={mark.kind} className="text-status-warning" />
          </span>
        );
      })}
    </>
  );
};
