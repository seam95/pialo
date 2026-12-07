import { VISUALIZATION_FENCE_LANGUAGE, parseVisualizationRefBlock } from '@pialo/contracts';
import type { Part } from '@/lib/pi/model';
import { filterVisibleParts, isEmptyTextPart } from '../../message/partUtils';
import { isShownInPlace } from '@/lib/pi/tools';
import { FOLDED_FILES_DIVIDER_PART_ID, foldedDividerKey } from './foldedReplyDividers';
import { isReplyOnlyVisiblePart } from './replyOnlyParts';
import type { TimelineRow } from './timelineRows';
import type { ChatMessageEntry } from './types';

export type RowSizeMetrics = {
    columnWidth: number;
    lineHeight: number;
    showReasoningTraces: boolean;
};

const TEXT_LINE_PX = 25;
const CHAR_WIDTH_PX = 14 * 0.55;
const PARAGRAPH_GAP_PX = 12;
const CODE_LINE_PX = 20;
const CODE_BLOCK_CHROME_PX = 48;
const PROMPT_CHROME_PX = 78;
const PROMPT_ATTACHMENT_PX = 66;
const EMPTY_PROMPT_PX = 40;
const DETAILED_TOOL_EXTRA_PX = 14;
const DETAILED_TOOLS = new Set(['patch', 'edit', 'write', 'subagent', 'task']);
const TURN_END_PX = 76;
const TURN_END_WITHOUT_ANSWER_PX = 8;
const PROCESS_ROW_BOTTOM_GAP_PX = 8;
const FOLD_HEADER_PX = 48;
const FOLDED_ACTIVITY_DIVIDER_PX = 34;
const FOLDED_ACTIVITY_DIVIDER_TOP_GAP_PX = 8;
const LIVE_ACTIVITY_DESKTOP_MAX_HEIGHT_PX = 540;
const LIVE_ACTIVITY_MOBILE_MAX_HEIGHT_PX = 420;
const CHANGED_FILES_CARD_PX = 48;
const UNGROUPED_PX = 120;
const PATCH_FILE_CHIP_PX = 155;
const PATCH_FILES_EXTRA_PX = 18;
const PATCH_FILE_ROW_PX = 22;
const SHOWN_PAGE_PX = 360;

const patchFileCount = (part: Part & { type: 'tool' }): number => {
    const files = 'metadata' in part.state ? part.state.metadata?.files : undefined;
    return Array.isArray(files) ? files.length : 0;
};

const toolHeight = (part: Part & { type: 'tool' }, metrics: RowSizeMetrics): number => {
    const files = part.tool === 'patch' ? patchFileCount(part) : 0;
    if (files > 1) {
        const perRow = Math.max(1, metrics.columnWidth / PATCH_FILE_CHIP_PX);
        return metrics.lineHeight + PATCH_FILES_EXTRA_PX + (Math.ceil(files / perRow) - 1) * PATCH_FILE_ROW_PX;
    }
    return metrics.lineHeight + (DETAILED_TOOLS.has(part.tool) ? DETAILED_TOOL_EXTRA_PX : 0);
};

const textLines = (text: string, charsPerLine: number): number => {
    let lines = 0;
    for (const line of text.split('\n')) lines += Math.max(1, Math.ceil(line.length / charsPerLine));
    return lines;
};

interface MarkdownFence {
    marker: '`' | '~';
    length: number;
    language: string;
    meta: string;
}

const readFenceOpen = (line: string): MarkdownFence | null => {
    const indent = /^ */.exec(line)?.[0].length ?? 0;
    if (indent > 3) return null;
    const body = line.slice(indent);
    const marker = body[0];
    if (marker !== '`' && marker !== '~') return null;
    let length = 0;
    while (body[length] === marker) length += 1;
    if (length < 3) return null;
    const info = body.slice(length).trim();
    if (marker === '`' && info.includes('`')) return null;
    const [language = '', ...meta] = info.split(/\s+/);
    return { marker, length, language: language.toLowerCase(), meta: meta.join(' ') };
};

const isFenceClose = (line: string, fence: MarkdownFence): boolean => {
    const indent = /^ */.exec(line)?.[0].length ?? 0;
    if (indent > 3) return false;
    const body = line.slice(indent);
    let length = 0;
    while (body[length] === fence.marker) length += 1;
    return length >= fence.length && body.slice(length).trim() === '';
};

const isVisualizationFence = (fence: MarkdownFence, body: string): boolean => (
    fence.language === VISUALIZATION_FENCE_LANGUAGE
    && !fence.meta.split(/\s+/).includes('literal')
    && parseVisualizationRefBlock(body) !== null
);

const markdownHeight = (text: string, columnWidth: number): number => {
    const charsPerLine = Math.max(20, Math.floor(columnWidth / CHAR_WIDTH_PX));
    const lines = text.split('\n');
    let height = 0;
    let plain: string[] = [];
    const flushPlain = () => {
        const segment = plain.join('\n');
        plain = [];
        for (const paragraph of segment.split(/\n\s*\n/)) {
            const trimmed = paragraph.trim();
            if (!trimmed) continue;
            height += textLines(trimmed, charsPerLine) * TEXT_LINE_PX + PARAGRAPH_GAP_PX;
        }
    };
    for (let index = 0; index < lines.length; index += 1) {
        const fence = readFenceOpen(lines[index] ?? '');
        if (!fence) {
            plain.push(lines[index] ?? '');
            continue;
        }
        flushPlain();
        let close = index + 1;
        while (close < lines.length && !isFenceClose(lines[close] ?? '', fence)) close += 1;
        const body = lines.slice(index + 1, close).join('\n');
        if (isVisualizationFence(fence, body)) {
            height += SHOWN_PAGE_PX;
        } else {
            height += CODE_BLOCK_CHROME_PX + Math.max(1, close - index - 1) * CODE_LINE_PX;
        }
        index = close;
    }
    flushPlain();
    return height;
};

const sliceText = (part: Part & { type: 'text' }, row: Extract<TimelineRow, { kind: 'turn-message' }>): string => {
    const from = row.slice?.from?.partId === part.id ? row.slice.from.offset : 0;
    const to = row.slice?.to?.partId === part.id ? row.slice.to.offset : part.text.length;
    return part.text.slice(from, to);
};

const rowParts = (message: ChatMessageEntry, row: Extract<TimelineRow, { kind: 'turn-message' }>, metrics: RowSizeMetrics): Part[] => {
    const visible = filterVisibleParts(message.parts, { includeReasoning: metrics.showReasoningTraces })
        .filter((part) => !isEmptyTextPart(part));
    const parts = row.replyOnly ? visible.filter((part) => isReplyOnlyVisiblePart(part, row.turnCollapsed)) : visible;
    const start = row.slice?.from ? parts.findIndex((part) => part.id === row.slice?.from?.partId) : 0;
    const endCut = row.slice?.to;
    let end = parts.length;
    if (endCut) {
        const index = parts.findIndex((part) => part.id === endCut.partId);
        if (index >= 0) end = endCut.offset > 0 ? index + 1 : index;
    }
    const slice = parts.slice(Math.max(0, start), end);
    return slice;
};

type TurnRowOf<K extends TimelineRow['kind']> = Extract<TimelineRow, { kind: K }>;

const messageRowHeight = (row: TurnRowOf<'turn-message'>, metrics: RowSizeMetrics): number | undefined => {
    const message = row.entry.turn.assistantMessages.find((candidate) => candidate.info.id === row.messageId);
    if (!message) return undefined;
    const parts = rowParts(message, row, metrics);
    let height = 0;
    let hasText = false;
    const dividers = row.foldedDividers;
    for (const part of parts) {
        const textStart = part.type === 'text' && row.slice?.from?.partId === part.id ? row.slice.from.offset : 0;
        if (dividers?.has(foldedDividerKey(row.messageId, part.id)) && (part.type !== 'text' || textStart === 0)) {
            height += FOLDED_ACTIVITY_DIVIDER_PX + (height > 0 ? FOLDED_ACTIVITY_DIVIDER_TOP_GAP_PX : 0);
        }
        if (part.type === 'text') {
            hasText = true;
            height += markdownHeight(sliceText(part, row), metrics.columnWidth);
        } else if (part.type === 'reasoning') {
            if (!part.text.trim()) continue;
            height += metrics.lineHeight;
        } else if (part.type === 'tool' && isShownInPlace(part.tool, part.state)) {
            height += SHOWN_PAGE_PX;
        } else if (part.type === 'tool') {
            height += toolHeight(part, metrics);
        } else {
            height += metrics.lineHeight;
        }
    }
    if (!row.slice?.to && dividers?.has(foldedDividerKey(row.messageId, FOLDED_FILES_DIVIDER_PART_ID))) {
        height += FOLDED_ACTIVITY_DIVIDER_PX + (height > 0 ? FOLDED_ACTIVITY_DIVIDER_TOP_GAP_PX : 0);
    }
    if (row.gapBelow) height += hasText ? TURN_END_PX : TURN_END_WITHOUT_ANSWER_PX;
    else if (row.replyOnly && !row.final && !row.slice?.to) height += PROCESS_ROW_BOTTOM_GAP_PX;
    return height;
};

const promptHeight = (message: ChatMessageEntry, metrics: RowSizeMetrics): number => {
    let height = 0;
    for (const part of message.parts) {
        if (part.type === 'text' && part.text.trim()) height += markdownHeight(part.text, metrics.columnWidth * 0.8) - PARAGRAPH_GAP_PX;
        else if (part.type === 'file') height += PROMPT_ATTACHMENT_PX;
    }
    return height > 0 ? PROMPT_CHROME_PX + height : EMPTY_PROMPT_PX;
};

const liveActivityRowHeight = (row: TurnRowOf<'turn-live-activity'>, metrics: RowSizeMetrics): number => {
    let height = 0;
    for (const message of row.group.messages) {
        for (const part of message.parts) {
            if (part.type === 'reasoning') {
                if (!part.text.trim()) continue;
                height += metrics.lineHeight;
            } else if (part.type === 'tool') {
                height += toolHeight(part, metrics);
            }
        }
    }
    const maxHeight = metrics.lineHeight >= 36
        ? LIVE_ACTIVITY_MOBILE_MAX_HEIGHT_PX
        : LIVE_ACTIVITY_DESKTOP_MAX_HEIGHT_PX;
    return Math.min(height, maxHeight) + (row.gapBelow ? TURN_END_WITHOUT_ANSWER_PX : 0);
};

export const estimateTimelineRowSize = (row: TimelineRow, metrics: RowSizeMetrics): number | undefined => {
    if (metrics.columnWidth <= 0) return undefined;
    let height: number;
    switch (row.kind) {
        case 'ungrouped': return UNGROUPED_PX;
        case 'turn-head': height = promptHeight(row.entry.turn.userMessage, metrics); break;
        case 'turn-fold': height = FOLD_HEADER_PX; break;
        case 'turn-activity-group': height = FOLDED_ACTIVITY_DIVIDER_PX; break;
        case 'turn-live-activity': return Math.round(liveActivityRowHeight(row, metrics));
        case 'turn-changed-files': height = CHANGED_FILES_CARD_PX; break;
        case 'turn-message': {
            const message = messageRowHeight(row, metrics);
            return message === undefined ? undefined : Math.round(message);
        }
    }
    return Math.round(height + (row.gapBelow ? TURN_END_PX : 0));
};
