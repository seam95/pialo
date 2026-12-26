import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { BackgroundLogDialogContent } from '@/components/chat/message/parts/toolRow/BackgroundLogDialogContent';
import { useBackgroundCommandOutput } from '@/hooks/useBackgroundCommandOutput';
import { useI18n } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
import { cn } from '@/lib/utils';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useUIStore } from '@/stores/useUIStore';
import { useBackgroundImagesStore } from '@/sync/background-images';
import { stopBackgroundCommands } from '@/sync/background-command-actions';
import {
  sessionTreeBackgroundTasks,
  useBackgroundShellsStore,
  type BackgroundTaskEntry,
} from '@/sync/background-shells';

type TasksSurfaceViewProps = {
  sessionId: string | null;
  directory: string | null;
  commandId: string | null;
  visible: boolean;
};

const statusBadgeTone = (status: BackgroundTaskEntry['status']): string => {
  if (status === 'running') return 'text-[var(--status-info)]';
  if (status === 'failed') return 'text-[var(--status-error-text)]';
  if (status === 'stopped') return 'text-[var(--status-warning-text)]';
  return 'text-[var(--status-success-text)]';
};

const CommandTaskLogPane: React.FC<{
  entry: BackgroundTaskEntry;
  visible: boolean;
}> = ({ entry, visible }) => {
  const { t } = useI18n();
  const state = useBackgroundCommandOutput(entry.ownerSessionId, entry.id, visible);

  if (state.page) {
    return (
      <BackgroundLogDialogContent
        key={`${entry.ownerSessionId}:${entry.id}:${state.page.startLine}:${state.page.endLine}:${state.page.totalBytes}`}
        state={{
          sessionId: entry.ownerSessionId,
          commandId: entry.id,
          initialOutput: state.output,
          initialPage: state.page,
        }}
      />
    );
  }

  return (
    <div className="p-4 typography-meta text-muted-foreground">
      {state.error ? (
        <div className="flex items-center gap-2">
          <span>{t('chat.toolPart.background.readFailed')}</span>
          <Button type="button" variant="ghost" size="xs" onClick={state.retry}>
            {t('chat.toolPart.background.retry')}
          </Button>
        </div>
      ) : (
        <pre className="whitespace-pre-wrap break-words font-mono text-foreground">{state.output || t('common.loading')}</pre>
      )}
    </div>
  );
};

export const TasksSurfaceView: React.FC<TasksSurfaceViewProps> = ({
  sessionId,
  directory,
  commandId,
  visible,
}) => {
  const { t } = useI18n();
  const openContextPanelTab = useUIStore((state) => state.openContextPanelTab);
  const shellsById = useBackgroundShellsStore((state) => state.byId);
  const endedShells = useBackgroundShellsStore((state) => state.ended);
  const imagesById = useBackgroundImagesStore((state) => state.byId);
  const entityById = useGlobalSessionsStore((state) => state.entityById);
  const [stoppingIds, setStoppingIds] = React.useState<ReadonlySet<string>>(() => new Set());

  const tasks = React.useMemo(
    () => (sessionId
      ? sessionTreeBackgroundTasks(sessionId, { shellsById, endedShells, imagesById, entityById })
      : []),
    [endedShells, entityById, imagesById, sessionId, shellsById],
  );

  const selectedEntry = React.useMemo(
    () => (commandId ? tasks.find((task) => task.id === commandId) ?? null : null),
    [commandId, tasks],
  );

  const handleStop = React.useCallback(async (entry: BackgroundTaskEntry) => {
    if (entry.status !== 'running' || stoppingIds.has(entry.id)) return;
    setStoppingIds((prev) => new Set([...prev, entry.id]));
    try {
      if (entry.kind === 'background_command') {
        await stopBackgroundCommands([{ sessionId: entry.ownerSessionId, commandId: entry.id }]);
      } else if (entry.kind === 'shell') {
        const sessionDirectory = entityById.get(entry.ownerSessionId)?.directory ?? entry.directory ?? directory ?? undefined;
        await piClient.stopBackgroundShells({
          sessionID: entry.ownerSessionId,
          sessionDirectory,
          shells: [{ shellID: entry.id, shellDirectory: entry.directory ?? directory ?? '', command: entry.command }],
        });
      }
    } catch {
      toast.error(t('chat.toolPart.background.stopFailed'));
    } finally {
      setStoppingIds((prev) => {
        const next = new Set(prev);
        next.delete(entry.id);
        return next;
      });
    }
  }, [directory, entityById, stoppingIds, t]);

  if (commandId && selectedEntry) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-background" data-tasks-detail-view={selectedEntry.id}>
        <div
          data-subview-toolbar="tasks"
          className="flex h-10 shrink-0 items-center gap-2 border-b border-edge-muted bg-background px-2"
        >
          {directory ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => openContextPanelTab(directory, { mode: 'tasks', dedupeKey: 'tasks' })}
            >
              <Icon name="arrow-left" className="me-1 size-3.5" />
              {t('tasksView.back')}
            </Button>
          ) : null}
          <span className="min-w-0 flex-1 truncate font-mono typography-meta text-foreground">{selectedEntry.command}</span>
          <span className={cn('shrink-0 typography-micro font-medium', statusBadgeTone(selectedEntry.status))}>
            {t(`tasksView.${selectedEntry.status}`)}
          </span>
          {selectedEntry.status === 'running' && selectedEntry.kind !== 'image' ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={stoppingIds.has(selectedEntry.id)}
              onClick={() => void handleStop(selectedEntry)}
            >
              {t('tasksView.stop')}
            </Button>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {selectedEntry.kind === 'background_command' ? (
            <CommandTaskLogPane entry={selectedEntry} visible={visible} />
          ) : selectedEntry.kind === 'shell' ? (
            <div className="p-4 typography-meta text-muted-foreground" data-legacy-shell-notice="true">
              {t('tasksView.legacyShellNoLogs')}
            </div>
          ) : (
            <div className="space-y-1 p-4 typography-meta" data-image-task-summary="true">
              <div className="font-medium text-foreground">{t('tasksView.imageTaskSummary')}</div>
              <div className="font-mono text-muted-foreground">{selectedEntry.command}</div>
              {selectedEntry.description ? <div className="text-muted-foreground">{selectedEntry.description}</div> : null}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (commandId && !selectedEntry) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-background" data-tasks-missing-view={commandId}>
        <div
          data-subview-toolbar="tasks"
          className="flex h-10 shrink-0 items-center gap-2 border-b border-edge-muted bg-background px-2"
        >
          {directory ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => openContextPanelTab(directory, { mode: 'tasks', dedupeKey: 'tasks' })}
            >
              <Icon name="arrow-left" className="me-1 size-3.5" />
              {t('tasksView.back')}
            </Button>
          ) : null}
          <span className="min-w-0 flex-1 truncate typography-ui-label font-medium text-foreground">{t('tasksView.title')}</span>
        </div>
        <div className="flex flex-1 items-center justify-center p-6 text-center typography-meta text-muted-foreground">
          {t('tasksView.empty')}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-tasks-list-view="true">
      <div
        data-subview-toolbar="tasks"
        className="flex h-10 shrink-0 items-center justify-between border-b border-edge-muted bg-background px-3"
      >
        <span className="typography-ui-label font-medium text-foreground">{t('tasksView.title')}</span>
        <span className="typography-micro tabular-nums text-muted-foreground">{tasks.length}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {tasks.length === 0 ? (
          <div className="flex h-full items-center justify-center p-6 text-center typography-meta text-muted-foreground">
            {t('tasksView.empty')}
          </div>
        ) : (
          <div className="space-y-1">
            {tasks.map((entry) => {
              const fromSubagent = sessionId !== null && entry.ownerSessionId !== sessionId;
              if (commandId && !selectedEntry) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-background" data-tasks-missing-view={commandId}>
        <div
          data-subview-toolbar="tasks"
          className="flex h-10 shrink-0 items-center gap-2 border-b border-edge-muted bg-background px-2"
        >
          {directory ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => openContextPanelTab(directory, { mode: 'tasks', dedupeKey: 'tasks' })}
            >
              <Icon name="arrow-left" className="me-1 size-3.5" />
              {t('tasksView.back')}
            </Button>
          ) : null}
          <span className="min-w-0 flex-1 truncate typography-ui-label font-medium text-foreground">{t('tasksView.title')}</span>
        </div>
        <div className="flex flex-1 items-center justify-center p-6 text-center typography-meta text-muted-foreground">
          {t('tasksView.empty')}
        </div>
      </div>
    );
  }

  return (
                <div
                  key={entry.id}
                  data-task-row={entry.id}
                  className="flex items-center gap-2 rounded-md border border-border/50 px-2.5 py-2 hover:bg-interactive-hover/40"
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-start"
                    onClick={() => {
                      if (!directory) return;
                      openContextPanelTab(directory, {
                        mode: 'tasks',
                        dedupeKey: `task:${entry.id}`,
                        label: entry.command,
                        ownerSessionId: sessionId,
                      });
                    }}
                  >
                    <div className="truncate font-mono typography-meta text-foreground">{entry.command}</div>
                    <div className="flex items-center gap-2 typography-micro text-muted-foreground">
                      <span>{fromSubagent ? t('tasksView.source.subagent') : t('tasksView.source.main')}</span>
                      <span className={statusBadgeTone(entry.status)}>{t(`tasksView.${entry.status}`)}</span>
                    </div>
                  </button>
                  {entry.status === 'running' && entry.kind !== 'image' ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={stoppingIds.has(entry.id)}
                      onClick={() => void handleStop(entry)}
                    >
                      {t('tasksView.stop')}
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
