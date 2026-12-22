import { readBackgroundShellID } from '@/lib/chat/background-shell';
import { isSessionNoticePart } from '@/lib/chat/session-notices';
import { isInvisibleText } from '@/lib/invisibleText';
import type { Message, Part, ToolPart } from '@/lib/pi/model';
import {
    isExplorationTool,
    isFileChangeTool,
    isQuestionTool,
    isShellTool,
    isShownInPlace,
    isWebTool,
    normalizeToolName,
} from '@/lib/pi/tools';
import { readBackgroundCommandID } from '../../message/parts/backgroundCommandPart';
import { isStandaloneTool } from '../../message/parts/toolRenderUtils';
import { filterVisibleParts, isEmptyTextPart } from '../../message/partUtils';
import { isToolRowShown } from './activityRows';
import type { ChatMessageEntry } from './types';

export type ActivityPhase = 'explore' | 'edit' | 'run' | 'other';

export type ActivityMember = {
    messageId: string;
    part: Part;
};

export type ActivitySegment = {
    key: string;
    phase: ActivityPhase | null;
    members: ActivityMember[];
};

const MAX_ABSORBED_EXPLORE_CALLS = 5;
const PI_QUESTION_TOOL = 'ask_user_question';
const PI_EXPLORATION_TOOLS = new Set(['find', 'ls']);

export const isStandardExplorationTool = (toolName: string): boolean => {
    const normalized = normalizeToolName(toolName);
    return isExplorationTool(normalized) || PI_EXPLORATION_TOOLS.has(normalized);
};

export const isStandardStandaloneTool = (part: ToolPart): boolean => {
    const normalized = normalizeToolName(part.tool);
    if (isSessionNoticePart(part)) return true;
    if (isStandaloneTool(normalized)) return true;
    if (isShownInPlace(normalized, part.state)) return true;
    if (isQuestionTool(normalized) || normalized === PI_QUESTION_TOOL) return true;
    if (readBackgroundCommandID(part) !== undefined) return true;
    if (isShellTool(normalized) && readBackgroundShellID(part) !== undefined) return true;
    return false;
};

const classifyToolPhase = (toolName: string): ActivityPhase => {
    const normalized = normalizeToolName(toolName);
    if (isStandardExplorationTool(normalized) || isWebTool(normalized)) return 'explore';
    if (isFileChangeTool(normalized)) return 'edit';
    if (isShellTool(normalized)) return 'run';
    return 'other';
};

const memberKey = (member: ActivityMember): string => `${member.messageId}:${member.part.id}`;

type GroupedSegment = {
    key: string;
    phase: ActivityPhase;
    members: ActivityMember[];
    toolCount: number;
};

const isSingleMessageProtected = (
    member: ActivityMember,
    protectedMessageIds?: ReadonlySet<string>,
): boolean => Boolean(protectedMessageIds && protectedMessageIds.size > 0 && protectedMessageIds.has(member.messageId));

const isGroupProtectedBy = (
    group: Pick<GroupedSegment, 'key' | 'members'> | undefined,
    protectedKeys?: ReadonlySet<string>,
    protectedMessageIds?: ReadonlySet<string>,
): boolean => {
    if (!group) return false;
    if (protectedKeys && protectedKeys.size > 0) {
        if (protectedKeys.has(group.key)) return true;
        if (group.members.some((member) => protectedKeys.has(memberKey(member)))) return true;
    }
    if (protectedMessageIds && protectedMessageIds.size > 0) {
        if (group.members.some((member) => protectedMessageIds.has(member.messageId))) return true;
    }
    return false;
};

const flushGroupedRun = (
    groups: GroupedSegment[],
    leadingReasoning: ActivityMember[],
    isTrailingLive: boolean,
    protectedKeys?: ReadonlySet<string>,
    protectedMessageIds?: ReadonlySet<string>,
): ActivitySegment[] => {
    if (groups.length === 0) {
        if (leadingReasoning.length === 0) return [];
        return [{
            key: memberKey(leadingReasoning[0]),
            phase: 'other',
            members: leadingReasoning.slice(),
        }];
    }

    const isGroupProtected = (group: Pick<GroupedSegment, 'key' | 'members'> | undefined): boolean => (
        isGroupProtectedBy(group, protectedKeys, protectedMessageIds)
    );

    const absorbed: GroupedSegment[] = [];
    for (let index = 0; index < groups.length; index += 1) {
        const current = groups[index];
        const next = groups[index + 1];
        const canAbsorbExplore = current.phase === 'explore'
            && current.toolCount <= MAX_ABSORBED_EXPLORE_CALLS
            && !isGroupProtected(current);
        if (canAbsorbExplore && next?.phase === 'edit' && !isGroupProtected(next)) {
            next.key = current.key;
            next.members = [...current.members, ...next.members];
            next.toolCount += current.toolCount;
            continue;
        }
        const prev = absorbed[absorbed.length - 1];
        const isFinished = !isTrailingLive || index < groups.length - 1;
        if (canAbsorbExplore && isFinished && (prev?.phase === 'edit' || prev?.phase === 'run') && !isGroupProtected(prev)) {
            prev.members.push(...current.members);
            prev.toolCount += current.toolCount;
            continue;
        }
        absorbed.push(current);
    }

    const merged: ActivitySegment[] = [];
    for (const group of absorbed) {
        const prev = merged[merged.length - 1];
        if (prev && prev.phase === group.phase && !isGroupProtected(prev) && !isGroupProtected(group)) {
            prev.members.push(...group.members);
        } else {
            merged.push({ key: group.key, phase: group.phase, members: group.members });
        }
    }
    return merged;
};

export const groupMembersToMessages = (
    members: readonly ActivityMember[],
    messageInfoById: ReadonlyMap<string, Message>,
): ChatMessageEntry[] => {
    const byMessageId = new Map<string, ChatMessageEntry>();
    for (const member of members) {
        const info = messageInfoById.get(member.messageId);
        if (!info) continue;
        let entry = byMessageId.get(member.messageId);
        if (!entry) {
            entry = { info, parts: [] };
            byMessageId.set(member.messageId, entry);
        }
        entry.parts.push(member.part);
    }
    return [...byMessageId.values()];
};

export function segmentActivity(
    messages: readonly ChatMessageEntry[],
    showReasoning: boolean,
    live: boolean,
    protectedKeys?: ReadonlySet<string>,
    protectedMessageIds?: ReadonlySet<string>,
): ActivitySegment[] {
    const result: ActivitySegment[] = [];
    let currentGroups: GroupedSegment[] = [];
    let leadingReasoning: ActivityMember[] = [];

    const flush = (isTrailingLive: boolean) => {
        if (currentGroups.length === 0 && leadingReasoning.length === 0) return;
        result.push(...flushGroupedRun(currentGroups, leadingReasoning, isTrailingLive, protectedKeys, protectedMessageIds));
        currentGroups = [];
        leadingReasoning = [];
    };

    for (const message of messages) {
        const messageId = message.info.id;
        const parts = filterVisibleParts(message.parts, { includeReasoning: showReasoning });
        for (const part of parts) {
            if (part.type === 'text') {
                if (isEmptyTextPart(part)) continue;
                flush(false);
                result.push({ key: `${messageId}:${part.id}`, phase: null, members: [{ messageId, part }] });
                continue;
            }
            if (part.type === 'file') {
                flush(false);
                result.push({ key: `${messageId}:${part.id}`, phase: null, members: [{ messageId, part }] });
                continue;
            }
            if (part.type === 'reasoning') {
                if (!showReasoning || isInvisibleText(part.text)) continue;
                const member: ActivityMember = { messageId, part };
                const activeGroup = currentGroups[currentGroups.length - 1];
                if (
                    activeGroup
                    && !(activeGroup.members.length === 1 && isSingleMessageProtected(activeGroup.members[0], protectedMessageIds))
                    && !isSingleMessageProtected(member, protectedMessageIds)
                ) {
                    activeGroup.members.push(member);
                } else {
                    leadingReasoning.push(member);
                }
                continue;
            }
            if (part.type !== 'tool' || !isToolRowShown(part)) continue;
            const member: ActivityMember = { messageId, part };
            if (isStandardStandaloneTool(part)) {
                flush(false);
                result.push({ key: `${messageId}:${part.id}`, phase: null, members: [member] });
                continue;
            }
            const phase = classifyToolPhase(part.tool);
            const activeGroup = currentGroups[currentGroups.length - 1];
            if (
                activeGroup
                && activeGroup.phase === phase
                && !(activeGroup.members.length === 1 && isSingleMessageProtected(activeGroup.members[0], protectedMessageIds))
                && !isSingleMessageProtected(member, protectedMessageIds)
            ) {
                activeGroup.members.push(member);
                activeGroup.toolCount += 1;
            } else {
                const members = leadingReasoning.length > 0 ? [...leadingReasoning, member] : [member];
                leadingReasoning = [];
                currentGroups.push({
                    key: memberKey(member),
                    phase,
                    members,
                    toolCount: 1,
                });
            }
        }
    }

    flush(live);
    return result;
}
