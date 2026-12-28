import { getLastConversationRecord, type Message, type Part } from '@/lib/pi/model';
import { isBackgroundCommandNoticePart } from '@/lib/chat/session-notices';
import { isStoppedAssistantMessage } from '@/lib/messages/assistantError';
import { isQuestionTool, normalizeToolName } from '@/lib/pi/tools';
import { isHiddenUserMessage } from '../../message/hiddenUserMessage';
import { filterVisibleParts, isEmptyTextPart } from '../../message/partUtils';
import type { ActivityRenderMode } from '@/stores/useUIStore';
import {
    groupMembersToMessages,
    segmentActivity,
    type ActivityMember,
    type ActivityPhase,
    type ActivitySegment,
} from './activityGroups';
import { answerChunkCuts } from './answerChunks';
import {
    hasReplyOnlyContent,
    hasReplyOnlyToolRow,
    isReplyOnlyVisiblePart,
    isReplyOnlyVisibleToolPart,
} from './replyOnlyParts';
import { getFoldedReplyGroups, type FoldedActivityGroup } from './foldedReplyDividers';
import { getLiveFinalMessage, hasFoldableTurnContent, isInterruptedTurnOutcome } from './liveActivity';
import type { TimelineEntry } from './timelineEntries';
import type { ChatMessageEntry, TurnChangedFile } from './types';

type TurnEntry = Extract<TimelineEntry, { kind: 'turn' }>;
type UngroupedEntry = Extract<TimelineEntry, { kind: 'ungrouped' }>;

export const STANDARD_VISIBLE_ITEMS = 6;
export const LIVE_GROUP_PREVIEW_STEPS = 7;
export const EMPTY_MESSAGE_END_PART_ID = '__end__';

export const turnDeepExpansionKey = (turnId: string): string => `turn-deep:${turnId}`;
export const groupExpansionKey = (turnId: string, groupKey: string): string => `group:${turnId}:${groupKey}`;
export const groupPreviewAllKey = (turnId: string, groupKey: string): string => `group-all:${turnId}:${groupKey}`;

export type ActivityGroupView = 'closed' | 'preview' | 'all';
export type TurnActivityState = 'preview' | 'all' | 'collapsed';

export type TextCut = { partId: string; offset: number };

export type MessageSlice = {
    from?: TextCut;
    to?: TextCut;
    endsMessage?: boolean;
    index: number;
    count: number;
};

export type TimelineRow =
    | { kind: 'ungrouped'; key: string; entry: UngroupedEntry }
    | ({ kind: 'turn-head'; key: string } & TurnRowFields)
    | ({
        kind: 'turn-fold';
        key: string;
        settled: boolean;
        hiddenItems?: number;
        activityState?: TurnActivityState;
    } & TurnRowFields)
    | ({ kind: 'turn-activity-group'; key: string; group: FoldedActivityGroup; runningDetail?: boolean } & TurnRowFields)
    | ({
        kind: 'turn-group';
        key: string;
        groupKey: string;
        phase: ActivityPhase;
        members: ActivityMember[];
        groupMessages: ChatMessageEntry[];
        view: ActivityGroupView;
        earlierSteps: number;
        stepCount: number;
        isLiveGroup: boolean;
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
        groupKey?: string;
        standardStep?: boolean;
        lastInGroup?: boolean;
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
    protectedRowKeys?: ReadonlySet<string>;
};

const parseProtectedRowKeys = (protectedRowKeys: ReadonlySet<string> | undefined): {
    keys: Set<string>;
    messageIds: Set<string>;
    partKeys: Set<string>;
} | null => {
    if (!protectedRowKeys || protectedRowKeys.size === 0) return null;
    const keys = new Set<string>();
    const messageIds = new Set<string>();
    const partKeys = new Set<string>();
    for (const key of protectedRowKeys) {
        if (key.startsWith('std-group:')) {
            const rest = key.slice('std-group:'.length);
            const sep = rest.indexOf(':');
            if (sep >= 0) keys.add(rest.slice(sep + 1));
            continue;
        }
        if (!key.startsWith('step:')) continue;
        const rest = key.slice('step:'.length);
        const firstSep = rest.indexOf(':');
        if (firstSep < 0) {
            messageIds.add(rest);
            continue;
        }
        const messageId = rest.slice(0, firstSep);
        const tail = rest.slice(firstSep + 1);
        const offsetSep = tail.lastIndexOf(':');
        const partId = offsetSep >= 0 ? tail.slice(0, offsetSep) : tail;
        if (partId) {
            partKeys.add(`${messageId}:${partId}`);
            keys.add(`${messageId}:${partId}`);
        } else {
            messageIds.add(messageId);
        }
    }
    return keys.size > 0 || messageIds.size > 0 || partKeys.size > 0
        ? { keys, messageIds, partKeys }
        : null;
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
    let prevBackgroundNotice = false;
    for (let index = 0; index < parts.length; index += 1) {
        const part = parts[index];
        if (replyOnly && !isReplyOnlyVisiblePart(part, turnCollapsed)) continue;
        const isBackgroundNotice = isBackgroundCommandNoticePart(part);
        if (partsInRow >= PARTS_PER_ROW && !(isBackgroundNotice && prevBackgroundNotice)) {
            cuts.push({ partId: part.id, offset: 0 });
            partsInRow = 0;
        }
        partsInRow += 1;
        prevBackgroundNotice = isBackgroundNotice;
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

const isMemberRunning = (member: ActivityMember): boolean => {
    const { part } = member;
    if (part.type === 'tool') {
        return part.state.status === 'pending' || part.state.status === 'running';
    }
    return part.type === 'reasoning' && part.time?.end === undefined;
};

const isPendingQuestionPart = (part: Part): boolean => {
    if (part.type !== 'tool') return false;
    const name = normalizeToolName(part.tool);
    return (isQuestionTool(name) || name === 'ask_user_question')
        && (part.state.status === 'pending' || part.state.status === 'running');
};

type StandardItem =
    | { kind: 'group'; segment: ActivitySegment; isMustShow: false; isLiveGroup: boolean }
    | {
        kind: 'standalone';
        messageId: string;
        parts: Part[];
        isTool: boolean;
        isMustShow: boolean;
        isTextRun: boolean;
        isBackgroundCommandNoticeRun: boolean;
    };

const buildStandardTurnRows = (
    entry: TurnEntry,
    options: TimelineRowsOptions,
    params: {
        settled: boolean;
        interrupted: boolean;
        finalMessage: ChatMessageEntry | undefined;
        preservedReply: ChatMessageEntry | undefined;
        defaultExpanded: boolean;
        canFold: boolean;
    },
): TimelineRow[] => {
    const { turn } = entry;
    const { settled, finalMessage, preservedReply, defaultExpanded, canFold } = params;
    const messageInfoById = new Map<string, Message>();
    const messageById = new Map<string, ChatMessageEntry>();
    const visiblePartsByMessageId = new Map<string, Part[]>();
    const partIndexByMessageId = new Map<string, Map<string, number>>();
    const lastTextPartIdByMessageId = new Map<string, string>();
    const lastMessage = turn.assistantMessages[turn.assistantMessages.length - 1];

    for (const message of turn.assistantMessages) {
        const id = message.info.id;
        messageInfoById.set(id, message.info);
        messageById.set(id, message);
        const visible = filterVisibleParts(message.parts, { includeReasoning: options.showReasoningTraces })
            .filter((part) => !isEmptyTextPart(part));
        visiblePartsByMessageId.set(id, visible);
        const indexMap = new Map<string, number>();
        visible.forEach((part, index) => {
            indexMap.set(part.id, index);
            if (part.type === 'text') lastTextPartIdByMessageId.set(id, part.id);
        });
        partIndexByMessageId.set(id, indexMap);
    }

    const protectedInfo = parseProtectedRowKeys(options.protectedRowKeys);
    const segments = segmentActivity(
        turn.assistantMessages,
        options.showReasoningTraces,
        !settled,
        protectedInfo?.keys,
        protectedInfo?.messageIds,
    );
    const items: StandardItem[] = [];
    for (let index = 0; index < segments.length; index += 1) {
        const segment = segments[index];
        if (segment.phase !== null) {
            const isLast = index === segments.length - 1;
            const isLiveGroup = !settled && (isLast || segment.members.some(isMemberRunning));
            items.push({ kind: 'group', segment, isMustShow: false, isLiveGroup });
            continue;
        }
        const member = segment.members[0];
        if (!member) continue;
        const { messageId, part } = member;
        const isTextOrFile = part.type === 'text' || part.type === 'file';
        const isBackgroundNotice = part.type === 'tool' && isBackgroundCommandNoticePart(part);
        const prev = items[items.length - 1];
        if (isTextOrFile && prev?.kind === 'standalone' && prev.isTextRun && prev.messageId === messageId) {
            prev.parts.push(part);
            continue;
        }
        if (isBackgroundNotice && prev?.kind === 'standalone' && prev.isBackgroundCommandNoticeRun && prev.messageId === messageId) {
            prev.parts.push(part);
            continue;
        }
        items.push({
            kind: 'standalone',
            messageId,
            parts: [part],
            isTool: part.type === 'tool',
            isMustShow: false,
            isTextRun: isTextOrFile,
            isBackgroundCommandNoticeRun: isBackgroundNotice,
        });
    }

    const lastNonMustGroupOrToolIndexByMsg = new Map<string, number>();
    items.forEach((item, index) => {
        if (item.kind === 'group') {
            for (const member of item.segment.members) {
                lastNonMustGroupOrToolIndexByMsg.set(member.messageId, index);
            }
        } else if (item.isTool) {
            lastNonMustGroupOrToolIndexByMsg.set(item.messageId, index);
        }
    });

    const visibleErrorMessageIds = new Set<string>();
    for (const message of turn.assistantMessages) {
        if (isVisibleErrorMessage(message)) visibleErrorMessageIds.add(message.info.id);
    }

    for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        if (item.kind !== 'standalone') continue;
        const message = messageById.get(item.messageId);
        if (!message) continue;
        if (item.isTool) {
            const toolPart = item.parts[0];
            item.isMustShow = toolPart !== undefined && (
                isReplyOnlyVisibleToolPart(toolPart, true) || isPendingQuestionPart(toolPart)
            );
            continue;
        }
        const isPreserved = message === preservedReply;
        const hasReplyRow = hasReplyOnlyToolRow(message);
        const lastToolIndex = lastNonMustGroupOrToolIndexByMsg.get(item.messageId) ?? -1;
        const isLastTextInPreserved = isPreserved && (
            item.parts.some((part) => part.type === 'file')
            || item.parts.some((part) => part.id === lastTextPartIdByMessageId.get(item.messageId))
            || index > lastToolIndex
        );
        const isUnfinalizedLiveProse = !settled
            && message === lastMessage
            && message.info.role === 'assistant'
            && message.info.finish !== 'tool-calls'
            && index === items.length - 1;
        item.isMustShow = isLastTextInPreserved || hasReplyRow || isUnfinalizedLiveProse;
    }

    const isItemProtected = (item: StandardItem): boolean => {
        if (!protectedInfo) return false;
        if (item.kind === 'group') {
            if (protectedInfo.keys.has(item.segment.key)) return true;
            return item.segment.members.some((member) => protectedInfo.partKeys.has(`${member.messageId}:${member.part.id}`) || protectedInfo.messageIds.has(member.messageId));
        }
        if (protectedInfo.messageIds.has(item.messageId)) return true;
        return item.parts.some((part) => protectedInfo.partKeys.has(`${item.messageId}:${part.id}`));
    };

    const turnHasProtected = protectedInfo !== null && (
        items.some(isItemProtected)
        || turn.assistantMessages.some((message) => protectedInfo.messageIds.has(message.info.id))
    );

    const foldableIndices: number[] = [];
    items.forEach((item, index) => {
        if (!item.isMustShow) foldableIndices.push(index);
    });
    const foldableCount = foldableIndices.length;
    const showFold = canFold && (foldableCount >= 2 || (defaultExpanded && foldableCount >= 1));
    const manualTurn = options.expandedTurns.get(turn.turnId);
    const deepExpanded = options.expandedTurns.get(turnDeepExpansionKey(turn.turnId)) === true;

    let activityState: TurnActivityState;
    if (!showFold) {
        activityState = 'all';
    } else if (manualTurn === true) {
        activityState = 'all';
    } else if (manualTurn === false) {
        activityState = 'collapsed';
    } else if (!settled) {
        activityState = 'preview';
    } else if (defaultExpanded || turnHasProtected) {
        activityState = 'all';
    } else {
        activityState = 'collapsed';
    }

    const visibleFoldable = new Set<number>();
    let hiddenItems = 0;
    if (activityState === 'all') {
        foldableIndices.forEach((index) => visibleFoldable.add(index));
    } else if (activityState === 'preview') {
        const cutoff = Math.max(0, foldableIndices.length - STANDARD_VISIBLE_ITEMS);
        for (let i = 0; i < foldableIndices.length; i += 1) {
            const itemIndex = foldableIndices[i];
            if (i >= cutoff || isItemProtected(items[itemIndex])) {
                visibleFoldable.add(itemIndex);
            } else {
                hiddenItems += 1;
            }
        }
    } else {
        for (const itemIndex of foldableIndices) {
            if (isItemProtected(items[itemIndex])) {
                visibleFoldable.add(itemIndex);
            } else {
                hiddenItems += 1;
            }
        }
    }

    const activityExpanded = showFold
        ? activityState === 'all' || (activityState === 'preview' && hiddenItems === 0)
        : false;
    const fields: TurnRowFields = {
        entry,
        underFold: canFold,
        finalMessageId: canFold ? finalMessage?.info.id : undefined,
        gapBelow: false,
        activityExpanded,
    };

    const rows: TimelineRow[] = [{ kind: 'turn-head', key: entry.key, ...fields }];
    if (showFold) {
        rows.push({
            kind: 'turn-fold',
            key: `fold:${turn.turnId}`,
            ...fields,
            settled,
            hiddenItems,
            activityState,
        });
    }

    const messageStandaloneRows = new Map<string, number[]>();
    const messageLastEmittedIndex = new Map<string, number>();

    const recordMessageRow = (messageId: string, rowIndex: number, standalone: boolean) => {
        messageLastEmittedIndex.set(messageId, rowIndex);
        if (!standalone) return;
        let list = messageStandaloneRows.get(messageId);
        if (!list) {
            list = [];
            messageStandaloneRows.set(messageId, list);
        }
        list.push(rowIndex);
    };

    const emitMemberRow = (member: ActivityMember, groupKey: string | undefined) => {
        const { messageId, part } = member;
        const visible = visiblePartsByMessageId.get(messageId) ?? [];
        const indexMap = partIndexByMessageId.get(messageId);
        const partIndex = indexMap?.get(part.id) ?? 0;
        const nextPart = visible[partIndex + 1];
        const wholeMessage = visible.length === 1 && partIndex === 0 && !nextPart && !groupKey;
        const from: TextCut | undefined = wholeMessage ? undefined : { partId: part.id, offset: 0 };
        const to: TextCut | undefined = nextPart ? { partId: nextPart.id, offset: 0 } : undefined;
        const slice: MessageSlice | null = wholeMessage
            ? null
            : { from, to, endsMessage: false, index: partIndex, count: Math.max(1, visible.length) };
        const key = wholeMessage ? `step:${messageId}` : `step:${messageId}:${part.id}:0`;
        const row: Extract<TimelineRow, { kind: 'turn-message' }> = {
            kind: 'turn-message',
            key,
            ...fields,
            messageId,
            slice,
            final: false,
            replyOnly: false,
            turnCollapsed: false,
            foldedDividers: null,
            standardStep: true,
        };
        if (groupKey) row.groupKey = groupKey;
        const rowIndex = rows.push(row) - 1;
        recordMessageRow(messageId, rowIndex, !groupKey);
    };

    const emitStandaloneItem = (item: Extract<StandardItem, { kind: 'standalone' }>) => {
        const { messageId, parts } = item;
        const message = messageById.get(messageId);
        if (!message || parts.length === 0) return;
        const visible = visiblePartsByMessageId.get(messageId) ?? [];
        const indexMap = partIndexByMessageId.get(messageId);
        const completed = isMessageCompleted(message);
        const firstPart = parts[0];
        const lastPart = parts[parts.length - 1];
        const firstVisibleIndex = indexMap?.get(firstPart.id) ?? 0;
        const lastVisibleIndex = indexMap?.get(lastPart.id) ?? firstVisibleIndex;
        const nextAfterItem = visible[lastVisibleIndex + 1];
        const coversWholeStart = firstVisibleIndex === 0;
        const isFinal = message === finalMessage;
        const cuts: TextCut[] = [];
        let partsInRow = 0;

        for (const part of parts) {
            if (!item.isBackgroundCommandNoticeRun && partsInRow === PARTS_PER_ROW) {
                cuts.push({ partId: part.id, offset: 0 });
                partsInRow = 0;
            }
            partsInRow += 1;
            if (!completed || part.type !== 'text' || part.time?.end === undefined) continue;
            const textCuts = answerChunkCuts(part.text);
            for (const offset of textCuts) cuts.push({ partId: part.id, offset });
            if (textCuts.length > 0) partsInRow = 1;
        }

        const itemStart: TextCut | undefined = coversWholeStart ? undefined : { partId: firstPart.id, offset: 0 };
        const itemEnd: TextCut | undefined = nextAfterItem ? { partId: nextAfterItem.id, offset: 0 } : undefined;
        const replyOnly = !item.isTool;

        if (cuts.length === 0) {
            const slice: MessageSlice | null = !itemStart && !itemEnd
                ? null
                : { from: itemStart, to: itemEnd, endsMessage: false, index: 0, count: 1 };
            const key = itemStart ? `step:${messageId}:${sliceKey(itemStart)}` : `step:${messageId}`;
            const rowIndex = rows.push({
                kind: 'turn-message',
                key,
                ...fields,
                messageId,
                slice,
                final: isFinal,
                replyOnly,
                turnCollapsed: false,
                foldedDividers: null,
            }) - 1;
            recordMessageRow(messageId, rowIndex, true);
            return;
        }

        const total = cuts.length + 1;
        cuts.forEach((cut, index) => {
            const from = index === 0 ? itemStart : cuts[index - 1];
            const key = from ? `step:${messageId}:${sliceKey(from)}` : `step:${messageId}`;
            const rowIndex = rows.push({
                kind: 'turn-message',
                key,
                ...fields,
                messageId,
                slice: { from, to: cut, endsMessage: false, index, count: total },
                final: isFinal,
                replyOnly,
                turnCollapsed: false,
                foldedDividers: null,
            }) - 1;
            recordMessageRow(messageId, rowIndex, true);
        });
        const lastCut = cuts[cuts.length - 1];
        const rowIndex = rows.push({
            kind: 'turn-message',
            key: `step:${messageId}:${sliceKey(lastCut)}`,
            ...fields,
            messageId,
            slice: { from: lastCut, to: itemEnd, endsMessage: false, index: cuts.length, count: total },
            final: isFinal,
            replyOnly,
            turnCollapsed: false,
            foldedDividers: null,
        }) - 1;
        recordMessageRow(messageId, rowIndex, true);
    };

    const emitErrorRowAfter = (messageId: string, afterIndex: number | undefined) => {
        const errorRow: Extract<TimelineRow, { kind: 'turn-message' }> = {
            kind: 'turn-message',
            key: `step:${messageId}:${EMPTY_MESSAGE_END_PART_ID}`,
            ...fields,
            messageId,
            slice: { from: { partId: EMPTY_MESSAGE_END_PART_ID, offset: 0 }, endsMessage: true, index: 0, count: 1 },
            final: false,
            replyOnly: true,
            turnCollapsed: false,
            foldedDividers: null,
        };
        if (afterIndex === undefined || afterIndex >= rows.length - 1) {
            rows.push(errorRow);
            return;
        }
        rows.splice(afterIndex + 1, 0, errorRow);
    };

    items.forEach((item, index) => {
        if (!item.isMustShow && !visibleFoldable.has(index)) return;
        if (item.kind === 'standalone') {
            emitStandaloneItem(item);
            return;
        }
        const { segment, isLiveGroup } = item;
        if (segment.members.length === 1) {
            emitMemberRow(segment.members[0], undefined);
            return;
        }
        const manualGroup = options.expandedTurns.get(groupExpansionKey(turn.turnId, segment.key));
        const manualPreviewAll = options.expandedTurns.get(groupPreviewAllKey(turn.turnId, segment.key));
        let view: ActivityGroupView;
        if (manualGroup === false) {
            view = 'closed';
        } else if (isLiveGroup) {
            if (manualPreviewAll === true) view = 'all';
            else if (manualPreviewAll === false) view = 'preview';
            else if (deepExpanded) view = 'all';
            else view = 'preview';
        } else {
            view = manualGroup === true || deepExpanded ? 'all' : 'closed';
        }
        const stepCount = segment.members.length;
        const visibleStart = view === 'preview'
            ? Math.max(0, stepCount - LIVE_GROUP_PREVIEW_STEPS)
            : 0;
        const visibleMemberIndices: number[] = [];
        if (view === 'all') {
            for (let i = 0; i < stepCount; i += 1) visibleMemberIndices.push(i);
        } else if (view === 'preview') {
            for (let i = 0; i < stepCount; i += 1) {
                const member = segment.members[i];
                const isProtectedMember = protectedInfo !== null && (
                    protectedInfo.partKeys.has(`${member.messageId}:${member.part.id}`)
                    || protectedInfo.messageIds.has(member.messageId)
                );
                if (i >= visibleStart || isProtectedMember) visibleMemberIndices.push(i);
            }
        } else if (manualGroup !== false && protectedInfo !== null) {
            for (let i = 0; i < stepCount; i += 1) {
                const member = segment.members[i];
                if (
                    protectedInfo.partKeys.has(`${member.messageId}:${member.part.id}`)
                    || protectedInfo.messageIds.has(member.messageId)
                ) {
                    visibleMemberIndices.push(i);
                }
            }
        }
        const earlierSteps = view === 'preview' ? stepCount - visibleMemberIndices.length : 0;
        const groupMessages = groupMembersToMessages(segment.members, messageInfoById);
        const groupRowIndex = rows.push({
            kind: 'turn-group',
            key: `std-group:${turn.turnId}:${segment.key}`,
            groupKey: segment.key,
            phase: segment.phase!,
            members: segment.members,
            groupMessages,
            view,
            earlierSteps,
            stepCount,
            isLiveGroup,
            ...fields,
        }) - 1;
        for (const member of segment.members) {
            messageLastEmittedIndex.set(member.messageId, groupRowIndex);
        }
        for (const i of visibleMemberIndices) {
            emitMemberRow(segment.members[i], segment.key);
        }
        if (visibleMemberIndices.length > 0) {
            const lastRowIndex = rows.length - 1;
            const lastRow = rows[lastRowIndex];
            if (lastRow?.kind === 'turn-message' && lastRow.groupKey === segment.key) {
                rows[lastRowIndex] = { ...lastRow, lastInGroup: true };
            }
        }
    });

    const trailingErrorsAfter = new Map<number, string[]>();
    for (const message of turn.assistantMessages) {
        const messageId = message.info.id;
        const standaloneList = messageStandaloneRows.get(messageId) ?? [];
        const hasVisibleError = visibleErrorMessageIds.has(messageId);
        const lastNonMustIndex = lastNonMustGroupOrToolIndexByMsg.get(messageId) ?? -1;
        const lastStandaloneItemIndex = items.reduce((best, item, index) => (
            item.kind === 'standalone' && !item.isTool && item.messageId === messageId ? index : best
        ), -1);
        const errorAfterGroup = hasVisibleError && (standaloneList.length === 0 || lastNonMustIndex > lastStandaloneItemIndex);
        if (errorAfterGroup) {
            const afterIndex = messageLastEmittedIndex.get(messageId) ?? rows.length - 1;
            let list = trailingErrorsAfter.get(afterIndex);
            if (!list) {
                list = [];
                trailingErrorsAfter.set(afterIndex, list);
            }
            list.push(messageId);
            continue;
        }
        if (standaloneList.length > 0) {
            const lastRowIndex = standaloneList[standaloneList.length - 1];
            const lastRow = rows[lastRowIndex];
            if (lastRow?.kind === 'turn-message') {
                rows[lastRowIndex] = {
                    ...lastRow,
                    slice: lastRow.slice ? { ...lastRow.slice, endsMessage: true } : null,
                };
            }
        }
    }

    const emittedMessageRows = new Map<string, number[]>();
    rows.forEach((row, index) => {
        if (row.kind !== 'turn-message') return;
        if (row.slice?.from?.partId === EMPTY_MESSAGE_END_PART_ID) return;
        let list = emittedMessageRows.get(row.messageId);
        if (!list) {
            list = [];
            emittedMessageRows.set(row.messageId, list);
        }
        list.push(index);
    });
    for (const indices of emittedMessageRows.values()) {
        if (indices.length <= 1) continue;
        const count = indices.length;
        indices.forEach((rowIndex, sliceIndex) => {
            const row = rows[rowIndex];
            if (row?.kind !== 'turn-message') return;
            rows[rowIndex] = {
                ...row,
                slice: row.slice
                    ? { ...row.slice, index: sliceIndex, count }
                    : { index: sliceIndex, count },
            };
        });
    }

    const sortedAfterIndices = [...trailingErrorsAfter.keys()].sort((a, b) => b - a);
    for (const afterIndex of sortedAfterIndices) {
        const messageIds = trailingErrorsAfter.get(afterIndex) ?? [];
        for (let i = messageIds.length - 1; i >= 0; i -= 1) {
            emitErrorRowAfter(messageIds[i], afterIndex);
        }
    }

    const changedFiles = settled && params.interrupted && !finalMessage ? turn.changedFiles : undefined;
    if (changedFiles && changedFiles.length > 0) {
        rows.push({
            kind: 'turn-changed-files',
            key: `changed-files:${turn.turnId}`,
            ...fields,
            files: changedFiles,
        });
    }

    const last = rows[rows.length - 1];
    if (last && last.kind !== 'ungrouped' && !isHiddenUserMessage(entry.nextEntryFirstMessage)) {
        rows[rows.length - 1] = { ...last, gapBelow: true };
    }
    return rows;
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
    if (activityRenderMode === 'standard') {
        return buildStandardTurnRows(entry, options, {
            settled,
            interrupted,
            finalMessage,
            preservedReply,
            defaultExpanded,
            canFold,
        });
    }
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
    && previous?.endsMessage === next?.endsMessage
    && previous?.index === next?.index
    && previous?.count === next?.count
);

const areSameMembers = (previous: readonly ActivityMember[], next: readonly ActivityMember[]): boolean => {
    if (previous.length !== next.length) return false;
    for (let index = 0; index < previous.length; index += 1) {
        if (previous[index].messageId !== next[index].messageId || previous[index].part !== next[index].part) {
            return false;
        }
    }
    return true;
};

const isSameRow = (previous: TimelineRow, next: TimelineRow): boolean => {
    if (previous.kind !== next.kind || previous.entry !== next.entry) return false;
    if (previous.kind === 'ungrouped' || next.kind === 'ungrouped') return true;
    if (previous.gapBelow !== next.gapBelow || previous.underFold !== next.underFold || previous.finalMessageId !== next.finalMessageId || previous.activityExpanded !== next.activityExpanded) return false;
    if (previous.kind === 'turn-fold' && next.kind === 'turn-fold') {
        return previous.settled === next.settled
            && previous.hiddenItems === next.hiddenItems
            && previous.activityState === next.activityState;
    }
    if (previous.kind === 'turn-activity-group' && next.kind === 'turn-activity-group') {
        return previous.group === next.group && previous.runningDetail === next.runningDetail;
    }
    if (previous.kind === 'turn-group' && next.kind === 'turn-group') {
        return previous.groupKey === next.groupKey
            && previous.phase === next.phase
            && previous.view === next.view
            && previous.earlierSteps === next.earlierSteps
            && previous.stepCount === next.stepCount
            && previous.isLiveGroup === next.isLiveGroup
            && areSameMembers(previous.members, next.members);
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
            && previous.groupKey === next.groupKey
            && previous.standardStep === next.standardStep
            && previous.lastInGroup === next.lastInGroup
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
