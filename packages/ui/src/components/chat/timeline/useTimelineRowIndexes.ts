import React from 'react';

import type { RenderEntry, RenderRow } from './types';

export type HiddenTarget = {
    turnId: string;
    messageId: string;
    groupKey?: string;
    showAllSteps?: boolean;
    slice?: string;
};

export const useTimelineRowIndexes = (rows: RenderRow[], allEntries: RenderEntry[]) => {
    return React.useMemo(() => {
        const messageIndexes = new Map<string, number>();
        const turnIndexes = new Map<string, number>();
        const rowIndexes = new Map<string, number>();
        const collapsible = new Map<string, string>();
        const hiddenTargetByMessageId = new Map<string, HiddenTarget>();
        const hiddenTargetBySliceKey = new Map<string, HiddenTarget>();
        const all = new Map<string, string>();
        const foldIndexes = new Map<string, number>();
        const renderedMessageIds = new Set<string>();
        const preferredMessageIds = new Set<string>();
        const renderedRowKeys = new Set<string>();

        rows.forEach((row, index) => {
            rowIndexes.set(row.key, index);
            renderedRowKeys.add(row.key);
            if (row.kind === 'ungrouped') {
                messageIndexes.set(row.entry.message.info.id, index);
                return;
            }
            const { turnId } = row.entry.turn;
            if (row.kind === 'turn-head') {
                turnIndexes.set(turnId, index);
                messageIndexes.set(row.entry.turn.userMessage.info.id, index);
            } else if (row.kind === 'turn-fold') {
                foldIndexes.set(turnId, index);
            } else if (row.kind === 'turn-message') {
                if (!row.groupKey) {
                    const isFirstProse = !row.standardStep && row.replyOnly && !preferredMessageIds.has(row.messageId);
                    const shouldClaim = !renderedMessageIds.has(row.messageId)
                        || (isFirstProse && !preferredMessageIds.has(row.messageId))
                        || (!row.slice?.from && !preferredMessageIds.has(row.messageId));
                    if (shouldClaim) {
                        messageIndexes.set(row.messageId, index);
                    }
                    if (isFirstProse) preferredMessageIds.add(row.messageId);
                    renderedMessageIds.add(row.messageId);
                } else if (!messageIndexes.has(row.messageId)) {
                    messageIndexes.set(row.messageId, index);
                    renderedMessageIds.add(row.messageId);
                }
            }
        });

        rows.forEach((row, index) => {
            if (row.kind !== 'turn-group') return;
            const { turnId } = row.entry.turn;
            for (const member of row.members) {
                const { messageId, part } = member;
                const slice = `${part.id}:0`;
                const stepKey = `step:${messageId}:${slice}`;
                if (!messageIndexes.has(messageId)) messageIndexes.set(messageId, index);
                if (!renderedRowKeys.has(stepKey)) {
                    const target: HiddenTarget = {
                        turnId,
                        messageId,
                        groupKey: row.groupKey,
                        showAllSteps: row.view === 'preview',
                        slice,
                    };
                    hiddenTargetBySliceKey.set(stepKey, target);
                    if (!renderedMessageIds.has(messageId)) {
                        collapsible.set(messageId, turnId);
                        if (!hiddenTargetByMessageId.has(messageId)) {
                            hiddenTargetByMessageId.set(messageId, {
                                turnId,
                                messageId,
                                groupKey: row.groupKey,
                                showAllSteps: row.view === 'preview',
                            });
                        }
                    }
                }
            }
        });

        for (const entry of allEntries) {
            if (entry.kind !== 'turn') continue;
            const { turnId, assistantMessages } = entry.turn;
            const fallback = foldIndexes.get(turnId) ?? turnIndexes.get(turnId);
            assistantMessages.forEach((message) => {
                const messageId = message.info.id;
                if (!messageIndexes.has(messageId) && fallback !== undefined) messageIndexes.set(messageId, fallback);
                all.set(messageId, turnId);
                if (!renderedMessageIds.has(messageId) && foldIndexes.has(turnId)) {
                    collapsible.set(messageId, turnId);
                    if (!hiddenTargetByMessageId.has(messageId)) {
                        hiddenTargetByMessageId.set(messageId, { turnId, messageId });
                    }
                }
            });
        }

        return {
            messageIndexMap: messageIndexes,
            turnIndexMap: turnIndexes,
            rowIndexByKey: rowIndexes,
            collapsibleTurnByMessageId: collapsible,
            hiddenTargetByMessageId,
            hiddenTargetBySliceKey,
            turnByAssistantMessageId: all,
        };
    }, [allEntries, rows]);
};
