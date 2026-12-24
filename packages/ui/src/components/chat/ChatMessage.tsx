import React from 'react';
import { MessageSliceContext } from './message/messageSliceContext';
import { modelVariantNames } from '@/lib/modelVariants';
import { findCatalogModel, type Message, type Part } from '@/lib/pi/model';
import { readPromptOrigin } from '@/lib/chat/prompt-origin';

import { MessageFreshnessDetector } from '@/lib/messageFreshness';
import { useConfigStore } from '@/stores/useConfigStore';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSelectionStore } from '@/sync/selection-store';
import { useDeviceInfo } from '@/lib/device';
import { cn } from '@/lib/utils';
import { useChatSurfaceMode } from './useChatSurfaceMode';

import MessageBody from './message/MessageBody';
import type { StreamPhase, ToolPopupContent } from './message/types';
import { deriveMessageRole } from './message/messageRole';
import { filterVisibleParts, normalizeParts } from './message/partUtils';
import { normalizeUserDisplayParts } from './message/normalizeUserDisplayParts';
import { hasVisibleUserMessageContent, isHiddenUserMessage } from './message/hiddenUserMessage';
import { flattenAssistantTextParts, flattenUserTextParts } from '@/lib/messages/messageText';
import { assistantErrorNotice } from '@/lib/messages/assistantError';
import { getProviderModelDisplayName } from '@/lib/modelDisplay';
import { lazyWithChunkRecovery } from '@/lib/chunkLoadRecovery';
import type { TurnGroupingContext } from './lib/turns/types';
import { copyMarkdownToClipboard, copyTextToClipboard } from '@/lib/clipboard';
import { FadeInOnReveal } from './message/FadeInOnReveal';
import { streamPerfCount } from '@/stores/utils/streamDebug';
import { areOptionalRenderRelevantMessagesEqual, areRenderRelevantMessagesEqual, areRelevantTurnGroupingContextsEqual } from './message/renderCompare';
import { toast } from 'sonner';
import { useCopyMessageLink } from './message/useCopyMessageLink';
import { useI18n } from '@/lib/i18n';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { getContextObligatoryMessages } from '@/lib/contextObligatoryMessages';
import { setContextObligatoryMessage } from '@/sync/session-actions';
import { MessageEditContext, useChatColumnActions } from './chatColumnSession';
import { getFullText } from './lib/messagePreview';
import { readContextPart } from '@/lib/messages/contextParts';
import { MessageSelectionMark } from './messageSelection/MessageSelectionMark';
import { MESSAGE_SELECT_UNIT_ATTRIBUTE } from './messageSelection/useMessageSelectionClicks';
import { useMessageSelectionEntry } from './messageSelection/useMessageSelectionEntry';
import { RevertMessageDialog } from './message/body/RevertMessageDialog';
import { useUserRevertAction } from './message/body/useUserRevertAction';

const ToolOutputDialog = lazyWithChunkRecovery(() => import('./message/ToolOutputDialog'));

const EXPANDED_TOOLS_CACHE_MAX = 4000;
const expandedToolsStateCache = new Map<string, Set<string>>();

const readExpandedToolsCache = (messageId: string): Set<string> => {
    const cached = expandedToolsStateCache.get(messageId);
    return cached ? new Set(cached) : new Set();
};

const writeExpandedToolsCache = (messageId: string, value: Set<string>): void => {
    if (expandedToolsStateCache.size >= EXPANDED_TOOLS_CACHE_MAX && !expandedToolsStateCache.has(messageId)) {
        const oldest = expandedToolsStateCache.keys().next().value;
        if (typeof oldest === 'string') {
            expandedToolsStateCache.delete(oldest);
        }
    }
    expandedToolsStateCache.set(messageId, new Set(value));
};

function useStickyDisplayValue<T>(value: T | null | undefined): T | null | undefined {
    const [stickyValue, setStickyValue] = React.useState<T | null | undefined>(value);

    React.useEffect(() => {
        if (value !== undefined && value !== null) {
            setStickyValue(value);
        }
    }, [value]);

    return value ?? stickyValue;
}

const copyAssistantText = async (text: string) => {
    const { renderMarkdownForExport } = await import('./markdown/renderMarkdownForExport');
    const root = await renderMarkdownForExport(text, { purpose: 'copy' });
    const plainText = useUIStore.getState().copyMessagesAsPlainText
        ? (await import('./markdown/selectionMarkdown')).serializeRenderedMarkdown(root, 'plain')
        : undefined;
    return copyMarkdownToClipboard(text, root.innerHTML, { plainText });
};

const getMessageInfoProp = (info: unknown, key: string): unknown => {
    if (typeof info === 'object' && info !== null) {
        return (info as Record<string, unknown>)[key];
    }
    return undefined;
};

interface ChatMessageProps {
    message: {
        info: Message;
        parts: Part[];
    };
    nextMessage?: {
        info: Message;
        parts: Part[];
    };
    scrollToBottom?: () => void;
    turnGroupingContext?: TurnGroupingContext;
    assistantHeaderMessageId?: string;
    isInActiveTurn?: boolean;
    activeStreamingPhase?: StreamPhase | null;
    animateUserOnMount?: boolean;
    onUserAnimationConsumed?: (messageId: string) => void;
}

const ChatMessage: React.FC<ChatMessageProps> = ({
    message,
    nextMessage,
    turnGroupingContext,
    assistantHeaderMessageId,
    isInActiveTurn = false,
    activeStreamingPhase = null,
    animateUserOnMount = false,
    onUserAnimationConsumed,
}) => {
    const { t } = useI18n();
    const { isMobile, isTablet, hasTouchInput } = useDeviceInfo();
    const alwaysShowMessageActions = isMobile || isTablet;
    const messageContainerRef = React.useRef<HTMLDivElement | null>(null);
    const slice = React.useContext(MessageSliceContext);
    const sliceName = slice?.from ? `${slice.from.partId}:${slice.from.offset}` : undefined;

    const getSessionModelSelection = useSelectionStore((s) => s.getSessionModelSelection);

    streamPerfCount('ui.chat_message.render');
    if (isInActiveTurn) {
        streamPerfCount('ui.chat_message.render.streaming');
    }

    const providers = useConfigStore((state) => state.providers);
    const showReasoningTraces = useUIStore((state) => state.showReasoningTraces);

    const [copiedCode, setCopiedCode] = React.useState<string | null>(null);
    const [copiedMessage, setCopiedMessage] = React.useState(false);
    const handleCopyLink = useCopyMessageLink(message.info.sessionID, message.info.id);
    const [expandedTools, setExpandedTools] = React.useState<Set<string>>(() => readExpandedToolsCache(message.info.id));
    const [popupContent, setPopupContent] = React.useState<ToolPopupContent>({
        open: false,
        title: '',
        content: '',
    });

    React.useEffect(() => {
        setExpandedTools(readExpandedToolsCache(message.info.id));
    }, [message.info.id]);



    const messageRole = React.useMemo(() => deriveMessageRole(message.info), [message.info]);
    const isUser = messageRole.isUser;
    const chatSurfaceMode = useChatSurfaceMode();
    const editMessage = React.useContext(MessageEditContext);
    const handleEditMessage = React.useCallback(() => {
        editMessage.start({
            sessionId: message.info.sessionID,
            messageId: message.info.id,
            entryId: message.info.entryID,
            text: getFullText(message.parts.filter((part) => !readContextPart(part))),
            parts: message.parts,
        });
    }, [editMessage, message]);

    const sessionId = message.info.sessionID;

    const normalizedParts = React.useMemo(() => {
        const safeParts = normalizeParts(message.parts);
        return isUser ? normalizeUserDisplayParts(safeParts) : safeParts;
    }, [isUser, message.parts]);

    const messageProviderID = message.info.role === 'assistant' ? message.info.providerID : null;
    const messageModelID = message.info.role === 'assistant' ? message.info.modelID : null;

    const contextModelSelection = React.useMemo(() => {
        if (isUser || !sessionId) return null;

        const sessionSelection = getSessionModelSelection(sessionId);
        if (sessionSelection?.providerId && sessionSelection?.modelId) {
            return sessionSelection;
        }

        return null;
    }, [isUser, sessionId, getSessionModelSelection]);

    const providerID = React.useMemo(() => {
        if (isUser) return null;
        return messageProviderID?.trim() || contextModelSelection?.providerId || null;
    }, [isUser, messageProviderID, contextModelSelection]);

    const modelID = React.useMemo(() => {
        if (isUser) return null;
        return messageModelID?.trim() || contextModelSelection?.modelId || null;
    }, [isUser, messageModelID, contextModelSelection]);

    const modelName = React.useMemo(() => {
        if (isUser) return undefined;

        const provider = providerID && providers.length > 0
            ? providers.find((p) => p.id === providerID)
            : undefined;
        return getProviderModelDisplayName(provider, modelID) || undefined;
    }, [isUser, providerID, modelID, providers]);

    const modelHasVariants = React.useMemo(() => {
        if (isUser) return false;
        if (!providerID || !modelID) return false;

        const model = findCatalogModel(providers.find((provider) => provider.id === providerID)?.models, modelID);
        return modelVariantNames(model).length > 0;
    }, [isUser, modelID, providerID, providers]);

    const displayProviderIDValue = useStickyDisplayValue<string>(providerID ?? undefined);
    const displayModelName = useStickyDisplayValue<string>(modelName);

    const headerProviderID = displayProviderIDValue ?? null;
    const headerModelName = displayModelName ?? undefined;

    const messageCompletedAt = React.useMemo(() => {
        const timeInfo = message.info.time as { completed?: number } | undefined;
        return typeof timeInfo?.completed === 'number' ? timeInfo.completed : null;
    }, [message.info.time]);

    const messageCreatedAt = React.useMemo(() => {
        const timeInfo = message.info.time as { created?: number } | undefined;
        return typeof timeInfo?.created === 'number' ? timeInfo.created : null;
    }, [message.info.time]);
    const { focusInput: focusColumnInput, pinned } = useChatColumnActions();
    const canRevertFromHere = isUser
        && message.info.role === 'user'
        && chatSurfaceMode !== 'peek'
        && editMessage.enabled
        && Boolean(sessionId);
    const {
        isRevertDialogOpen,
        isRevertDialogMounted,
        isReverting,
        setIsRevertDialogOpen,
        handleOpenRevertDialog,
        handleConfirmRevert,
    } = useUserRevertAction({
        sessionId,
        messageId: message.info.id,
        entryId: message.info.entryID,
        enabled: canRevertFromHere,
        pinned,
        isMobile,
        focusInput: focusColumnInput,
    });
    const isPinnedIntoContext = useGlobalSessionsStore((state) => {
        const session = state.entityById.get(sessionId);
        return getContextObligatoryMessages(session).some((entry) => entry.id === message.info.id);
    });
    const [pinPending, setPinPending] = React.useState(false);
    const handleToggleContextPin = React.useCallback(async () => {
        if (!sessionId || !messageCreatedAt || pinPending) return;
        setPinPending(true);
        try {
            const directory = useSessionUIStore.getState().getDirectoryForSession(sessionId);
            await setContextObligatoryMessage(sessionId, directory, {
                id: message.info.id,
                createdAt: messageCreatedAt,
                role: isUser ? 'user' : 'assistant',
            }, !isPinnedIntoContext);
            requestAnimationFrame(focusColumnInput);
        } catch (error) {
            console.error('[chat-message] failed to update context pin', error);
            toast.error(t('chat.messageBody.actions.contextPinFailed'));
        } finally {
            setPinPending(false);
        }
    }, [focusColumnInput, isPinnedIntoContext, isUser, message.info.id, messageCreatedAt, pinPending, sessionId, t]);

    const isMessageCompleted = React.useMemo(() => {
        if (isUser) return true;
        return Boolean(messageCompletedAt && messageCompletedAt > 0);
    }, [isUser, messageCompletedAt]);

    const messageFinish = React.useMemo(() => {
        const finish = (message.info as { finish?: string }).finish;
        return typeof finish === 'string' ? finish : undefined;
    }, [message.info]);

    const visibleParts = React.useMemo(
        () =>
            filterVisibleParts(normalizedParts, {
                includeReasoning: showReasoningTraces,
            }),
        [normalizedParts, showReasoningTraces]
    );

    const promptOrigin = React.useMemo(() => readPromptOrigin(message.info), [message.info]);

    const shouldHideUserMessage = isUser && !hasVisibleUserMessageContent(visibleParts, Boolean(promptOrigin));

    const shouldAnimateMessage = React.useMemo(() => {
        if (isUser) return false;
        const freshnessDetector = MessageFreshnessDetector.getInstance();
        return freshnessDetector.shouldAnimateMessage(message.info, message.info.sessionID);
    }, [message.info, isUser]);

    const [hasStartedStreamingHeader, setHasStartedStreamingHeader] = React.useState(false);

    const nextRole = React.useMemo(() => {
        if (!nextMessage) return null;
        return deriveMessageRole(nextMessage.info);
    }, [nextMessage]);

    const hasTurnGrouping = Boolean(turnGroupingContext);
    const isLastAssistantInTurn = turnGroupingContext?.isLastAssistantInTurn ?? false;

    const nextIsHiddenUserMessage = React.useMemo(
        () => !isUser && isHiddenUserMessage(nextMessage),
        [isUser, nextMessage]
    );

    const isFollowedByAssistant = React.useMemo(() => {
        if (isUser) return false;
        if (hasTurnGrouping) {
            return !isLastAssistantInTurn;
        }
        if (!nextRole) return false;
        return !nextRole.isUser && nextRole.role === 'assistant';
    }, [hasTurnGrouping, isLastAssistantInTurn, isUser, nextRole]);

    const streamPhase: StreamPhase = React.useMemo(() => {
        if (isMessageCompleted) {
            return 'completed';
        }
        if (isInActiveTurn) {
            return activeStreamingPhase ?? 'streaming';
        }
        return 'completed';
    }, [activeStreamingPhase, isInActiveTurn, isMessageCompleted]);

    React.useEffect(() => {
        if (!isUser || !animateUserOnMount) {
            return;
        }
        onUserAnimationConsumed?.(message.info.id);
    }, [animateUserOnMount, isUser, message.info.id, onUserAnimationConsumed]);

    React.useEffect(() => {
        setHasStartedStreamingHeader(false);
    }, [message.info.id]);

    React.useEffect(() => {
        const headerMessageId = assistantHeaderMessageId ?? turnGroupingContext?.headerMessageId;
        if (isUser || !headerMessageId || headerMessageId !== message.info.id) {
            return;
        }

        const isCurrentlyStreaming = streamPhase === 'streaming' || streamPhase === 'cooldown';
        if (isCurrentlyStreaming) {
            setHasStartedStreamingHeader(true);
        }
    }, [assistantHeaderMessageId, isUser, message.info.id, streamPhase, turnGroupingContext?.headerMessageId]);

    const shouldShowHeader = React.useMemo(() => {
        if (isUser) return true;

        const headerMessageId = assistantHeaderMessageId ?? turnGroupingContext?.headerMessageId;
        if (headerMessageId) {
            const isFirstAssistantInTurn = message.info.id === headerMessageId;

            if (isFirstAssistantInTurn) {
                if (streamPhase === 'completed') {
                    return true;
                }

                const isCurrentlyStreaming = streamPhase === 'streaming' || streamPhase === 'cooldown';
                return hasStartedStreamingHeader || isCurrentlyStreaming;
            }

            return false;
        }

        return true;
    }, [assistantHeaderMessageId, hasStartedStreamingHeader, isUser, turnGroupingContext, streamPhase, message.info.id]);

    const handleCopyCode = React.useCallback((code: string) => {
        void copyTextToClipboard(code).then((result) => {
            if (!result.ok) {
                return;
            }
            setCopiedCode(code);
            setTimeout(() => setCopiedCode(null), 2000);
        });
    }, []);

    const headerVariantRaw = !isUser
        ? ((message.info.role === 'assistant' ? message.info.variant?.trim() : undefined) || turnGroupingContext?.assistantVariant)
        : undefined;

    const headerVariant = !isUser && modelHasVariants ? (headerVariantRaw ?? 'Default') : undefined;


    const assistantError = React.useMemo(() => {
        if (isUser) {
            return undefined;
        }
        if (isFollowedByAssistant) {
            return undefined;
        }
        return assistantErrorNotice(message.info);
    }, [isFollowedByAssistant, isUser, message.info]);

    const assistantErrorText = assistantError?.text;
    const assistantErrorResponseBody = assistantErrorText && message.info.role === 'assistant'
        ? message.info.error?.response?.body.trim() || undefined
        : undefined;

    const messageTextContent = React.useMemo(() => {
        if (isUser) {
            return flattenUserTextParts(visibleParts);
        }

        const assistantText = flattenAssistantTextParts(visibleParts);
        if (assistantText.trim().length > 0) {
            return assistantText;
        }

        if (assistantErrorText && assistantErrorText.trim().length > 0) {
            return assistantErrorText;
        }

        return assistantText;
    }, [assistantErrorText, visibleParts, isUser]);

    const hasTextContent = messageTextContent.length > 0;

    const earlierAssistantText = isUser ? undefined : turnGroupingContext?.earlierAssistantText;

    const handleCopyMessage = React.useCallback(async () => {
        let result;
        if (isUser) {
            result = await copyTextToClipboard(messageTextContent);
        } else {
            result = await copyAssistantText(messageTextContent);
        }
        if (!result.ok) {
            return false;
        }
        if (isUser) {
            setCopiedMessage(true);
            setTimeout(() => setCopiedMessage(false), 2000);
        }
        return true;
    }, [isUser, messageTextContent]);

    const handleCopyTurn = React.useCallback(async () => {
        const turnText = [...(earlierAssistantText ?? []), messageTextContent].filter((text) => text.length > 0).join('\n\n');
        const result = await copyAssistantText(turnText);
        return result.ok;
    }, [earlierAssistantText, messageTextContent]);

    const { onSelectMessages, promptUnitKey } = useMessageSelectionEntry({
        sessionId, messageId: message.info.id, isUser, turnId: turnGroupingContext?.turnId, hasTextContent,
    });

    const handleToggleTool = React.useCallback((toolId: string) => {
        setExpandedTools((prev) => {
            const next = new Set(prev);
            if (next.has(toolId)) {
                next.delete(toolId);
            } else {
                next.add(toolId);
            }
            writeExpandedToolsCache(message.info.id, next);
            return next;
        });
    }, [message.info.id]);

    const hasEverStreamedRef = React.useRef(false);

    React.useEffect(() => {
        hasEverStreamedRef.current = false;
    }, [message.info.id]);

    const handleShowPopup = setPopupContent;

    const handlePopupChange = React.useCallback((open: boolean) => {
        setPopupContent((prev) => ({ ...prev, open }));
    }, []);

    const isAnimationSettled = Boolean(getMessageInfoProp(message.info, 'animationSettled'));
    const isStreamingPhase = streamPhase === 'streaming' || streamPhase === 'cooldown';

    if (isStreamingPhase) {
        hasEverStreamedRef.current = true;
    }

    const allowAnimation = shouldAnimateMessage && !isAnimationSettled && !isStreamingPhase && !hasEverStreamedRef.current;

    if (shouldHideUserMessage) {
        return null;
    }

    const userMessageRadius = 'var(--radius-lg)';

    return (
        <>
            <div
                className={cn(
                    'group w-full',
                    isUser ? (isMobile ? 'pt-2' : 'pt-4') : 'pt-0',
                    isUser || hasTurnGrouping || isFollowedByAssistant || nextIsHiddenUserMessage ? 'pb-0' : 'pb-2'
                )}
                id={sliceName ? undefined : `message-${message.info.id}`}
                data-message-id={message.info.id}
                data-entry-id={message.info.entryID ?? undefined}
                data-message-slice={sliceName}
                data-message-continues={slice?.to && !slice.endsMessage ? '' : undefined}
                data-message-row={slice ? `${slice.index}/${slice.count}` : undefined}
                ref={messageContainerRef}
            >
                <div className="chat-message-column relative">
                    {isUser ? (
                        visibleParts.length === 0 && !promptOrigin ? null : (
                            <FadeInOnReveal
                                forceAnimation
                                skipAnimation={!animateUserOnMount}
                                ignoreContextDisabled
                                respectReducedMotion
                            >
                                <div
                                    className={cn('relative flex flex-col items-end', !isMobile ? 'group/user-shell in-data-[turn-sticky-header]:pb-3' : undefined)}
                                    {...(promptUnitKey ? { [MESSAGE_SELECT_UNIT_ATTRIBUTE]: promptUnitKey } : {})}
                                >
                                    <MessageSelectionMark sessionId={sessionId} unitKey={promptUnitKey} kind="prompt" />
                                    <div className={cn('max-w-full sm:max-w-[92%]', chatSurfaceMode === 'peek' ? 'pb-3' : undefined)}>
                                        <div
                                            style={{
                                                backgroundColor: 'var(--chat-user-message-bg)',
                                                borderRadius: userMessageRadius,
                                            }}
                                            className="px-4 py-2.5 shadow-none border border-edge-muted"
                                            data-user-message-bubble=""
                                        >
                                            <MessageBody
                                                messageId={message.info.id}
                                                parts={visibleParts}
                                                isUser={isUser}
                                                isMessageCompleted={isMessageCompleted}
                                                messageFinish={messageFinish}
                                                messageCreatedAt={messageCreatedAt ?? undefined}
                                                 isMobile={isMobile}
                                                 alwaysShowActions={alwaysShowMessageActions}
                                                 hasTouchInput={hasTouchInput}
                                                copiedCode={copiedCode}
                                                onCopyCode={handleCopyCode}
                                                expandedTools={expandedTools}
                                                onToggleTool={handleToggleTool}
                                                onShowPopup={handleShowPopup}
                                                streamPhase={streamPhase}
                                                allowAnimation={allowAnimation}
                                                shouldShowHeader={false}
                                                hasTextContent={hasTextContent}
                                                onCopyMessage={handleCopyMessage}
                                                onCopyLink={handleCopyLink}
                                                copiedMessage={copiedMessage}
                                                onSelectMessages={onSelectMessages}
                                                showReasoningTraces={showReasoningTraces}
                                                contextPinned={isPinnedIntoContext}
                                                contextPinPending={pinPending}
                                                onToggleContextPin={messageCreatedAt ? handleToggleContextPin : undefined}
                                                errorMessage={assistantErrorText}
                                                errorResponseBody={assistantErrorResponseBody}
                                                promptOrigin={promptOrigin}
                                            />
                                        </div>
                                    </div>
                                    <MessageBody
                                        messageId={message.info.id}
                                        parts={visibleParts}
                                        isUser={isUser}
                                        isMessageCompleted={isMessageCompleted}
                                        messageFinish={messageFinish}
                                        messageCreatedAt={messageCreatedAt ?? undefined}
                                        isMobile={isMobile}
                                        alwaysShowActions={alwaysShowMessageActions}
                                        hasTouchInput={hasTouchInput}
                                        copiedCode={copiedCode}
                                        onCopyCode={handleCopyCode}
                                        expandedTools={expandedTools}
                                        onToggleTool={handleToggleTool}
                                        onShowPopup={handleShowPopup}
                                        streamPhase={streamPhase}
                                        allowAnimation={allowAnimation}
                                        shouldShowHeader={false}
                                        hasTextContent={hasTextContent}
                                        onCopyMessage={handleCopyMessage}
                                        onEditMessage={message.info.role === 'user' && chatSurfaceMode !== 'peek' && editMessage.enabled ? handleEditMessage : undefined}
                                        onRevertMessage={canRevertFromHere ? handleOpenRevertDialog : undefined}
                                        onCopyLink={handleCopyLink}
                                        copiedMessage={copiedMessage}
                                        onSelectMessages={onSelectMessages}
                                        showReasoningTraces={showReasoningTraces}
                                        contextPinned={isPinnedIntoContext}
                                        contextPinPending={pinPending}
                                        onToggleContextPin={messageCreatedAt ? handleToggleContextPin : undefined}
                                        errorMessage={assistantErrorText}
                                        errorResponseBody={assistantErrorResponseBody}
                                        userMessagePart="actions"
                                    />
                                </div>
                            </FadeInOnReveal>
                        )
                    ) : (
                        <div className="relative">
                            <MessageBody
                                sessionId={message.info.sessionID}
                                entryId={message.info.entryID}
                                messageId={message.info.id}
                                parts={visibleParts}
                                messageParts={message.parts}
                                isUser={isUser}
                                isMessageCompleted={isMessageCompleted}
                                messageFinish={messageFinish}
                                messageCompletedAt={messageCompletedAt ?? undefined}
                                messageCreatedAt={messageCreatedAt ?? undefined}
                                contextPinned={isPinnedIntoContext}
                                contextPinPending={pinPending}
                                onToggleContextPin={messageCreatedAt ? handleToggleContextPin : undefined}
                                 isMobile={isMobile}
                                 alwaysShowActions={alwaysShowMessageActions}
                                 hasTouchInput={hasTouchInput}
                                copiedCode={copiedCode}
                                onCopyCode={handleCopyCode}
                                expandedTools={expandedTools}
                                onToggleTool={handleToggleTool}
                                onShowPopup={handleShowPopup}
                                streamPhase={streamPhase}
                                allowAnimation={allowAnimation}
                                shouldShowHeader={shouldShowHeader}
                                hasTextContent={hasTextContent}
                                onCopyMessage={handleCopyMessage}
                                onCopyTurn={earlierAssistantText ? handleCopyTurn : undefined}
                                onCopyLink={handleCopyLink}
                                copiedMessage={copiedMessage}
                                showReasoningTraces={showReasoningTraces}
                                turnGroupingContext={turnGroupingContext}
                                errorMessage={assistantErrorText}
                                errorResponseBody={assistantErrorResponseBody}
                                footerProviderID={headerProviderID}
                                footerModelName={headerModelName}
                                footerVariant={headerVariant}
                                onSelectMessages={onSelectMessages}
                            />

                        </div>
                    )}
                </div>
            </div>
            <React.Suspense fallback={null}>
                <ToolOutputDialog
                    popup={popupContent}
                    onOpenChange={handlePopupChange}
                    isMobile={isMobile}
                />
            </React.Suspense>
            {isRevertDialogMounted ? (
                <RevertMessageDialog
                    open={isRevertDialogOpen}
                    onOpenChange={setIsRevertDialogOpen}
                    previewText={messageTextContent}
                    submitting={isReverting}
                    onConfirm={handleConfirmRevert}
                />
            ) : null}
        </>
    );
};

export default React.memo(ChatMessage, (prev, next) => {
    return areRenderRelevantMessagesEqual(
        { info: prev.message.info, parts: prev.message.parts },
        { info: next.message.info, parts: next.message.parts }
    )
        && areOptionalRenderRelevantMessagesEqual(
            prev.nextMessage ? { info: prev.nextMessage.info, parts: prev.nextMessage.parts } : undefined,
            next.nextMessage ? { info: next.nextMessage.info, parts: next.nextMessage.parts } : undefined
        )
        && prev.isInActiveTurn === next.isInActiveTurn
        && prev.activeStreamingPhase === next.activeStreamingPhase
        && prev.assistantHeaderMessageId === next.assistantHeaderMessageId
        && prev.animateUserOnMount === next.animateUserOnMount
        && prev.onUserAnimationConsumed === next.onUserAnimationConsumed
        && areRelevantTurnGroupingContextsEqual(
            prev.turnGroupingContext,
            next.turnGroupingContext,
            prev.message.info.id,
            deriveMessageRole(prev.message.info).isUser
        );
});
