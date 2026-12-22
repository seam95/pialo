import React from 'react';

import { useSessionPartsForMessages } from '@/sync/sync-context';
import { buildLiveStreamingEntry, liveTailStructureKey } from '../lib/turns/streamingTailEntry';
import { EMPTY_ROW_MESSAGE_IDS } from './emptyCollections';
import type { RenderEntry } from './types';
import type { LiveTailStore } from './liveTailStore';

export const LiveTailSource: React.FC<{
    entry: RenderEntry | undefined;
    directory?: string;
    store: LiveTailStore;
    showReasoningTraces?: boolean;
    onStructureChange?: (baseEntry: RenderEntry, liveEntry: RenderEntry | null) => void;
}> = ({ entry, directory, store, showReasoningTraces = false, onStructureChange }) => {
    const tailMessageIds = React.useMemo(() => {
        if (!entry) return EMPTY_ROW_MESSAGE_IDS;
        if (entry.kind === 'turn') return entry.turn.assistantMessageIds;
        return [entry.message.info.id];
    }, [entry]);
    const livePartsByMessageId = useSessionPartsForMessages(tailMessageIds, directory);
    const liveEntry = React.useMemo(() => (entry ? buildLiveStreamingEntry(entry, {
        livePartsByMessageId,
        mergeHiddenUserTurns: true,
    }) : null), [entry, livePartsByMessageId]);
    const baseStructureKey = React.useMemo(
        () => liveTailStructureKey(entry, showReasoningTraces),
        [entry, showReasoningTraces],
    );
    const liveStructureKey = React.useMemo(
        () => liveTailStructureKey(liveEntry, showReasoningTraces),
        [liveEntry, showReasoningTraces],
    );
    const lastNotifiedRef = React.useRef<{ entryKey: string | null; key: string | null }>({
        entryKey: null,
        key: null,
    });
    store.set(liveEntry);
    React.useLayoutEffect(() => {
        store.notify();
        if (!onStructureChange) return;
        if (!entry) {
            lastNotifiedRef.current = { entryKey: null, key: null };
            return;
        }
        const ahead = liveEntry !== null && liveStructureKey !== baseStructureKey;
        const nextKey = ahead ? liveStructureKey : null;
        if (lastNotifiedRef.current.entryKey === entry.key && lastNotifiedRef.current.key === nextKey) return;
        lastNotifiedRef.current = { entryKey: entry.key, key: nextKey };
        onStructureChange(entry, ahead ? liveEntry : null);
    }, [baseStructureKey, entry, liveEntry, liveStructureKey, onStructureChange, store]);
    return null;
};
