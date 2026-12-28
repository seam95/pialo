import React from 'react';
import { MessageFilesDisplay } from '../../FileAttachment';
import type { StreamPhase } from '../types';
import { cn } from '@/lib/utils';
import { isEmptyTextPart } from '../partUtils';
import { ErrorResponseDetails } from '@/components/chat/ErrorResponseDetails';
import { SimpleMarkdownRenderer } from '../../MarkdownRenderer';
import { LongErrorText } from '../../LongErrorText';
import { flattenAssistantTextParts } from '@/lib/messages/messageText';
import { useMessageTTS } from '@/hooks/useMessageTTS';
import { useFactsFit } from '../useFactsFit';
import { useConfigStore } from '@/stores/useConfigStore';
import { TextSelectionMenu } from '../TextSelectionMenu';
import { useChatSurfaceMode } from '@/components/chat/useChatSurfaceMode';
import { Icon } from '@/components/icon/Icon';
import { formatTimestampForDisplay } from '../timeFormat';
import { FadeInOnReveal } from '../FadeInOnReveal';
import { MessageSliceContext } from '../messageSliceContext';
import { MessageReplyOnlyContext } from '../messageReplyOnlyContext';
import { MessageFoldedDividersContext } from '../messageFoldedDividersContext';
import { FoldedActivityDivider } from '../../components/FoldedActivityDivider';
import { FOLDED_FILES_DIVIDER_PART_ID, foldedDividerKey } from '../../lib/turns/foldedReplyDividers';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useChatTranscriptDirectory } from '@/components/chat/chatColumnSession';
import { useI18n } from '@/lib/i18n';
import { messageSelectionKey } from '@/stores/useMessageSelectionStore';
import type { MessageBodyProps } from './messageBodyProps';
import { CONTAIN_LAYOUT_STYLE } from './messageBodyStyles';
import { AssistantTurnActionButtons } from './AssistantTurnActionButtons';
import { AssistantTurnFooter } from './AssistantTurnFooter';
import { SessionPlanCard } from '@/components/chat/plan/SessionPlanCard';
import { ForkMessageDialog } from './ForkMessageDialog';
import { useAssistantForkAction } from './useAssistantForkAction';
import { useAssistantImageShare } from './useAssistantImageShare';
import { useAssistantRenderedParts } from './useAssistantRenderedParts';
import { useFooterSheetActions } from './useFooterSheetActions';
import { isCompletedAssistantFinish } from '@/sync/transcript-cut';

const formatTurnDuration = (durationMs: number): string => {
    if (durationMs < 60_000) {
        return `${(durationMs / 1000).toFixed(1)}s`;
    }
    const totalSeconds = Math.round(durationMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}m ${seconds}s`;
};

export const AssistantMessageBody = React.memo(({
    sessionId,
    entryId,
    messageId,
    parts,
    messageParts,
    readOnly = false,
    isMessageCompleted,
    messageFinish,
    messageCompletedAt,
    messageCreatedAt,

    isMobile,
    alwaysShowActions,
    hasTouchInput,
    expandedTools,
    onToggleTool,
    onShowPopup,
    streamPhase: _streamPhase,
    allowAnimation: _allowAnimation,
    hasTextContent = false,
    onCopyMessage,
    onCopyTurn,
    onCopyLink,
    showReasoningTraces = false,
    turnGroupingContext,
    errorMessage,
    errorResponseBody,
    contextPinned,
    contextPinPending,
    onToggleContextPin,
    footerProviderID,
    footerModelName,
    footerVariant,
    extraActions,
    onSelectMessages,
}: Omit<MessageBodyProps, 'isUser'>) => {
    const { locale } = useI18n();
    const answerSelectionKey = turnGroupingContext?.turnId ? messageSelectionKey('answer', turnGroupingContext.turnId) : null;
    const chatSurfaceMode = useChatSurfaceMode();
    const streamPhase = _streamPhase;
    void _allowAnimation;
    const messageContentRef = React.useRef<HTMLDivElement>(null);
    const messageTextContentRef = React.useRef<HTMLDivElement>(null);
    const isTouchContext = Boolean(hasTouchInput ?? isMobile);
    const alwaysShowMessageActions = Boolean(alwaysShowActions ?? isMobile);
    const awaitingMessageCompletion = !isMessageCompleted;

    const visibleParts = React.useMemo(() => {
        return parts.filter((part) => !isEmptyTextPart(part));
    }, [parts]);

    const assistantTextParts = React.useMemo(() => {
        return visibleParts.filter((part) => part.type === 'text');
    }, [visibleParts]);
    const assistantPlanText = React.useMemo(() => flattenAssistantTextParts(assistantTextParts), [assistantTextParts]);



    const effectiveDirectory = useEffectiveDirectory();
    const transcriptDirectory = useChatTranscriptDirectory();
    const slice = React.useContext(MessageSliceContext);
    const replyOnly = React.useContext(MessageReplyOnlyContext);
    const foldedDividersContext = React.useContext(MessageFoldedDividersContext);
    const isSliceEnd = slice?.endsMessage ?? !slice?.to;
    const filesDivider = isSliceEnd && parts.some((part) => part.type === 'file')
        ? foldedDividersContext?.dividers.get(foldedDividerKey(messageId, FOLDED_FILES_DIVIDER_PART_ID))
        : undefined;
    const isLastAssistantInTurn = turnGroupingContext?.isLastAssistantInTurn ?? false;
    const hasStopFinish = messageFinish === 'stop';
    const effectiveStreamPhase: StreamPhase = hasStopFinish ? 'completed' : streamPhase;

    const hasCopyableText = Boolean(hasTextContent) && !awaitingMessageCompletion;

    const { shareTurnAsImage } = useAssistantImageShare({
        messageId,
        messageContentRef,
        messageTextContentRef,
        assistantTextParts,
        earlierAssistantText: turnGroupingContext?.earlierAssistantText,
    });

    const showErrorMessage = Boolean(errorMessage) && isSliceEnd;
    const isPeekSurface = chatSurfaceMode === 'peek';
    const shouldShowTurnFooter = isLastAssistantInTurn && hasTextContent && (hasStopFinish || Boolean(errorMessage)) && !isPeekSurface && isSliceEnd;
    const shouldShowPlanCard = Boolean(turnGroupingContext?.isLatestTurn && isLastAssistantInTurn && isSliceEnd && !isPeekSurface && sessionId);

    const canForkFromHere = !isPeekSurface
        && Boolean(sessionId)
        && isCompletedAssistantFinish(messageFinish, messageCompletedAt);
    const {
        isForkDialogOpen,
        isForkDialogMounted,
        isForking,
        initialTitle: forkInitialTitle,
        setIsForkDialogOpen,
        handleOpenForkDialog,
        handleConfirmFork,
    } = useAssistantForkAction({ sessionId, messageId, enabled: canForkFromHere });
    const onForkFromHere = canForkFromHere ? handleOpenForkDialog : undefined;

    const onCopyFooter = onCopyTurn ?? onCopyMessage;

    const renderedParts = useAssistantRenderedParts({
        messageId,
        sessionId,
        entryId,
        messageParts: messageParts ?? parts,
        readOnly,
        visibleParts,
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
    });

    const turnDurationText = React.useMemo(() => {
        if (!isLastAssistantInTurn || !hasStopFinish) return undefined;
        const userCreatedAt = turnGroupingContext?.userMessageCreatedAt;
        if (typeof userCreatedAt !== 'number' || typeof messageCompletedAt !== 'number') return undefined;
        if (messageCompletedAt <= userCreatedAt) return undefined;
        return formatTurnDuration(messageCompletedAt - userCreatedAt);
    }, [isLastAssistantInTurn, hasStopFinish, turnGroupingContext?.userMessageCreatedAt, messageCompletedAt]);

    const footerTimestamp = React.useMemo(() => {
        void locale;
        const timestamp = typeof messageCompletedAt === 'number' && messageCompletedAt > 0
            ? messageCompletedAt
            : (typeof messageCreatedAt === 'number' && messageCreatedAt > 0 ? messageCreatedAt : null);
        if (timestamp === null) return null;

        const formatted = formatTimestampForDisplay(timestamp);
        return formatted.length > 0 ? formatted : null;
    }, [messageCompletedAt, messageCreatedAt, locale]);

    const footerEffortLabel = footerVariant && !['default', 'none'].includes(footerVariant.toLowerCase())
        ? footerVariant[0].toLowerCase() + footerVariant.slice(1)
        : null;

    const [actionSheetOpen, setActionSheetOpen] = React.useState(false);
    const footerFactsRef = React.useRef<HTMLDivElement>(null);
    useFactsFit(footerFactsRef);
    const { isPlaying: isFooterTTSPlaying, play: playFooterTTS, stop: stopFooterTTS } = useMessageTTS(messageId);
    const showMessageTTSButtons = useConfigStore((state) => state.showMessageTTSButtons);


    const footerSheetActions = useFooterSheetActions({
        assistantPlanText,
        contextPinPending,
        contextPinned,
        extraActions,
        hasCopyableText,
        isFooterTTSPlaying,
        onCopyFooter,
        onCopyLink,
        onForkFromHere,
        onSelectMessages,
        onToggleContextPin,
        playFooterTTS,
        shareTurnAsImage,
        showMessageTTSButtons,
        stopFooterTTS,
    });

    const footerMenuActions = footerSheetActions.filter((action) => !action.onPointerRow);

    const finalTurnActionButtons = (
        <AssistantTurnActionButtons
            onCopyFooter={onCopyFooter}
            onForkFromHere={onForkFromHere}
            hasCopyableText={hasCopyableText}
            isTouchContext={isTouchContext}
            isFooterTTSPlaying={isFooterTTSPlaying}
            stopFooterTTS={stopFooterTTS}
            turnId={turnGroupingContext?.turnId}
            onToggleContextPin={onToggleContextPin}
            contextPinned={contextPinned}
            contextPinPending={contextPinPending}
            footerMenuActions={footerMenuActions}
        />
    );
 
      return (

         <div
              ref={messageContentRef}
              data-message-text-export-root="true"
              data-chat-quote-root="true"
              className={cn(
                 'relative w-full group/message'
             )}
              style={CONTAIN_LAYOUT_STYLE}
          >
              <TextSelectionMenu
                  containerRef={messageContentRef}
                  readingKey={messageId}
                  canReadAloud={showMessageTTSButtons}
              />
             {isForkDialogMounted ? (
                 <ForkMessageDialog
                     open={isForkDialogOpen}
                     onOpenChange={setIsForkDialogOpen}
                     initialTitle={forkInitialTitle}
                     submitting={isForking}
                     onConfirm={handleConfirmFork}
                 />
             ) : null}
              <div>
                 <div
                     className="message-content-text leading-relaxed overflow-hidden text-foreground/90 [&_p:last-child]:mb-0 [&_ul:last-child]:mb-0 [&_ol:last-child]:mb-0"
                 >
                    {renderedParts}
                    {showErrorMessage && (
                        <FadeInOnReveal key="assistant-error">
                            <div className="group/assistant-text relative mt-3 max-w-full break-words rounded-lg bg-[var(--status-info-background)] px-4 py-3 text-base leading-relaxed">
                                <div className="flex items-center gap-3">
                                    <Icon name="information" className="size-4 shrink-0 text-[var(--status-info)]" />
                                    <div className="min-w-0 flex-1 break-words">
                                        <LongErrorText text={errorMessage ?? ''}>
                                            {(visibleText) => (
                                                <SimpleMarkdownRenderer
                                                    singleTilde={false}
                                                    content={visibleText}
                                                    onShowPopup={onShowPopup}
                                                    className="[&_.markdown-content>*:first-child]:mt-0 [&_.markdown-content>*:last-child]:mb-0"
                                                    enableFileReferences={false}
                                                />
                                            )}
                                        </LongErrorText>
                                    </div>
                                </div>
                                {errorResponseBody ? <ErrorResponseDetails body={errorResponseBody} className="mt-1 ps-7" /> : null}
                            </div>
                        </FadeInOnReveal>
                    )}
                </div>
                {filesDivider ? (
                    <FoldedActivityDivider
                        key={String(foldedDividersContext?.turnOpen)}
                        group={filesDivider}
                        className={renderedParts.length === 0 && !showErrorMessage ? 'pt-0' : undefined}
                    />
                ) : null}
                {isSliceEnd ? <MessageFilesDisplay files={parts} onShowPopup={onShowPopup} /> : null}
                {shouldShowPlanCard ? (
                    <SessionPlanCard
                        sessionId={sessionId ?? null}
                        directory={transcriptDirectory ?? effectiveDirectory}
                    />
                ) : null}
                {shouldShowTurnFooter && (
                    <AssistantTurnFooter
                        footerFactsRef={footerFactsRef}
                        footerModelName={footerModelName}
                        footerProviderID={footerProviderID}
                        footerEffortLabel={footerEffortLabel}
                        turnDurationText={turnDurationText}
                        footerTimestamp={footerTimestamp}
                        alwaysShowMessageActions={alwaysShowMessageActions}
                        isTouchContext={isTouchContext}
                        actionSheetOpen={actionSheetOpen}
                        setActionSheetOpen={setActionSheetOpen}
                        actionButtons={finalTurnActionButtons}
                        isLastAssistantInTurn={isLastAssistantInTurn}
                        hasStopFinish={hasStopFinish}
                        turnGroupingContext={turnGroupingContext}
                        footerSheetActions={footerSheetActions}
                        directory={transcriptDirectory ?? effectiveDirectory}
                    />
                )}


            </div>
        </div>
    );
});
