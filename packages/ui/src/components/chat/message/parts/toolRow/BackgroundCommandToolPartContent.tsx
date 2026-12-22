import React from 'react';
import type { WireBackgroundCommand } from '@pialo/contracts';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/components/ui';
import { useBackgroundShellsStore } from '@/sync/background-shells';
import { stopBackgroundCommands, useBackgroundCommandStopping } from '@/sync/background-command-actions';
import type { ToolPartProps } from './types';
import { ToolPartContent } from './ToolPartContent';
import { toBackgroundCommandPart, inputCommandOf, type BackgroundCommandPhase } from '../backgroundCommandPart';
import { useBackgroundCommandOutput } from '@/hooks/useBackgroundCommandOutput';

const endedCommandOf = (ended: {
  id: string;
  command: string;
  startedAt: number;
  endedAt: number;
  exit?: number;
  status: string;
} | undefined): WireBackgroundCommand | undefined => {
  if (!ended || ended.status === 'unknown') return undefined;
  const status = ended.status === 'failed' || ended.status === 'timeout' || ended.status === 'killed'
    ? 'failed'
    : ended.status === 'stopped'
      ? 'stopped'
      : 'exited';
  const command: WireBackgroundCommand = {
    id: ended.id,
    command: ended.command,
    status,
    startedAt: ended.startedAt,
    endedAt: ended.endedAt,
    truncated: false,
  };
  if (ended.exit !== undefined) command.exitCode = ended.exit;
  return command;
};

export const BackgroundCommandToolPartContent: React.FC<ToolPartProps & { commandId: string }> = ({ commandId, ...props }) => {
  const { t } = useI18n();
  const running = useBackgroundShellsStore((state) => state.byId.get(commandId));
  const ended = useBackgroundShellsStore((state) => state.ended.get(commandId));
  const stopping = useBackgroundCommandStopping(commandId);
  const isStartAction = props.part.state.status !== 'pending' && props.part.state.input?.action === 'start';
  const live = useBackgroundCommandOutput(props.part.sessionID, commandId, isStartAction && props.isExpanded);

  const endedCommand = endedCommandOf(ended);
  const phase = React.useMemo((): BackgroundCommandPhase => {
    if (endedCommand) return { kind: 'ended', command: endedCommand, output: live.command?.status === endedCommand.status ? live.output : '' };
    if (live.command && live.command.status !== 'running') return { kind: 'ended', command: live.command, output: live.output };
    if (running) return { kind: 'running', output: live.output };
    return { kind: 'unknown' };
  }, [endedCommand, live.command, live.output, running]);
  const command = phase.kind === 'ended' ? phase.command.command : running?.command ?? ended?.command ?? live.command?.command ?? inputCommandOf(props.part);
  const part = React.useMemo(
    () => toBackgroundCommandPart(props.part, phase, t('chat.toolPart.background.stoppedLabel')),
    [phase, props.part, t],
  );

  const stop = React.useCallback(() => {
    if (phase.kind !== 'running' || stopping) return;
    void stopBackgroundCommands([{ sessionId: props.part.sessionID, commandId }]).catch(() => {
      toast.error(t('chat.toolPart.background.stopFailed'));
    });
  }, [commandId, phase.kind, props.part.sessionID, stopping, t]);

  const backgroundLog = React.useMemo(() => {
    if (!isStartAction || !props.isExpanded) return undefined;
    const legacyTruncated = live.page === undefined && live.command?.truncated === true;
    const showControls = live.page !== undefined
      && (live.page.hasMoreBefore || live.page.issue !== undefined || live.page.truncated);
    if (!showControls && live.following && !live.error && !legacyTruncated) return undefined;
    const controls: import('./types').BackgroundLogControls = {
      sessionId: props.part.sessionID,
      commandId,
      legacyTruncated,
      following: live.following,
      loadingEarlier: live.loadingEarlier,
      error: live.error,
      atCardLimit: live.atCardLimit,
      onLoadEarlier: live.loadEarlier,
      onFollowLatest: live.followLatest,
      onRetry: live.retry,
    };
    if (live.page) controls.page = live.page;
    return controls;
  }, [
    commandId,
    isStartAction,
    live.atCardLimit,
    live.command?.truncated,
    live.error,
    live.followLatest,
    live.following,
    live.loadEarlier,
    live.loadingEarlier,
    live.page,
    live.retry,
    props.isExpanded,
    props.part.sessionID,
  ]);

  return (
    <ToolPartContent
      {...props}
      part={part}
      header={{
        label: phase.kind === 'ended' ? phase.command.status : phase.kind,
        durationUnknown: phase.kind === 'unknown',
        stop: phase.kind === 'running' ? {
          onStop: stop,
          pending: stopping,
          ariaLabel: stopping ? t('chat.toolPart.background.stopping') : t('chat.toolPart.background.stop'),
        } : undefined,
        command,
        backgroundLog,
      }}
    />
  );
};
