import React from 'react';
import type { Part, ToolPart as ToolPartType } from '@/lib/pi/model';
import type { StreamPhase, ToolPopupContent } from '../types';
import type { TurnGroupingContext } from '../../lib/turns/types';
import ToolPart from '../parts/ToolPart';
import AssistantTextPart from '../parts/AssistantTextPart';
import ReasoningPart from '../parts/ReasoningPart';
import { isInvisibleText } from '@/lib/invisibleText';
import { FadeInOnReveal } from '../FadeInOnReveal';
import { SessionNoticeBlock } from '../SessionNoticeBlock';
import { BackgroundCommandNoticeGroup, type BackgroundCommandNoticeItem } from '../BackgroundCommandNoticeGroup';
import { SubagentToolGroup } from '../SubagentToolGroup';
import { readBackgroundCommandNoticePart, readSessionNoticePart } from '@/lib/chat/session-notices';
import { isSubagentTool } from '@/lib/pi/tools';
import { isExpandableTool } from '../parts/toolRenderUtils';
import { FoldedActivityDivider } from '../../components/FoldedActivityDivider';
import { isToolRowShown } from '../../lib/turns/activityRows';
import { isReplyOnlyVisiblePart } from '../../lib/turns/replyOnlyParts';
import { foldedDividerKey } from '../../lib/turns/foldedReplyDividers';
import { MessageFoldedDividersContext } from '../messageFoldedDividersContext';
import { MessageTurnCollapsedContext } from '../messageTurnCollapsedContext';
import { MessageSliceContext } from '../messageSliceContext';
import { MessageSelectionMark } from '../../messageSelection/MessageSelectionMark';
import { visualizationRefOffsets, visualizationRefsBefore } from '../visualizationRefOffsets';

export const useAssistantRenderedParts = ({
    messageId,
    sessionId,
    entryId,
    messageParts,
    visibleParts,
    readOnly,
    messageTextContentRef,
    answerSelectionKey,
    effectiveStreamPhase,
    hasStopFinish,
    isLastAssistantInTurn,
    turnGroupingContext,
    showReasoningTraces,
    expandedTools,
    onToggleTool,
    onShowPopup,
    isMobile,
    alwaysShowMessageActions,
    replyOnly,
}: {
    messageId: string;
    sessionId: string | undefined;
    entryId: string | undefined;
    messageParts?: Part[];
    visibleParts: Part[];
    readOnly?: boolean;
    messageTextContentRef: React.RefObject<HTMLDivElement | null>;
    answerSelectionKey: string | null;
    effectiveStreamPhase: StreamPhase;
    hasStopFinish: boolean;
    isLastAssistantInTurn: boolean;
    turnGroupingContext: TurnGroupingContext | undefined;
    showReasoningTraces: boolean;
    expandedTools: Set<string>;
    onToggleTool: (toolId: string) => void;
    onShowPopup: (content: ToolPopupContent) => void;
    isMobile: boolean;
    alwaysShowMessageActions: boolean;
    replyOnly: boolean;
}) => {
    const slice = React.useContext(MessageSliceContext);
    const foldedDividersContext = React.useContext(MessageFoldedDividersContext);
    const turnCollapsed = React.useContext(MessageTurnCollapsedContext);

    return React.useMemo(() => {
        const rendered: React.ReactNode[] = [];
        const refOffsets = visualizationRefOffsets(messageParts ?? visibleParts);

        const pushFoldedDivider = (partId: string): boolean => {
            const group = foldedDividersContext?.dividers.get(foldedDividerKey(messageId, partId));
            if (!group) return false;
            rendered.push(
                <FoldedActivityDivider
                    key={`folded-activity-divider-${messageId}-${partId}-${foldedDividersContext?.turnOpen}`}
                    group={group}
                />
            );
            return true;
        };

        let sliceStarted = !slice?.from;
        const firstTextPartId = visibleParts.find((candidate) => candidate.type === 'text')?.id;
        let i = 0;
        while (i < visibleParts.length) {
            const part = visibleParts[i];
            if (!sliceStarted) {
                sliceStarted = part.id === slice?.from?.partId;
                if (!sliceStarted) {
                    i += 1;
                    continue;
                }
            }
            if (slice?.to && (slice.to.offset === 0 ? part.id === slice.to.partId : visibleParts[i - 1]?.id === slice.to.partId)) break;
            if (replyOnly && !isReplyOnlyVisiblePart(part, turnCollapsed)) {
                i += 1;
                continue;
            }

            if (part.type === 'text') {
                const textStart = slice?.from?.partId === part.id ? slice.from.offset : 0;
                const textEnd = slice?.to?.partId === part.id && slice.to.offset > 0 ? slice.to.offset : undefined;
                if (textStart === 0) pushFoldedDivider(part.id);
                rendered.push(
                    <div
                        key={`assistant-text-${messageId}-${i}`}
                        ref={messageTextContentRef}
                        data-message-text-export-source="true"
                        data-message-select-unit={answerSelectionKey ?? undefined}
                    >
                        <MessageSelectionMark
                            sessionId={sessionId}
                            unitKey={answerSelectionKey}
                            kind="answer"
                            showCheckbox={Boolean(turnGroupingContext?.opensAnswerText) && part.id === firstTextPartId && textStart === 0}
                        />
                        <AssistantTextPart
                            part={part}
                            sessionId={sessionId}
                            entryId={entryId}
                            messageId={messageId}
                            streamPhase={effectiveStreamPhase}
                            onShowPopup={onShowPopup}
                            range={textStart > 0 || textEnd !== undefined ? { start: textStart, end: textEnd } : undefined}
                            vizRefOffset={(refOffsets.get(part.id) ?? 0) + visualizationRefsBefore(part, textStart)}
                            readOnly={readOnly}
                        />
                    </div>
                );
                i++;
                continue;
            }

            if (part.type === 'reasoning') {
                const reasoningEnded = part.time?.end !== undefined
                    || (effectiveStreamPhase !== 'streaming' && effectiveStreamPhase !== 'cooldown');
                if (showReasoningTraces && !(reasoningEnded && isInvisibleText(part.text))) {
                    rendered.push(
                        <ReasoningPart
                            key={`reasoning-${part.id}`}
                            part={part}
                            messageId={messageId}
                            streamPhase={effectiveStreamPhase}
                        />
                    );
                }
                i++;
                continue;
            }

            if (part.type === 'tool') {
                const toolPart = part as ToolPartType;
                const toolName = toolPart.tool?.toLowerCase() ?? '';

                const notice = readSessionNoticePart(toolPart);
                if (notice) {
                    pushFoldedDivider(toolPart.id);
                    if (notice.kind === 'background-command-completion') {
                        const run: BackgroundCommandNoticeItem[] = [{ id: toolPart.id, notice }];
                        let j = i + 1;
                        while (j < visibleParts.length) {
                            const nextPart = visibleParts[j];
                            if (slice?.to && (slice.to.offset === 0 ? nextPart.id === slice.to.partId : visibleParts[j - 1]?.id === slice.to.partId)) break;
                            if (replyOnly && !isReplyOnlyVisiblePart(nextPart, turnCollapsed)) {
                                j += 1;
                                continue;
                            }
                            const nextNotice = readBackgroundCommandNoticePart(nextPart);
                            if (!nextNotice) break;
                            run.push({ id: nextPart.id, notice: nextNotice });
                            j += 1;
                        }
                        if (run.length > 1) {
                            rendered.push(
                                <FadeInOnReveal key={`notice-group-${toolPart.id}`}>
                                    <BackgroundCommandNoticeGroup
                                        items={run}
                                        blockId={toolPart.id}
                                        sessionId={sessionId}
                                        onShowPopup={onShowPopup}
                                    />
                                </FadeInOnReveal>
                            );
                        } else {
                            rendered.push(
                                <FadeInOnReveal key={`notice-${toolPart.id}`}>
                                    <SessionNoticeBlock
                                        notice={notice}
                                        blockId={toolPart.id}
                                        sessionId={sessionId}
                                        onShowPopup={onShowPopup}
                                    />
                                </FadeInOnReveal>
                            );
                        }
                        i = j;
                        continue;
                    }
                    rendered.push(
                        <FadeInOnReveal key={`notice-${toolPart.id}`}>
                            <SessionNoticeBlock
                                notice={notice}
                                blockId={toolPart.id}
                                sessionId={sessionId}
                                onShowPopup={onShowPopup}
                            />
                        </FadeInOnReveal>
                    );
                    i++;
                    continue;
                }

                if (!isToolRowShown(toolPart)) {
                    i++;
                    continue;
                }

                pushFoldedDivider(toolPart.id);

                if (isSubagentTool(toolName)) {
                    const group: ToolPartType[] = [toolPart];
                    let j = i + 1;
                    while (j < visibleParts.length) {
                        const nextPart = visibleParts[j];
                        if (slice?.to && (slice.to.offset === 0 ? nextPart.id === slice.to.partId : visibleParts[j - 1]?.id === slice.to.partId)) break;
                        if (replyOnly && !isReplyOnlyVisiblePart(nextPart, turnCollapsed)) {
                            j += 1;
                            continue;
                        }
                        if (nextPart.type !== 'tool') break;
                        const nextTool = nextPart;
                        if (readSessionNoticePart(nextTool)) break;
                        if (!isToolRowShown(nextTool)) {
                            j += 1;
                            continue;
                        }
                        if (!isSubagentTool(nextTool.tool?.toLowerCase() ?? '')) break;
                        group.push(nextTool);
                        j += 1;
                    }
                    if (group.length > 1) {
                        rendered.push(
                            <FadeInOnReveal key={`subagent-group-${toolPart.id}`}>
                                <SubagentToolGroup
                                    parts={group}
                                    groupId={toolPart.id}
                                    expandedTools={expandedTools}
                                    onToggleTool={onToggleTool}
                                    isMobile={isMobile}
                                    alwaysShowActions={alwaysShowMessageActions}
                                    onShowPopup={onShowPopup}
                                />
                            </FadeInOnReveal>
                        );
                        i = j;
                        continue;
                    }
                }

                if (isExpandableTool(toolName)) {
                    rendered.push(
                        <FadeInOnReveal key={`tool-${toolPart.id}`}>
                            <ToolPart
                                part={toolPart}
                                isExpanded={expandedTools.has(toolPart.id)}
                                onToggle={onToggleTool}
                                isMobile={isMobile}
                                alwaysShowActions={alwaysShowMessageActions}
                                onShowPopup={onShowPopup}
                                animateTailText={false}
                            />
                        </FadeInOnReveal>
                    );
                    i++;
                    continue;
                }

                rendered.push(
                    <FadeInOnReveal key={`tool-${toolPart.id}`}>
                        <ToolPart
                            part={toolPart}
                            isExpanded={expandedTools.has(toolPart.id)}
                            onToggle={onToggleTool}
                            isMobile={isMobile}
                            alwaysShowActions={alwaysShowMessageActions}
                            onShowPopup={onShowPopup}
                            animateTailText={false}
                        />
                    </FadeInOnReveal>
                );
                i++;
                continue;
            }

            i++;
        }

        return rendered;
    }, [
        alwaysShowMessageActions,
        expandedTools,
        foldedDividersContext,
        isMobile,
        isLastAssistantInTurn,
        hasStopFinish,
        messageId,
        messageTextContentRef,
        sessionId,
        entryId,
        readOnly,
        messageParts,
        onShowPopup,
        onToggleTool,
        effectiveStreamPhase,
        showReasoningTraces,
        replyOnly,
        turnCollapsed,
        slice,
        turnGroupingContext,
        visibleParts,
        answerSelectionKey,
    ]);
};
