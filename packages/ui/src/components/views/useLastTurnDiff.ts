import React from 'react';
import { extractTurnDiffSnapshot } from '@/components/chat/lib/turns/turnDiffSnapshot';
import type { ChatMessageEntry } from '@/components/chat/lib/turns/types';
import { useI18n } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
import type { Message } from '@/lib/pi/model';
import { useDirectorySync, useSessionMessageRecords, useSessionMessagesSelector, useSessionStatus } from '@/sync/sync-context';
import type { State } from '@/sync/types';
import type { TurnSnapshotDiff } from './turnSnapshotDiff';

const EMPTY_DIFFS: TurnSnapshotDiff[] = [];
const EMPTY_FILES: string[] = [];

const selectTranscriptKey = (messages: Message[]) => {
    const last = messages[messages.length - 1];
    if (!last) return '';
    const completed = last.role === 'assistant' ? last.time.completed ?? '' : '';
    return `${last.id}:${completed}`;
};

type SelectedTurn = { messages: ChatMessageEntry[]; isLatestTurn: boolean; resolvedTurnId: string | null };

const pickTurnMessages = (
    records: readonly ChatMessageEntry[],
    requestedTurnId: string | null | undefined,
): SelectedTurn => {
    const turns: Array<{ turnId: string; assistantMessages: ChatMessageEntry[] }> = [];
    let current: { turnId: string; assistantMessages: ChatMessageEntry[] } | null = null;
    for (const record of records) {
        if (record.info.role === 'user') {
            current = { turnId: record.info.id, assistantMessages: [] };
            turns.push(current);
            continue;
        }
        if (record.info.role === 'assistant') {
            if (!current) {
                current = { turnId: record.info.id, assistantMessages: [] };
                turns.push(current);
            }
            current.assistantMessages.push(record);
        }
    }
    if (turns.length === 0) return { messages: [], isLatestTurn: !requestedTurnId, resolvedTurnId: requestedTurnId ?? null };
    if (requestedTurnId) {
        const index = turns.findIndex((turn) => (
            turn.turnId === requestedTurnId
            || turn.assistantMessages.some((msg) => msg.info.id === requestedTurnId)
        ));
        if (index !== -1) {
            return {
                messages: turns[index].assistantMessages,
                isLatestTurn: index === turns.length - 1,
                resolvedTurnId: turns[index].turnId,
            };
        }
        return { messages: [], isLatestTurn: false, resolvedTurnId: requestedTurnId };
    }
    const latest = turns[turns.length - 1];
    return { messages: latest.assistantMessages, isLatestTurn: true, resolvedTurnId: latest.turnId };
};

type LastTurnDiff = {
    diffs: TurnSnapshotDiff[];
    unverifiedFiles: string[];
    count: number | null;
    loaded: boolean;
    settled: boolean;
    error: string | null;
    retry: () => void;
};

export function useLastTurnDiff(
    sessionId: string | null,
    directory: string | undefined,
    { enabled, live, turnId = null }: { enabled: boolean; live: boolean; turnId?: string | null },
): LastTurnDiff {
    const { t } = useI18n();
    const messagesLoaded = useDirectorySync(
        React.useCallback((state: State) => Boolean(sessionId && sessionId in state.message), [sessionId]),
        directory,
    );
    const transcriptKey = useSessionMessagesSelector(enabled ? sessionId ?? '' : '', directory, selectTranscriptKey);
    const records = useSessionMessageRecords(enabled ? sessionId ?? '' : '', directory, { enabled: Boolean(enabled && sessionId) });
    const statusType = useSessionStatus(enabled ? sessionId ?? '' : '', directory)?.type;
    const running = statusType !== undefined && statusType !== 'idle';

    const selectedTurn = React.useMemo(
        // SAFETY: useSessionMessageRecords yields message entries structurally compatible with ChatMessageEntry.
        () => pickTurnMessages(records as readonly ChatMessageEntry[], turnId),
        [records, turnId],
    );
    const fallbackExtraction = React.useMemo(
        () => (directory ? extractTurnDiffSnapshot(selectedTurn.messages, directory, selectedTurn.resolvedTurnId) : { diffs: EMPTY_DIFFS, unverifiedFiles: EMPTY_FILES, turnId: selectedTurn.resolvedTurnId }),
        [directory, selectedTurn.messages, selectedTurn.resolvedTurnId],
    );

    const waitingForMessages = Boolean(enabled && sessionId && !messagesLoaded && turnId);
    const shouldQueryHostLatest = Boolean(enabled && sessionId && !waitingForMessages && selectedTurn.isLatestTurn && (!running || live));
    const [result, setResult] = React.useState<{ sessionId: string; directory: string | undefined; readKey: string; diffs: TurnSnapshotDiff[] } | null>(null);
    const [failure, setFailure] = React.useState<{ sessionId: string; message: string } | null>(null);
    const [attempt, nextAttempt] = React.useReducer((value: number) => value + 1, 0);
    const retry = React.useCallback(() => {
        setFailure(null);
        nextAttempt();
    }, []);
    const waiting = running && !live;
    const readKey = JSON.stringify([attempt, running, transcriptKey]);

    React.useEffect(() => {
        if (!shouldQueryHostLatest || !sessionId) return;
        let cancelled = false;
        void piClient.getSessionTurnDiff(sessionId, { directory })
            .then((files) => {
                if (cancelled) return;
                setResult({
                    sessionId,
                    directory,
                    readKey,
                    diffs: files.map((entry) => ({
                        file: entry.file,
                        patch: entry.patch,
                        status: entry.status,
                        additions: entry.additions,
                        deletions: entry.deletions,
                    })),
                });
                setFailure(null);
            })
            .catch((error) => {
                if (cancelled) return;
                console.warn('[last-turn-diff] turn diff unavailable:', error instanceof Error ? error.message : error);
                setFailure({ sessionId, message: error instanceof Error && error.message ? error.message : t('diffView.state.failedToLoadDiff') });
            });
        return () => {
            cancelled = true;
        };
    }, [directory, readKey, sessionId, shouldQueryHostLatest, t]);

    if (waitingForMessages) {
        return {
            diffs: EMPTY_DIFFS,
            unverifiedFiles: EMPTY_FILES,
            count: null,
            loaded: false,
            settled: false,
            error: null,
            retry,
        };
    }

    if (!selectedTurn.isLatestTurn) {
        return {
            diffs: fallbackExtraction.diffs,
            unverifiedFiles: fallbackExtraction.unverifiedFiles,
            count: fallbackExtraction.diffs.length,
            loaded: true,
            settled: true,
            error: null,
            retry,
        };
    }

    const own = result && result.sessionId === sessionId && result.directory === directory ? result : null;
    const ownFailure = failure && failure.sessionId === sessionId ? failure.message : null;
    const hostSettledEmpty = own !== null && own.diffs.length === 0;
    const hostFailed = own === null && ownFailure !== null;
    const useFallback = (hostSettledEmpty || (hostFailed && fallbackExtraction.diffs.length > 0))
        && (fallbackExtraction.diffs.length > 0 || fallbackExtraction.unverifiedFiles.length > 0);
    const diffs = useFallback ? fallbackExtraction.diffs : (own?.diffs ?? EMPTY_DIFFS);
    const unverifiedFiles = useFallback ? fallbackExtraction.unverifiedFiles : EMPTY_FILES;
    const error = hostFailed && fallbackExtraction.diffs.length === 0 ? ownFailure : null;
    return {
        diffs,
        unverifiedFiles,
        count: (own && !waiting) || useFallback ? diffs.length : null,
        loaded: own !== null || useFallback || hostFailed,
        settled: (own !== null && own.readKey === readKey) || useFallback || hostFailed,
        error,
        retry,
    };
}
