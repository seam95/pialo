import React from 'react';

import { turnHeaderCanStick } from '../lib/turns/stickyPrompt';
import { getTurnsWithLaterAssistant } from '../lib/turns/liveActivity';
import type { ChatMessageEntry } from '../lib/turns/types';
import { useTurnRecords } from '../hooks/useTurnRecords';
import { buildHistoryEntries, findFirstVisibleMessageId } from '../lib/turns/timelineEntries';
import { buildTimelineRows } from '../lib/turns/timelineRows';
import { streamPerfCount, streamPerfMeasure } from '@/stores/utils/streamDebug';
import { EMPTY_STATIC_ENTRY_MESSAGES, EMPTY_UNGROUPED_MESSAGE_IDS } from './emptyCollections';
import { useSentQuoteMarks } from './useSentQuoteMarks';
import type { RenderEntry, RenderRow } from './types';
import type { ActivityRenderMode } from '@/stores/useUIStore';

export const useTimelineRows = (
    sessionKey: string,
    displayMessages: ChatMessageEntry[],
    options: {
        showReasoningTraces: boolean;
        stickyUserHeader: boolean;
        activityRenderMode: ActivityRenderMode;
        sessionTurnActive: boolean;
        activeStreamingMessageId: string | null;
        turnExpansion: Map<string, boolean>;
        protectedRowKeys?: ReadonlySet<string>;
    },
) => {
    const { showReasoningTraces, stickyUserHeader, activityRenderMode, sessionTurnActive, activeStreamingMessageId, turnExpansion, protectedRowKeys } = options;
    const { projection, staticTurns, streamingTurn } = useTurnRecords(displayMessages, {
        sessionKey,
    });
    const hasUngroupedStaticEntries = projection.ungroupedMessageIds.size > 0;
    const tailHasAssistant = Boolean(streamingTurn?.assistantMessages.length);
    const turnsWithLaterAssistant = React.useMemo(() => {
        const retired = getTurnsWithLaterAssistant(staticTurns);
        if (tailHasAssistant) {
            for (const turn of staticTurns) retired.add(turn.turnId);
        }
        return retired;
    }, [staticTurns, tailHasAssistant]);
    const staticEntryMessages = hasUngroupedStaticEntries ? displayMessages : EMPTY_STATIC_ENTRY_MESSAGES;
    const staticEntryUngroupedIds = hasUngroupedStaticEntries ? projection.ungroupedMessageIds : EMPTY_UNGROUPED_MESSAGE_IDS;
    const trailingStreamingEntry = React.useMemo<RenderEntry | undefined>(() => {
        if (streamingTurn) {
            return {
                kind: 'turn',
                key: `turn:${streamingTurn.turnId}`,
                turn: streamingTurn,
                isLastTurn: streamingTurn.turnId === projection.lastTurnId,
            } satisfies RenderEntry;
        }

        if (projection.ungroupedMessageIds.size === 0) {
            return undefined;
        }

        const lastMessage = displayMessages[displayMessages.length - 1];
        if (!lastMessage || !projection.ungroupedMessageIds.has(lastMessage.info.id)) {
            return undefined;
        }

        return {
            kind: 'ungrouped',
            key: `msg:${lastMessage.info.id}`,
            message: lastMessage,
            nextMessage: undefined,
            isFirstRow: findFirstVisibleMessageId(displayMessages) === lastMessage.info.id,
        } satisfies RenderEntry;
    }, [displayMessages, projection.lastTurnId, projection.ungroupedMessageIds, streamingTurn]);

    if (trailingStreamingEntry) {
        streamPerfCount('ui.message_list.render.streaming');
    }

    const trailingEntryFirstMessage = trailingStreamingEntry
        ? (trailingStreamingEntry.kind === 'turn' ? trailingStreamingEntry.turn.userMessage : trailingStreamingEntry.message)
        : undefined;
    const previousHistoryEntriesRef = React.useRef<RenderEntry[]>([]);
    const hasStreamingTurn = Boolean(streamingTurn);
    const historyEntries = React.useMemo(() => streamPerfMeasure('ui.message_list.render_entries_ms', () => {
        const entries = buildHistoryEntries({
            staticTurns,
            lastTurnId: projection.lastTurnId,
            turnsWithLaterAssistant,
            messages: staticEntryMessages,
            ungroupedMessageIds: staticEntryUngroupedIds,
            hasStreamingTurn,
            trailingEntryFirstMessage,
        }, previousHistoryEntriesRef.current);
        previousHistoryEntriesRef.current = entries;
        return entries;
    }), [hasStreamingTurn, projection.lastTurnId, staticEntryMessages, staticEntryUngroupedIds, staticTurns, trailingEntryFirstMessage, turnsWithLaterAssistant]);

    const trailingKey = trailingStreamingEntry?.key ?? null;
    const trailingGenerationRef = React.useRef(0);
    const lastTrailingKeyRef = React.useRef<string | null>(trailingKey);
    if (lastTrailingKeyRef.current !== trailingKey) {
        trailingGenerationRef.current += 1;
        lastTrailingKeyRef.current = trailingKey;
    }
    const [liveTailOverride, setLiveTailOverride] = React.useState<{ generation: number; baseKey: string; entry: RenderEntry } | null>(null);
    const onLiveTailStructureChange = React.useCallback((baseEntry: RenderEntry, liveEntry: RenderEntry | null) => {
        const generation = trailingGenerationRef.current;
        setLiveTailOverride((previous) => {
            if (!liveEntry) {
                return previous && previous.baseKey === baseEntry.key ? null : previous;
            }
            if (previous && previous.generation === generation && previous.baseKey === baseEntry.key && previous.entry === liveEntry) {
                return previous;
            }
            return { generation, baseKey: baseEntry.key, entry: liveEntry };
        });
    }, []);
    const effectiveTrailingEntry = trailingStreamingEntry
        && liveTailOverride?.generation === trailingGenerationRef.current
        && liveTailOverride.baseKey === trailingStreamingEntry.key
        ? liveTailOverride.entry
        : trailingStreamingEntry;
    useSentQuoteMarks(sessionKey, historyEntries, effectiveTrailingEntry);
    const allEntries = React.useMemo(() => {
        return effectiveTrailingEntry ? [...historyEntries, effectiveTrailingEntry] : historyEntries;
    }, [effectiveTrailingEntry, historyEntries]);

    const lastTurn = projection.turns[projection.turns.length - 1];
    const lastTurnStreaming = lastTurn !== undefined && activeStreamingMessageId !== null
        && lastTurn.assistantMessages.some((message) => message.info.id === activeStreamingMessageId);
    const runningTurnId = sessionTurnActive && lastTurn !== undefined
        && (lastTurn.assistantMessages.length === 0 || lastTurnStreaming)
        ? lastTurn.turnId
        : null;
    const finishedTurnId = !sessionTurnActive && lastTurn !== undefined && lastTurn.assistantMessages.length > 0
        ? lastTurn.turnId
        : null;
    const previousRowsRef = React.useRef<RenderRow[]>([]);
    const rows = React.useMemo(() => streamPerfMeasure('ui.message_list.render_rows_ms', () => {
        const next = buildTimelineRows(allEntries, {
            activityRenderMode,
            runningTurnId,
            finishedTurnId,
            expandedTurns: turnExpansion,
            showReasoningTraces,
            protectedRowKeys,
        }, previousRowsRef.current);
        previousRowsRef.current = next;
        return next;
    }), [activityRenderMode, allEntries, finishedTurnId, protectedRowKeys, runningTurnId, showReasoningTraces, turnExpansion]);

    const stickyRowIndices = React.useMemo(() => {
        if (!stickyUserHeader) return undefined;
        const indices: number[] = [];
        rows.forEach((row, index) => {
            if (row.kind === 'turn-head' && turnHeaderCanStick(row.entry.turn.userMessage)) indices.push(index);
        });
        return indices.length > 0 ? indices : undefined;
    }, [rows, stickyUserHeader]);

    return { projection, allEntries, trailingStreamingEntry, onLiveTailStructureChange, rows, stickyRowIndices };
};
