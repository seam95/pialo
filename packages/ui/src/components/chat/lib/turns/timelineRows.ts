import { getLastConversationRecord } from '@/lib/pi/model';
import { isStoppedAssistantMessage } from '@/lib/messages/assistantError';
import { isHiddenUserMessage } from '../../message/hiddenUserMessage';
import { filterVisibleParts, isEmptyTextPart } from '../../message/partUtils';
import type { ActivityRenderMode } from '@/stores/useUIStore';
import { answerChunkCuts } from './answerChunks';
import {
    hasReplyOnlyContent,
    hasReplyOnlyToolRow,
    isReplyOnlyVisiblePart,
    isReplyOnlyVisibleToolPart,
} from './replyOnlyParts';
import { foldedDividerKey, getFoldedReplyGroups, type FoldedActivityGroup } from './foldedReplyDividers';
import { getLiveFinalMessage, hasFoldableTurnContent, isInterruptedTurnOutcome } from './liveActivity';
import type { TimelineEntry } from './timelineEntries';
import type { ChatMessageEntry, TurnChangedFile } from './types';

type TurnEntry = Extract<TimelineEntry, { kind: 'turn' }>;
type UngroupedEntry = Extract<TimelineEntry, { kind: 'ungrouped' }>;

export type TextCut = { partId: string; offset: number };

export type MessageSlice = {
    from?: TextCut;
    to?: TextCut;
    index: number;
    count: number;
};

export type TimelineRow =
    | { kind: 'ungrouped'; key: string; entry: UngroupedEntry }
    | ({ kind: 'turn-head'; key: string } & TurnRowFields)
    | ({ kind: 'turn-fold'; key: string; settled: boolean } & TurnRowFields)
    | ({ kind: 'turn-activity-group'; key: string; group: FoldedActivityGroup; runningDetail?: boolean } & TurnRowFields)
    | ({
        kind: 'turn-live-activity';
        key: string;
        position: 'leading' | 'trailing';
        anchorKey: string;
        group: FoldedActivityGroup;
    } & TurnRowFields)
    | ({ kind: 'turn-changed-files'; key: string; files: TurnChangedFile[] } & TurnRowFields)
    | ({
        kind: 'turn-message';
        key: string;
        messageId: string;
        slice: MessageSlice | null;
        final: boolean;
        replyOnly: boolean;
        turnCollapsed: boolean;
        foldedDividers: ReadonlyMap<string, FoldedActivityGroup> | null;
    } & TurnRowFields);

type TurnRowFields = {
    entry: TurnEntry;
    underFold: boolean;
    finalMessageId: string | undefined;
    gapBelow: boolean;
    activityExpanded: boolean;
};

export type TimelineRowsOptions = {
    activityRenderMode: ActivityRenderMode;
    runningTurnId?: string | null;
    finishedTurnId?: string | null;
    expandedTurns: ReadonlyMap<string, boolean>;
    showReasoningTraces: boolean;
};

const isMessageCompleted = (message: ChatMessageEntry): boolean => (
    message.info.role === 'assistant' && (message.info.time.completed ?? 0) > 0
);

const PARTS_PER_ROW = 24;

const messageCuts = (
    message: ChatMessageEntry,
    showReasoningTraces: boolean,
    replyOnly = false,
    turnCollapsed = false,
): TextCut[] => {
    const completed = isMessageCompleted(message);
    const parts = filterVisibleParts(message.parts, { includeReasoning: showReasoningTraces })
        .filter((part) => !isEmptyTextPart(part));
    const cuts: TextCut[] = [];
    let partsInRow = 0;
    for (let index = 0; index < parts.length; index += 1) {
        const part = parts[index];
        if (replyOnly && !isReplyOnlyVisiblePart(part, turnCollapsed)) continue;
        if (partsInRow === PARTS_PER_ROW) {
            cuts.push({ partId: part.id, offset: 0 });
            partsInRow = 0;
        }
        partsInRow += 1;
        if (!completed || part.type !== 'text' || part.time?.end === undefined) continue;
        const textCuts = answerChunkCuts(part.text);
        for (const offset of textCuts) cuts.push({ partId: part.id, offset });
        if (textCuts.length > 0) partsInRow = 1;
    }
    return cuts;
};

const sliceKey = (cut: TextCut) => `${cut.partId}:${cut.offset}`;

const messageHasError = (message: ChatMessageEntry): boolean => (
    message.info.role === 'assistant' && message.info.error !== undefined
);

const isVisibleErrorMessage = (message: ChatMessageEntry): boolean => (
    messageHasError(message) && !isStoppedAssistantMessage(message.info)
);

const hasTrailingReplyContent = (message: ChatMessageEntry): boolean => {
    if (message.info.role !== 'assistant' || message.info.finish === 'tool-calls') return false;
    let hasReply = false;
    for (const part of message.parts) {
        if (part.type === 'text' && !isEmptyTextPart(part)) {
            hasReply = true;
        } else if (part.type === 'file') {
            hasReply = true;
        } else if (part.type === 'tool' && !isReplyOnlyVisibleToolPart(part)) {
            hasReply = false;
        }
    }
    return hasReply;
};

const turnRows = (entry: TurnEntry, options: TimelineRowsOptions): TimelineRow[] => {
    const { turn } = entry;
    const { activityRenderMode } = options;
    const finalMessage = getLiveFinalMessage(turn.assistantMessages);
    const lastMessage = finalMessage ? undefined : getLastConversationRecord(turn.assistantMessages);
    const lastAssistant = lastMessage?.info.role === 'assistant' ? lastMessage.info : undefined;
    const terminal = turn.outcome;
    const interrupted = isInterruptedTurnOutcome(terminal, lastAssistant);
    const settled = options.runningTurnId !== turn.turnId
        && (terminal === 'succeeded'
            || interrupted
            || (!terminal && (finalMessage !== undefined || lastAssistant?.finish === 'stop'
                || options.finishedTurnId === turn.turnId || entry.hasLaterAssistant === true)));
    const canFold = hasFoldableTurnContent(turn, options.showReasoningTraces, finalMessage);
    const underFold = canFold;
    const interruptedReply = interrupted && !finalMessage && lastMessage && hasTrailingReplyContent(lastMessage)
        ? lastMessage
        : undefined;
    const preservedReply = finalMessage ?? interruptedReply;
    const defaultExpanded = interrupted && entry.isLastTurn && !preservedReply;
    const manualExpansion = options.expandedTurns.get(turn.turnId);
    const activityExpanded = underFold && settled && (manualExpansion ?? defaultExpanded);
    const fields: TurnRowFields = {
        entry,
        underFold,
        finalMessageId: underFold ? finalMessage?.info.id : undefined,
        gapBelow: false,
        activityExpanded,
    };
    const rows: TimelineRow[] = [{ kind: 'turn-head', key: entry.key, ...fields }];
    const needsGroups = underFold && (!settled || activityRenderMode !== 'detailed');
    const groups = needsGroups ? getFoldedReplyGroups(turn, options.showReasoningTraces) : null;
    const foldedDividers = groups?.beforeReplies.size ? groups.beforeReplies : null;

    const addActivityGroup = (position: 'leading' | 'trailing', runningDetail = false) => {
        const group = groups?.[position];
        if (!group) return;
        const row: Extract<TimelineRow, { kind: 'turn-activity-group' }> = {
            kind: 'turn-activity-group',
            key: `group:${turn.turnId}:${position}`,
            ...fields,
            group,
        };
        if (runningDetail) row.runningDetail = true;
        rows.push(row);
    };
    const addLiveActivity = (position: 'leading' | 'trailing', anchorKey: string) => {
        const group = groups?.[position];
        if (!group) return;
        rows.push({
            kind: 'turn-live-activity',
            key: `live-activity:${turn.turnId}:${anchorKey}`,
            ...fields,
            position,
            anchorKey,
            group,
        });
    };
    const addMessage = (
        message: ChatMessageEntry,
        final = false,
        replyOnly = false,
        dividers: ReadonlyMap<string, FoldedActivityGroup> | null = foldedDividers,
        turnCollapsed = false,
    ) => {
        const messageId = message.info.id;
        const cuts = messageCuts(message, options.showReasoningTraces, replyOnly, turnCollapsed);
        if (cuts.length === 0) {
            rows.push({
                kind: 'turn-message', key: `step:${messageId}`, ...fields,
                messageId, slice: null, final, replyOnly, turnCollapsed, foldedDividers: dividers,
            });
            return;
        }
        cuts.forEach((cut, index) => {
            const from = index === 0 ? undefined : cuts[index - 1];
            rows.push({
                kind: 'turn-message',
                key: from ? `step:${messageId}:${sliceKey(from)}` : `step:${messageId}`,
                ...fields,
                messageId,
                slice: from ? { from, to: cut, index, count: cuts.length + 1 } : { to: cut, index, count: cuts.length + 1 },
                final,
                replyOnly,
                turnCollapsed,
                foldedDividers: dividers,
            });
        });
        const last = cuts[cuts.length - 1];
        rows.push({
            kind: 'turn-message', key: `step:${messageId}:${sliceKey(last)}`, ...fields,
            messageId, slice: { from: last, index: cuts.length, count: cuts.length + 1 },
            final, replyOnly, turnCollapsed, foldedDividers: dividers,
        });
    };
    const addAllMessages = () => turn.assistantMessages.forEach((message) => addMessage(message, message === finalMessage, false, null));

    if (!underFold) {
        addAllMessages();
    } else if (!settled) {
        if (activityRenderMode === 'detailed' || !groups) {
            addAllMessages();
        } else if (activityRenderMode === 'standard') {
            const anchor = groups.lastVisibleContent;
            if (!anchor) {
                if (groups.leading) {
                    addLiveActivity('leading', 'leading');
                    for (const message of turn.assistantMessages) {
                        if (isVisibleErrorMessage(message)) addMessage(message, false, true, null);
                    }
                } else {
                    addAllMessages();
                }
            } else {
                addActivityGroup('leading');
                let lastVisibleIndex = -1;
                for (let index = turn.assistantMessages.length - 1; index >= 0; index -= 1) {
                    if (hasReplyOnlyContent(turn.assistantMessages[index])) {
                        lastVisibleIndex = index;
                        break;
                    }
                }
                const trailingErrors: ChatMessageEntry[] = [];
                turn.assistantMessages.forEach((message, index) => {
                    if (hasReplyOnlyContent(message)) {
                        addMessage(message, false, true, foldedDividers);
                    } else if (isVisibleErrorMessage(message)) {
                        if (index > lastVisibleIndex) trailingErrors.push(message);
                        else addMessage(message, false, true, null);
                    }
                });
                addLiveActivity('trailing', foldedDividerKey(anchor.messageId, anchor.partId));
                for (const message of trailingErrors) {
                    addMessage(message, false, true, null);
                }
            }
        } else {
            addActivityGroup('leading', groups.lastVisibleContent === null);
            for (const message of turn.assistantMessages) {
                if (hasReplyOnlyContent(message)) addMessage(message, false, true, foldedDividers);
            }
            addActivityGroup('trailing', true);
        }
    } else if (!activityExpanded) {
        rows.push({ kind: 'turn-fold', key: `fold:${turn.turnId}`, ...fields, settled });
        for (const message of turn.assistantMessages) {
            if (message === preservedReply || hasReplyOnlyToolRow(message) || isVisibleErrorMessage(message)) {
                addMessage(message, message === finalMessage, true, null, true);
            }
        }
    } else {
        rows.push({ kind: 'turn-fold', key: `fold:${turn.turnId}`, ...fields, settled });
        if (activityRenderMode === 'detailed') {
            addAllMessages();
        } else {
            addActivityGroup('leading');
            let lastVisibleIndex = -1;
            for (let index = turn.assistantMessages.length - 1; index >= 0; index -= 1) {
                if (hasReplyOnlyContent(turn.assistantMessages[index])) {
                    lastVisibleIndex = index;
                    break;
                }
            }
            const trailingErrors: ChatMessageEntry[] = [];
            turn.assistantMessages.forEach((message, index) => {
                if (hasReplyOnlyContent(message)) {
                    addMessage(message, message === finalMessage, true, foldedDividers);
                } else if (isVisibleErrorMessage(message)) {
                    if (index > lastVisibleIndex) trailingErrors.push(message);
                    else addMessage(message, false, true, null);
                }
            });
            addActivityGroup('trailing');
            for (const message of trailingErrors) {
                addMessage(message, false, true, null);
            }
        }
    }

    const changedFiles = settled && interrupted && !finalMessage ? turn.changedFiles : undefined;
    if (changedFiles && changedFiles.length > 0) {
        rows.push({
            kind: 'turn-changed-files',
            key: `changed-files:${turn.turnId}`,
            ...fields,
            files: changedFiles,
        });
    }

    const last = rows[rows.length - 1];
    if (last.kind !== 'ungrouped' && !isHiddenUserMessage(entry.nextEntryFirstMessage)) rows[rows.length - 1] = { ...last, gapBelow: true };
    return rows;
};

const isSameSlice = (previous: MessageSlice | null, next: MessageSlice | null): boolean => (
    previous?.from?.partId === next?.from?.partId && previous?.from?.offset === next?.from?.offset
    && previous?.to?.partId === next?.to?.partId && previous?.to?.offset === next?.to?.offset
    && previous?.count === next?.count
);

const isSameRow = (previous: TimelineRow, next: TimelineRow): boolean => {
    if (previous.kind !== next.kind || previous.entry !== next.entry) return false;
    if (previous.kind === 'ungrouped' || next.kind === 'ungrouped') return true;
    if (previous.gapBelow !== next.gapBelow || previous.underFold !== next.underFold || previous.finalMessageId !== next.finalMessageId || previous.activityExpanded !== next.activityExpanded) return false;
    if (previous.kind === 'turn-fold' && next.kind === 'turn-fold') return previous.settled === next.settled;
    if (previous.kind === 'turn-activity-group' && next.kind === 'turn-activity-group') {
        return previous.group === next.group && previous.runningDetail === next.runningDetail;
    }
    if (previous.kind === 'turn-live-activity' && next.kind === 'turn-live-activity') {
        return previous.position === next.position
            && previous.anchorKey === next.anchorKey
            && previous.group === next.group;
    }
    if (previous.kind === 'turn-changed-files' && next.kind === 'turn-changed-files') {
        return previous.files === next.files;
    }
    if (previous.kind === 'turn-message' && next.kind === 'turn-message') {
        return previous.messageId === next.messageId
            && previous.final === next.final
            && previous.replyOnly === next.replyOnly
            && previous.turnCollapsed === next.turnCollapsed
            && previous.foldedDividers === next.foldedDividers
            && isSameSlice(previous.slice, next.slice);
    }
    return true;
};

export const buildTimelineRows = (
    entries: readonly TimelineEntry[],
    options: TimelineRowsOptions,
    previous: TimelineRow[],
): TimelineRow[] => {
    const previousByKey = new Map<string, TimelineRow>();
    for (const row of previous) previousByKey.set(row.key, row);
    const rows: TimelineRow[] = [];
    for (const entry of entries) {
        const built: TimelineRow[] = entry.kind === 'turn' ? turnRows(entry, options) : [{ kind: 'ungrouped', key: entry.key, entry }];
        for (const row of built) {
            const reusable = previousByKey.get(row.key);
            rows.push(reusable && isSameRow(reusable, row) ? reusable : row);
        }
    }
    const unchanged = rows.length === previous.length && rows.every((row, index) => row === previous[index]);
    return unchanged ? previous : rows;
};
