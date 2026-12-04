import React from 'react';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { usePiSubagentSummary } from '@/hooks/usePiSubagents';
import { useSessionMessages } from '@/sync/sync-context';
import { piClient } from '@/lib/pi/client';
import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { normalizeToolName, piSubagentMetadata, subagentDescription } from '@/lib/pi/tools';
import { toBackgroundSubagentPart, toStoppedSubagentPart, type BackgroundSubagentPhase } from '../backgroundSubagentPart';
import { findSubagentCancellation, findSubagentRun, readBackgroundSubagentChildID } from '@/lib/chat/subagent-run';
import { usePiSubagentsStore } from '@/stores/usePiSubagentsStore';
import { useGlobalSessionStatusStore } from '@/sync/global-session-status';
import type { ToolPartProps, ToolRowHeader } from './types';
import { useSubagentChildSessionId } from './subagentChildSession';
import { subagentRowTitle } from './toolDescriptions';
import { ToolPartContent } from './ToolPartContent';

export const SubagentToolPartContent: React.FC<ToolPartProps> = (props) => {
    const { t } = useI18n();
    const directory = useEffectiveDirectory();
    const childSessionID = useSubagentChildSessionId(props.part, directory ?? '');
    const toolName = normalizeToolName(props.part.tool);
    const isAgentCall = toolName === 'agent' || toolName === 'subagent';
    const piMeta = props.part.state.status === 'pending' ? null : piSubagentMetadata(props.part.state.metadata);
    const isPiSubagent = toolName === 'agent' || Boolean(piMeta?.childSessionId);
    const isPiSubsession = isPiSubagent && piMeta?.kind === 'subsession';
    const livePiSubagent = usePiSubagentSummary(isPiSubagent ? props.part.sessionID : null, childSessionID);
    const isPiBackground = isPiSubagent && piMeta?.background === true;

    const backgroundChildID = isPiSubagent ? undefined : readBackgroundSubagentChildID(props.part);
    const status = props.part.state.status;
    const needsMessages = !isPiSubagent && (backgroundChildID !== undefined || status === 'error');
    const messages = useSessionMessages(needsMessages ? props.part.sessionID : '', directory);
    const run = React.useMemo(
        () => (backgroundChildID ? findSubagentRun(messages, backgroundChildID) : undefined),
        [backgroundChildID, messages],
    );
    const stoppedByUser = React.useMemo(
        () => !isPiSubagent && childSessionID !== undefined && findSubagentCancellation(messages, childSessionID),
        [childSessionID, isPiSubagent, messages],
    );
    const backgroundRunning = useGlobalSessionStatusStore((state) => backgroundChildID !== undefined && state.activeSessionIds.has(backgroundChildID));
    const [stopping, setStopping] = React.useState(false);

    const backgroundPhase = React.useMemo((): BackgroundSubagentPhase | undefined => {
        if (!backgroundChildID) return undefined;
        if (run) return { kind: 'finished', run };
        return backgroundRunning ? { kind: 'running' } : { kind: 'unknown' };
    }, [backgroundChildID, backgroundRunning, run]);

    const part = React.useMemo(() => {
        if (backgroundPhase) return toBackgroundSubagentPart(props.part, backgroundPhase);
        return stoppedByUser ? toStoppedSubagentPart(props.part, t('chat.toolPart.background.stoppedNotice')) : props.part;
    }, [backgroundPhase, props.part, stoppedByUser, t]);

    const piBackgroundRunning = isPiBackground && (livePiSubagent?.status === 'running' || livePiSubagent?.status === 'queued');
    const isRunning = isPiSubagent
        ? (isPiBackground ? piBackgroundRunning : status === 'running')
        : (backgroundPhase ? backgroundPhase.kind === 'running' : status === 'running');
    const description = subagentDescription(props.part.state.input);
    const agentName = isAgentCall ? subagentRowTitle(props.part.state.input, livePiSubagent?.role) : undefined;
    const stop = React.useCallback(() => {
        if (!childSessionID) return;
        setStopping(true);
        const stopPromise = isPiSubagent
            ? usePiSubagentsStore.getState().stop(props.part.sessionID, childSessionID, piMeta?.executionId)
            : piClient.stopSubagent({
                sessionID: props.part.sessionID,
                directory,
                childSessionID,
                description,
            });
        stopPromise.catch(() => {
            setStopping(false);
            toast.error(t('chat.toolPart.subagent.stopFailed'));
        });
    }, [childSessionID, description, directory, isPiSubagent, piMeta?.executionId, props.part.sessionID, t]);

    const stopped = isPiSubagent
        ? livePiSubagent?.status === 'stopped' || livePiSubagent?.status === 'interrupted'
        : (backgroundPhase
            ? backgroundPhase.kind === 'finished' && backgroundPhase.run.state === 'cancelled'
            : stoppedByUser);
    const header: ToolRowHeader = {
        label: stopped ? 'stopped' : (isPiSubagent ? piBackgroundRunning : backgroundPhase?.kind === 'running') ? 'background' : undefined,
        durationUnknown: backgroundPhase?.kind === 'unknown',
        stop: isRunning && childSessionID && !stopping
            ? { onStop: stop, ariaLabel: t('chat.toolPart.subagent.stop') }
            : undefined,
    };

    return (
        <ToolPartContent
            {...props}
            part={part}
            header={header}
            subagentSessionId={childSessionID}
            isPiSubagent={isPiSubagent}
            isPiSubsession={isPiSubsession}
            agentName={agentName}
        />
    );
};
