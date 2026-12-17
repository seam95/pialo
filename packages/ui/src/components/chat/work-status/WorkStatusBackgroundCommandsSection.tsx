import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { formatSessionActivityDuration } from '@/components/session/sessionActivityDurationFormat';
import { useDurationTickerNow } from '@/hooks/useDurationTicker';
import { useI18n } from '@/lib/i18n';
import { isSubagentChildSession } from '@/lib/chat/subagentList';
import { formatTime } from '@/lib/timeFormat';
import type { RunningImageJob } from '@/lib/chat/background-image';
import { piClient } from '@/lib/pi/client';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { backgroundImagesOfSessions, useBackgroundImagesStore } from '@/sync/background-images';
import { backgroundShellsOfSessions, sessionsInTree, useBackgroundShellsStore, type TrackedShell } from '@/sync/background-shells';
import { stopBackgroundCommands, useBackgroundCommandStoppingIds } from '@/sync/background-command-actions';
import {
  isForegroundShellStopping,
  useForegroundShellStopping,
  useForegroundShellStoppingIds,
} from '@/components/chat/message/parts/foregroundShellStop';
import { WorkStatusCollapsibleSection, WorkStatusRow } from './WorkStatusPrimitives';
import { useReportWorkStatusPresence } from './presenceContext';
import { WorkStatusTouchContext } from './touchContext';

type Props = {
  sessionId: string | null;
  directory: string | null;
};

const SECTION_ID = 'backgroundCommands';
const STOP_BUTTON_CLASS = 'shrink-0 text-status-error/80 hover:bg-transparent hover:text-status-error';

const useTreeIds = (sessionId: string, workingSessionIds: ReadonlySet<string>): ReadonlySet<string> => {
  const treeKey = useGlobalSessionsStore(React.useCallback((state) => (
    workingSessionIds.size === 0
      ? ''
      : sessionsInTree(workingSessionIds, sessionId, (id) => {
        const session = state.entityById.get(id);
        return isSubagentChildSession(session) ? session?.parentID ?? undefined : undefined;
      }).join('\n')
  ), [sessionId, workingSessionIds]));
  return React.useMemo(() => new Set(treeKey ? treeKey.split('\n') : []), [treeKey]);
};

const useSessionTreeShells = (sessionId: string): TrackedShell[] => {
  const treeIds = useTreeIds(sessionId, useBackgroundShellsStore((state) => state.sessionIds));
  return useBackgroundShellsStore(useShallow(React.useCallback((state) => (
    treeIds.size === 0 ? [] : backgroundShellsOfSessions(state.byId, treeIds)
  ), [treeIds])));
};

const useSessionTreeImages = (sessionId: string): RunningImageJob[] => {
  const treeIds = useTreeIds(sessionId, useBackgroundImagesStore((state) => state.sessionIds));
  return useBackgroundImagesStore(useShallow(React.useCallback((state) => (
    treeIds.size === 0 ? [] : backgroundImagesOfSessions(state.byId, treeIds)
  ), [treeIds])));
};

const useStopShells = (rootSessionId: string, rootDirectory: string | undefined) => {
  const { t } = useI18n();
  const managedStopping = useBackgroundCommandStoppingIds();
  const [legacyStopping, setLegacyStopping] = React.useState<ReadonlySet<string>>(() => new Set());
  const stoppingIds = React.useMemo(
    () => new Set([...managedStopping, ...legacyStopping]),
    [legacyStopping, managedStopping],
  );

  const stop = React.useCallback((shells: readonly TrackedShell[]) => {
    const pending = shells.filter((shell) => !stoppingIds.has(shell.id) && !isForegroundShellStopping(shell.id));
    if (pending.length === 0) return;
    const managed = pending.filter((shell) => shell.source === 'background_command');
    if (managed.length > 0) {
      void stopBackgroundCommands(
        managed.map((shell) => ({ sessionId: shell.sessionID, commandId: shell.id })),
      ).catch(() => { toast.error(t('chat.toolPart.background.stopFailed')); });
    }
    const legacy = pending.filter((shell) => shell.source === 'shell');
    if (legacy.length === 0) return;
    setLegacyStopping((current) => new Set([...current, ...legacy.map((shell) => shell.id)]));
    const bySession = new Map<string, [TrackedShell, ...TrackedShell[]]>();
    for (const shell of legacy) {
      const group = bySession.get(shell.sessionID);
      if (group) group.push(shell);
      else bySession.set(shell.sessionID, [shell]);
    }
    for (const [sessionID, [first, ...rest]] of bySession) {
      const sessionDirectory = sessionID === rootSessionId
        ? rootDirectory
        : useGlobalSessionsStore.getState().entityById.get(sessionID)?.directory ?? first.directory;
      const toStop = (shell: TrackedShell) => ({ shellID: shell.id, shellDirectory: shell.directory, command: shell.command });
      piClient.stopBackgroundShells({
        sessionID,
        sessionDirectory,
        shells: [toStop(first), ...rest.map(toStop)],
      }).catch(() => {
        setLegacyStopping((current) => {
          const next = new Set(current);
          for (const shell of [first, ...rest]) next.delete(shell.id);
          return next;
        });
        toast.error(t('chat.toolPart.background.stopFailed'));
      });
    }
  }, [rootDirectory, rootSessionId, stoppingIds, t]);

  return { stoppingIds, stop };
};

const ShellElapsed: React.FC<{ startedAt: number }> = ({ startedAt }) => {
  const { t } = useI18n();
  const now = useDurationTickerNow(true);
  return <span dir="auto">{formatSessionActivityDuration(now - startedAt, t)}</span>;
};

const StopButton: React.FC<{
  label: string;
  ariaLabel?: string;
  tooltip: string;
  disabled: boolean;
  onClick: () => void;
}> = ({ label, ariaLabel, tooltip, disabled, onClick }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <span className="inline-flex shrink-0">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={disabled}
          aria-busy={disabled || undefined}
          onClick={onClick}
          aria-label={ariaLabel}
          className={STOP_BUTTON_CLASS}
        >
          {label}
        </Button>
      </span>
    </TooltipTrigger>
    <TooltipContent side="top" sideOffset={6}>{tooltip}</TooltipContent>
  </Tooltip>
);

const CommandLabel: React.FC<{ command: string }> = ({ command }) => (
  <Tooltip delayDuration={500}>
    <TooltipTrigger asChild>
      <span className="font-mono text-foreground">{command}</span>
    </TooltipTrigger>
    <TooltipContent side="top" sideOffset={4} className="max-w-[min(36rem,90vw)] [text-wrap:wrap]">
      <ScrollableOverlay as="pre" outerClassName="max-h-[50vh]" className="whitespace-pre-wrap break-words font-mono" disableHorizontal>
        {command}
      </ScrollableOverlay>
    </TooltipContent>
  </Tooltip>
);

const imageName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

const ImageName: React.FC<{ job: RunningImageJob }> = ({ job }) => (
  <Tooltip delayDuration={500}>
    <TooltipTrigger asChild>
      <span dir="ltr" className="tr-ui-start-align font-mono text-foreground">{imageName(job.path)}</span>
    </TooltipTrigger>
    <TooltipContent side="top" sideOffset={4} className="max-w-[min(36rem,90vw)] break-words">
      <div className="font-mono">{job.path}</div>
      <div className="text-muted-foreground">{job.model}</div>
    </TooltipContent>
  </Tooltip>
);

const ShellRow: React.FC<{
  shell: TrackedShell;
  fromSubagent: boolean;
  stopping: boolean;
  onStop: (shell: TrackedShell) => void;
}> = ({ shell, fromSubagent, stopping, onStop }) => {
  const { t } = useI18n();
  const stoppingFromRow = useForegroundShellStopping(shell.id);
  const pending = stopping || stoppingFromRow;
  const title = useGlobalSessionsStore((state) => fromSubagent ? state.entityById.get(shell.sessionID)?.title : undefined);
  const start = formatTime(shell.startedAt, { precision: 'second' });
  return (
    <WorkStatusRow
      icon="terminal-box"
      labelDir="ltr"
      label={<CommandLabel command={shell.command} />}
      detail={(
        <>
          {start && <><time dir="auto" dateTime={new Date(shell.startedAt).toISOString()}>{start}</time> · </>}
          {fromSubagent ? t('chat.backgroundShells.subagent') : t('chat.toolPart.background.currentSession')}
          {title && <> · <bdi>{title}</bdi></>}
        </>
      )}
      value={(
        <>
          <ShellElapsed startedAt={shell.startedAt} />
          <StopButton
            label={pending ? t('chat.toolPart.background.stopping') : t('chat.backgroundShells.stop')}
            ariaLabel={t('chat.backgroundShells.stopAria', { command: shell.command })}
            tooltip={pending ? t('chat.toolPart.background.stopping') : t('contextTooltips.chat.shellStop')}
            disabled={pending}
            onClick={() => onStop(shell)}
          />
        </>
      )}
    />
  );
};

const ImageRow: React.FC<{ job: RunningImageJob; fromSubagent: boolean }> = ({ job, fromSubagent }) => {
  const { t } = useI18n();
  return (
    <WorkStatusRow
      icon="image"
      label={(
        <>
          <span className="text-muted-foreground">{t('chat.backgroundImages.generating')}</span>{' '}
          <ImageName job={job} />
        </>
      )}
      detail={fromSubagent ? t('chat.backgroundShells.subagent') : undefined}
      value={<ShellElapsed startedAt={job.startedAt} />}
    />
  );
};

export const WorkStatusBackgroundCommandsSection: React.FC<Props> = ({ sessionId, directory }) => {
  const { t } = useI18n();
  const touch = React.useContext(WorkStatusTouchContext);
  const rootId = sessionId ?? '';
  const shells = useSessionTreeShells(rootId);
  const images = useSessionTreeImages(rootId);
  const { stoppingIds, stop } = useStopShells(rootId, directory ?? undefined);
  const stopOne = React.useCallback((shell: TrackedShell) => stop([shell]), [stop]);
  const foregroundStoppingIds = useForegroundShellStoppingIds();

  const count = shells.length + images.length;
  useReportWorkStatusPresence(SECTION_ID, count > 0);

  if (!sessionId || count === 0) return null;

  const allStopping = shells.every((shell) => stoppingIds.has(shell.id) || foregroundStoppingIds.has(shell.id));
  const stopAll = shells.length > 1 ? (
    <StopButton
      label={allStopping ? t('chat.toolPart.background.stopping') : t('chat.backgroundShells.stopAll')}
      tooltip={allStopping ? t('chat.toolPart.background.stopping') : t('contextTooltips.chat.shellStopAll')}
      disabled={allStopping}
      onClick={() => stop(shells)}
    />
  ) : undefined;

  return (
    <WorkStatusCollapsibleSection
      id={SECTION_ID}
      title={t('chat.workStatus.section.backgroundCommands')}
      icon={shells.length > 0 ? 'terminal-box' : 'image'}
      defaultExpanded
      summary={count}
      action={stopAll}
    >
      <ScrollableOverlay outerClassName={touch ? 'max-h-[22rem]' : 'max-h-[21rem]'} disableHorizontal>
        <div className="space-y-0.5">
          {shells.map((shell) => (
            <ShellRow
              key={shell.id}
              shell={shell}
              fromSubagent={shell.sessionID !== sessionId}
              stopping={stoppingIds.has(shell.id)}
              onStop={stopOne}
            />
          ))}
          {images.map((job) => (
            <ImageRow key={job.id} job={job} fromSubagent={job.sessionID !== sessionId} />
          ))}
        </div>
      </ScrollableOverlay>
    </WorkStatusCollapsibleSection>
  );
};
