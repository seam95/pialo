import React from 'react';

import type { SessionTodoItem, SessionTodoScope } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Button } from '@/components/ui/button';
import { useObserveSessionTodos } from '@/hooks/useObserveSessionTodos';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useSessionTodosEntry, useSessionTodosStore } from '@/stores/useSessionTodosStore';
import { useSessionUIStore } from '@/sync/session-ui-store';

import { WorkStatusCollapsibleSection, WorkStatusMeter, WorkStatusRow } from './WorkStatusPrimitives';
import { useReportWorkStatusPresence } from './presenceContext';
import { WorkStatusTouchContext } from './touchContext';

type Props = {
  sessionId: string | null;
  directory: string | null;
};

const STATUS_ICON = {
  pending: { name: 'time' },
  in_progress: { name: 'record-circle', color: 'var(--status-info)' },
  completed: { name: 'checkbox-circle', color: 'var(--status-success)' },
} satisfies Record<SessionTodoItem['status'], { name: IconName; color?: string }>;

const ACTIVE_ROW_CLASS = 'bg-[color-mix(in_srgb,var(--status-info)_11%,transparent)] text-foreground shadow-[inset_2px_0_0_0_var(--status-info)] rtl:shadow-[inset_-2px_0_0_0_var(--status-info)]';

const StatusIcon: React.FC<{ icon: { name: IconName; color?: string }; className?: string }> = ({ icon, className }) => (
  <Icon
    name={icon.name}
    className={cn('size-[13px] shrink-0', !icon.color && 'text-muted-foreground', className)}
    style={icon.color ? { color: icon.color } : undefined}
  />
);

export const WorkStatusTasksSection: React.FC<Props> = ({ sessionId, directory }) => {
  const { t } = useI18n();
  const touch = React.useContext(WorkStatusTouchContext);
  const creationPending = useSessionUIStore((state) => (
    sessionId !== null && state.pendingDraftSends.get(sessionId)?.sessionCreated === false
  ));
  const scope = React.useMemo<SessionTodoScope | null>(
    () => (sessionId && directory && !creationPending ? { sessionId, directory } : null),
    [creationPending, directory, sessionId],
  );
  const entry = useSessionTodosEntry(scope);
  useObserveSessionTodos(scope);
  const load = useSessionTodosStore((state) => state.load);

  const todos = entry.snapshot?.todos ?? [];
  const done = todos.filter((todo) => todo.status === 'completed').length;
  const total = todos.length;
  const active = todos.find((todo) => todo.status === 'in_progress') ?? null;

  useReportWorkStatusPresence('tasks', total > 0 || entry.status === 'error');

  if (!scope || (total === 0 && entry.status !== 'error')) return null;

  const collapsedContent = active ? (
    <WorkStatusRow
      leading={<StatusIcon icon={STATUS_ICON[active.status]} />}
      label={active.activeForm}
      tooltip={active.content}
    />
  ) : null;

  return (
    <WorkStatusCollapsibleSection
      id="tasks"
      title={t('chat.workStatus.section.tasks')}
      icon="list-check-2"
      defaultExpanded
      summary={total > 0 ? <span aria-label={t('chat.workStatus.tasks.progress', { done, total })}>{done}/{total}</span> : undefined}
      collapsedContent={collapsedContent}
    >
      {total > 0 ? <WorkStatusMeter percent={(done / total) * 100} color="var(--status-success)" /> : null}
      <ScrollableOverlay outerClassName={touch ? 'max-h-[22rem]' : 'max-h-[14rem]'} disableHorizontal>
        <div className="space-y-0.5">
          {entry.status === 'error' ? (
            <div className="space-y-1 px-1.5 py-1.5">
              <p className="text-[0.6875rem] leading-4 text-muted-foreground">{t('chat.workStatus.tasks.loadFailed')}</p>
              <Button type="button" variant="ghost" size="sm" className="h-6 px-1.5 text-[0.6875rem]" onClick={() => void load(scope)}>
                {t('chat.workStatus.tasks.retry')}
              </Button>
            </div>
          ) : null}

          {todos.map((todo, index) => {
            const inProgress = todo.status === 'in_progress';
            return (
              <WorkStatusRow
                key={`${index}-${todo.content}`}
                leading={<StatusIcon icon={STATUS_ICON[todo.status]} />}
                label={(
                  <span className={cn(todo.status === 'completed' && 'text-muted-foreground line-through')}>
                    {inProgress ? todo.activeForm : todo.content}
                  </span>
                )}
                tooltip={todo.content}
                ariaCurrent={inProgress ? 'step' : undefined}
                className={inProgress ? ACTIVE_ROW_CLASS : undefined}
              />
            );
          })}
        </div>
      </ScrollableOverlay>
    </WorkStatusCollapsibleSection>
  );
};
