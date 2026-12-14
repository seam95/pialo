import React from 'react';
import { lazyWithChunkRecovery } from '@/lib/chunkLoadRecovery';
import { useDeviceInfo } from '@/lib/device';
import type { ChatMessageEntry } from '../lib/turns/types';
import type { StreamPhase, ToolPopupContent } from '../message/types';
import ReasoningPart from '../message/parts/ReasoningPart';
import ToolPart from '../message/parts/ToolPart';

const ToolOutputDialog = lazyWithChunkRecovery(() => import('../message/ToolOutputDialog'));

export function FoldedActivityGroupBody({
    messages,
    activeStreamingMessageId = null,
    activeStreamingPhase = null,
}: {
    messages: readonly ChatMessageEntry[];
    activeStreamingMessageId?: string | null;
    activeStreamingPhase?: StreamPhase | null;
}) {
    const { isMobile, isTablet } = useDeviceInfo();
    const [expandedTools, setExpandedTools] = React.useState<ReadonlySet<string>>(() => new Set());
    const [popup, setPopup] = React.useState<ToolPopupContent | null>(null);
    const toggleTool = React.useCallback((partId: string) => {
        setExpandedTools((previous) => {
            const next = new Set(previous);
            if (!next.delete(partId)) next.add(partId);
            return next;
        });
    }, []);
    const showPopup = setPopup;
    const changePopup = React.useCallback((open: boolean) => {
        setPopup((previous) => previous && { ...previous, open });
    }, []);

    return (
        <>
            {messages.flatMap(({ info, parts }) => {
                const isStreamingMessage = activeStreamingMessageId !== null
                    && info.id === activeStreamingMessageId
                    && (info.role !== 'assistant' || info.finish !== 'stop');
                const streamPhase: StreamPhase = isStreamingMessage ? (activeStreamingPhase ?? 'streaming') : 'completed';
                return parts.map((part) => {
                    if (part.type === 'tool') {
                        return <ToolPart key={part.id} part={part} isExpanded={expandedTools.has(part.id)} onToggle={toggleTool}
                            isMobile={isMobile} alwaysShowActions={isMobile || isTablet} onShowPopup={showPopup} animateTailText={false} />;
                    }
                    return <ReasoningPart key={part.id} part={part} messageId={info.id} streamPhase={streamPhase} />;
                });
            })}
            {popup ? (
                <React.Suspense fallback={null}>
                    <ToolOutputDialog popup={popup} onOpenChange={changePopup} isMobile={isMobile} />
                </React.Suspense>
            ) : null}
        </>
    );
}
