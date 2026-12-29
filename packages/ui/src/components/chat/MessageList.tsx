import React from 'react';
import type { LegendListRef } from '@legendapp/list/react';

import { useUIStore } from '@/stores/useUIStore';
import { FadeInDisabledProvider } from './message/FadeInOnReveal';
import { streamPerfCount, streamPerfMark } from '@/stores/utils/streamDebug';
import type { StreamPhase } from './message/types';
import type { ChatMessageEntry } from './lib/turns/types';
import { LiveTailSource } from './timeline/LiveTailSource';
import { createLiveTailStore } from './timeline/liveTailStore';
import { TimelineList } from './timeline/TimelineList';
import { useReplyAnnouncement } from './timeline/useReplyAnnouncement';
import { useStableEvent } from './timeline/useStableEvent';
import { useTurnExpansion } from './timeline/useTurnExpansion';
import { useDisplayMessages } from './timeline/useDisplayMessages';
import { useTimelineRows } from './timeline/useTimelineRows';
import { useUserSendAnimation } from './timeline/useUserSendAnimation';
import { useTimelineListBinding } from './timeline/useTimelineListBinding';
import { useTimelineRowIndexes } from './timeline/useTimelineRowIndexes';
import { useMessageListHandle } from './timeline/useMessageListHandle';
import type {
    ListMetrics,
    MessageListHandle,
    RetryOverlay,
    TimelineScrollContainerProps,
} from './timeline/types';

export type { MessageListHandle } from './timeline/types';

interface MessageListProps {
    sessionKey: string;
    messages: ChatMessageEntry[];
    sessionIsWorking?: boolean;
    sessionTurnActive?: boolean;
    activeStreamingMessageId?: string | null;
    activeStreamingPhase?: StreamPhase | null;
    retryOverlay?: RetryOverlay | null;
    isLoadingOlder: boolean;
    scrollToBottom?: () => void;
    directory?: string;
    registerList?: (list: LegendListRef | null) => void;
    endPinningReleased?: boolean;
    composerOverlayHeight?: number;
    onIsAtEndChange?: (isAtEnd: boolean) => void;
    onListMetricsChange?: (metrics: ListMetrics) => void;
    onTimelineDataChange?: () => void;
    listHeader?: React.ReactNode;
    listFooter?: React.ReactNode;
    scrollContainerProps?: TimelineScrollContainerProps;
}

const MessageList = React.forwardRef<MessageListHandle, MessageListProps>(({
    sessionKey,
    messages,
    sessionIsWorking = false,
    sessionTurnActive = false,
    activeStreamingMessageId = null,
    activeStreamingPhase = null,
    retryOverlay = null,
    scrollToBottom,
    directory,
    registerList,
    endPinningReleased = false,
    composerOverlayHeight = 0,
    onIsAtEndChange,
    onListMetricsChange,
    onTimelineDataChange,
    listHeader,
    listFooter,
    scrollContainerProps,
}, ref) => {
    streamPerfMark('react.message_list_render');
    streamPerfCount('ui.message_list.render');
    const activityRenderMode = useUIStore((state) => state.activityRenderMode);
    const showReasoningTraces = useUIStore((state) => state.showReasoningTraces);
    const stickyUserHeader = useUIStore((state) => state.stickyUserHeader);
    const stableScrollToBottom = useStableEvent(() => {
        scrollToBottom?.();
    });

    const [selectionHold, setSelectionHold] = React.useState<{ sessionKey: string; keys: readonly string[] } | null>(null);
    const commentHeldMapRef = React.useRef<{ sessionKey: string; entries: Map<string, string[]> }>({
        sessionKey,
        entries: new Map(),
    });
    const [commentHold, setCommentHold] = React.useState<{ sessionKey: string; keys: readonly string[] } | null>(null);
    if (commentHeldMapRef.current.sessionKey !== sessionKey) {
        commentHeldMapRef.current = { sessionKey, entries: new Map() };
    }
    const selectionHeldKeys = selectionHold?.sessionKey === sessionKey ? selectionHold.keys : null;
    const commentHeldKeys = commentHold?.sessionKey === sessionKey ? commentHold.keys : null;
    const handleSelectionHoldChange = React.useCallback((keys: readonly string[] | null) => {
        setSelectionHold(keys && keys.length > 0 ? { sessionKey, keys } : null);
    }, [sessionKey]);
    const handleCommentHold = React.useCallback((ownerKey: string, rowKeys: string[] | null) => {
        if (commentHeldMapRef.current.sessionKey !== sessionKey) {
            commentHeldMapRef.current = { sessionKey, entries: new Map() };
        }
        const map = commentHeldMapRef.current.entries;
        if (rowKeys && rowKeys.length > 0) {
            map.set(ownerKey, rowKeys);
        } else if (!map.delete(ownerKey)) {
            return;
        }
        const merged = new Set<string>();
        for (const keys of map.values()) {
            for (const key of keys) merged.add(key);
        }
        const next = merged.size > 0 ? [...merged] : null;
        setCommentHold((previous) => {
            const prevKeys = previous?.sessionKey === sessionKey ? previous.keys : null;
            if (prevKeys?.join('\n') === next?.join('\n')) return previous;
            return next ? { sessionKey, keys: next } : null;
        });
    }, [sessionKey]);
    const protectedRowKeys = React.useMemo<ReadonlySet<string> | undefined>(() => {
        if ((!selectionHeldKeys || selectionHeldKeys.length === 0) && (!commentHeldKeys || commentHeldKeys.length === 0)) {
            return undefined;
        }
        const set = new Set<string>();
        selectionHeldKeys?.forEach((key) => set.add(key));
        commentHeldKeys?.forEach((key) => set.add(key));
        return set;
    }, [commentHeldKeys, selectionHeldKeys]);

    const { turnExpansion, toggleTurnActivity, expandTurnActivity } = useTurnExpansion(activityRenderMode, sessionKey);
    const { displayMessages } = useDisplayMessages(messages, sessionKey, directory, retryOverlay);
    const { projection: _projection, allEntries, trailingStreamingEntry, onLiveTailStructureChange, rows, stickyRowIndices } = useTimelineRows(sessionKey, displayMessages, {
        showReasoningTraces,
        stickyUserHeader,
        activityRenderMode,
        sessionTurnActive,
        activeStreamingMessageId,
        turnExpansion,
        protectedRowKeys,
    });
    const [liveTail] = React.useState(createLiveTailStore);
    const {
        listRef,
        handleRegisterList,
        stableIsAtEndChange,
        stableTimelineDataChange,
        stableListMetricsChange,
    } = useTimelineListBinding({ registerList, onIsAtEndChange, onTimelineDataChange, onListMetricsChange });
    const { shouldAnimateUserMessage, onUserAnimationConsumed } = useUserSendAnimation(sessionKey, messages);
    const replyAnnouncement = useReplyAnnouncement(sessionKey, messages, activeStreamingMessageId);

    const indexes = useTimelineRowIndexes(rows, allEntries);
    useMessageListHandle(ref, {
        sessionKey,
        listRef,
        rows,
        indexes,
        expandTurnActivity,
    });

    const rowContext = React.useMemo(() => ({
        scrollToBottom: stableScrollToBottom,
        onToggleTurnActivity: toggleTurnActivity,
        shouldAnimateUserMessage,
        onUserAnimationConsumed,
        streamingTailKey: trailingStreamingEntry?.key ?? null,
        liveTail,
        sessionIsWorking,
        activeStreamingMessageId,
        activeStreamingPhase,
        onCommentHold: handleCommentHold,
    }), [
        activeStreamingMessageId,
        activeStreamingPhase,
        handleCommentHold,
        liveTail,
        onUserAnimationConsumed,
        sessionIsWorking,
        shouldAnimateUserMessage,
        stableScrollToBottom,
        toggleTurnActivity,
        trailingStreamingEntry?.key,
    ]);

    return (
        <FadeInDisabledProvider disabled>
            <div aria-live="polite" aria-atomic="true" className="sr-only">{replyAnnouncement}</div>
            <LiveTailSource
                entry={trailingStreamingEntry}
                directory={directory}
                store={liveTail}
                showReasoningTraces={showReasoningTraces}
                onStructureChange={onLiveTailStructureChange}
            />
            <TimelineList
                key={sessionKey}
                rows={rows}
                stickyRowIndices={stickyRowIndices}
                registerList={handleRegisterList}
                composerOverlayHeight={composerOverlayHeight}
                onIsAtEndChange={stableIsAtEndChange}
                onListMetricsChange={stableListMetricsChange}
                onTimelineDataChange={stableTimelineDataChange}
                listHeader={listHeader}
                listFooter={listFooter}
                scrollContainerProps={scrollContainerProps}
                rowContext={rowContext}
                endPinningReleased={endPinningReleased}
                showReasoningTraces={showReasoningTraces}
                onSelectionHoldChange={handleSelectionHoldChange}
                extraHeldRowKeys={commentHeldKeys}
            />
        </FadeInDisabledProvider>
    );
});

MessageList.displayName = 'MessageList';

export default React.memo(MessageList);
