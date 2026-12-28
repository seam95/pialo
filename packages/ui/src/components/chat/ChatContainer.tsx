import React from 'react';
import { createPortal } from 'react-dom';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSession } from '@/sync/sync-context';
import { getLeadDigest, isActiveLeadSession } from '@/lib/sessionLead';
import { LeadDigestRow } from '@/components/chat/column/LeadDigestRow';
import { useGlobalSyncStore } from '@/sync/global-sync-store';
import ChatEmptyState from './ChatEmptyState';
import { type MessageListHandle } from './MessageList';
import { useScrollShadow } from '@/components/ui/useScrollShadow';
import { useMobileCommentComposerOwner } from './composer/comment/MobileCommentComposerContext';
import { ChatQuoteHighlightLayer } from './message/ChatQuoteHighlightLayer';
import { useDeviceInfo } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { useKeybind } from '@/hooks/useKeybind';
import { isForeignEditableFocus } from '@/components/views/diffFind/findShortcutClaim';
import { useChatSearch } from '@/hooks/useChatSearch';
import { ChatSearchBar } from './search/ChatSearchBar';
import { revealSearchMatchInMessage } from './search/scrollSearchMatch';
import { WorkStatusPanel } from './work-status/WorkStatusPanel';
import { TimelineDialog } from './TimelineDialog';
import { ExtUiPromptDialog } from './ExtUiPromptDialog';
import { FormDockModeContext, resolveFormDockMode, resolveFormsInChat } from './formsInChat';
import { ChatColumnProviders } from './column/ChatColumnProviders';
import { ExternalTranscriptView, type ExternalTranscript } from './column/ExternalTranscriptView';
import { ChatViewport } from './column/ChatViewport';
import { ComposerSlot } from './column/ComposerSlot';
import { ReturnToParentButton } from './column/ReturnToParentButton';
import { resolveSessionPlaceholder } from './column/sessionPlaceholder';
import { useAutoOpenDraft, useChatColumnSelection } from './column/useChatColumnSelection';
import { useChatColumnScope } from './column/useChatColumnScope';
import { useChatColumnControls } from './column/useChatColumnControls';
import { useColumnAutoReadAloud } from './column/useColumnAutoReadAloud';
import { useColumnHistory } from './column/useColumnHistory';
import { useColumnMessages } from './column/useColumnMessages';
import { useColumnPromptReadOnly } from './column/useColumnPromptReadOnly';
import { useColumnQuoteNavigation } from './column/useColumnQuoteNavigation';
import { useColumnSessionActivity, useRetryOverlay } from './column/useColumnSessionActivity';
import { useColumnSessionLoad } from './column/useColumnSessionLoad';
import { useColumnTimelineScroll } from './column/useColumnTimelineScroll';
import { useCompletionAck } from '@/sync/use-completion-ack';
import { useColumnTurnNavigation } from './column/useColumnTurnNavigation';
import { useComposerPresentation } from './column/useComposerPresentation';
import { useStatusOverlayHeight } from './column/useStatusOverlayHeight';
import { usePiCatalog } from '@/hooks/usePiCatalog';
import { filterBtwTailMessages } from '@/lib/btw';
import { ProjectTrustBanner } from '@/components/sections/projects/ProjectTrustBanner';
import { SubsessionPendingTaskBanner } from './column/SubsessionPendingTaskBanner';
import { useWorkStatusPlacement } from './column/useWorkStatusPlacement';
import { ConversationProvider } from '@/components/dictation/ConversationProvider';
import { ActiveConversationBridge } from './column/BackgroundConversation';
import { clampChatLineHeight, getChatLineHeightStyle } from '@/lib/typography';

type ChatContainerProps = {
    active?: boolean;
    autoOpenDraft?: boolean;
    readOnly?: boolean;
    pinnedSession?: { sessionId: string; directory: string | null };
    externalTranscript?: ExternalTranscript;
    btwBoundaryMessageID?: string | null;
};

const SessionChatContainer: React.FC<Omit<ChatContainerProps, 'externalTranscript'>> = ({
    active = true,
    autoOpenDraft: autoOpenDraftProp = true,
    readOnly = false,
    pinnedSession,
    btwBoundaryMessageID,
}) => {
    const { t } = useI18n();
    const {
        pinned,
        autoOpenDraft,
        pinnedOrigin,
        setPinnedSelection,
        liveSessionId,
        materializedDraftSessionId,
        currentSessionId,
        currentSessionDirectory,
    } = useChatColumnSelection({ pinnedSession, autoOpenDraft: autoOpenDraftProp });

    const clearMaterializedDraftSession = useSessionUIStore((s) => s.clearMaterializedDraftSession);
    const newSessionDraft = useSessionUIStore((s) => s.newSessionDraft);

    const {
        sync,
        effectiveSessionDirectory,
        messageLoader,
        currentSessionKey,
        revealGate,
        chatColumnSession,
        ensureSessionRenderable,
        loadMoreMessages,
    } = useChatColumnScope({ pinned, currentSessionId, currentSessionDirectory });
    const mobileCommentComposer = useMobileCommentComposerOwner();

    const isExpandedInput = useUIStore((state) => (pinned ? false : state.isExpandedInput));
    const stickyUserHeader = useUIStore((state) => state.stickyUserHeader);
    const questionsInChat = useUIStore((state) => state.questionsInChat);
    const chatLineHeight = useUIStore((state) => state.chatLineHeight);
    const chatLineHeightStyle = React.useMemo(
        () => getChatLineHeightStyle(chatLineHeight),
        [chatLineHeight],
    );
    const { columnRootRef, columnActions, isTimelineDialogOpen, setTimelineDialogOpen } = useChatColumnControls({
        pinned,
        setPinnedSelection,
    });

    const {
        streamingMessageId,
        activeStreamingPhase,
        hasRenderableSessionSnapshot,
        sessionMessages,
        sessionMessageLoadState,
        historyMeta,
    } = useColumnMessages({ active, currentSessionId, currentSessionKey, effectiveSessionDirectory });
    const visibleSessionMessages = React.useMemo(
        () => (btwBoundaryMessageID ? filterBtwTailMessages(sessionMessages, btwBoundaryMessageID) : sessionMessages),
        [btwBoundaryMessageID, sessionMessages],
    );
    const { sessionStatusForCurrent, sessionPermissions, sessionIsWorking, sessionTurnActive } = useColumnSessionActivity({
        active,
        currentSessionId,
        effectiveSessionDirectory,
        sessionMessages: visibleSessionMessages,
        sync,
    });
    useColumnAutoReadAloud({
        pinned,
        currentSessionKey,
        ready: hasRenderableSessionSnapshot && sessionMessageLoadState.status === 'ready',
        sessionIsWorking,
        sessionStatusType: sessionStatusForCurrent.type,
        sessionMessages: visibleSessionMessages,
        olderCompletedReplyIds: sessionMessageLoadState.olderCompletedReplyIds,
    });
    const retryOverlay = useRetryOverlay(currentSessionId, sessionStatusForCurrent);

    const { isMobile } = useDeviceInfo();
    const draftOpen = !pinned && Boolean(newSessionDraft?.open);
    const sessionStarted = Boolean(currentSessionId) && !draftOpen;
    const initError = useGlobalSyncStore((s) => s.error);
    const isDesktopExpandedInput = isExpandedInput;
    const useCompactDraftLayout = isMobile;
    const {
        attachColumnRoot,
        isManagedChatContext,
        workStatusPanelMountable,
        showWorkStatusPanel,
        workStatusHost,
        workStatusOverlayHost,
        workStatusOverlayMountable,
        showWorkStatusOverlay,
        workStatusMeasured,
        workStatusReserved,
        workStatusRoomyBesidePanel,
    } = useWorkStatusPlacement({
        pinned,
        isMobile,
        sessionStarted,
        effectiveSessionDirectory,
        columnRootRef,
    });
    const messageListRef = React.useRef<MessageListHandle | null>(null);

    const hideReturnToParent = pinned && currentSessionId === pinnedOrigin?.sessionId;
    const { promptReadOnly, messageSelectionActive } = useColumnPromptReadOnly({
        currentSessionId,
        effectiveSessionDirectory,
        readOnly,
    });
    useAutoOpenDraft({ autoOpenDraft, liveSessionId, draftOpen });

    const { composerOverlayHeight, onStatusOverlayNode } = useStatusOverlayHeight();
    const {
        scrollRef,
        scrollNode,
        registerList,
        captureOutgoingPosition,
        onIsAtEndChange,
        onListMetricsChange,
        onManualNavigation,
        restoreSnapshot,
        onTimelineDataChange,
        goToBottom,
        scrollToBottomOnSend,
        isPinned,
        isFollowingProgrammatically,
        showScrollButton,
        userOwnsScroll,
        nearContentStart,
        activeTurnChangeRef,
        loadHistoryUntilMessageRef,
        currentSessionKeyRef,
        checkLinkedMessage,
        handleLinkedMessageMissing,
    } = useColumnTimelineScroll({
        pinned,
        currentSessionId,
        currentSessionKey,
        effectiveSessionDirectory,
        composerOverlayHeight,
        messageListRef,
        sessionIsWorking,
        revealGate,
    });
    useCompletionAck(active ? currentSessionId : null, active && isPinned);
    const chatRootRef = React.useRef<HTMLDivElement | null>(null);
    const {
        timelineController,
        controllerLoadHistoryUntilMessage,
        resumeToLatestInstant,
        showLoadOlderButton,
        handleLoadOlderClick,
    } = useColumnHistory({
        active,
        currentSessionId,
        currentSessionKey,
        effectiveSessionDirectory,
        messageLoader,
        sessionMessages: visibleSessionMessages,
        historyMeta,
        sessionIsWorking,
        scrollRef,
        scrollNode,
        messageListRef,
        loadMoreMessages,
        goToBottom,
        onManualNavigation,
        isPinned,
        showScrollButton,
        nearContentStart,
        activeTurnChangeRef,
        loadHistoryUntilMessageRef,
    });
    const {
        chatQuoteHighlights,
        loadQuoteSource,
        scrollToQuoteSource,
    } = useColumnQuoteNavigation({
        currentSessionKey,
        currentSessionKeyRef,
        messageListRef,
        onManualNavigation,
        controllerLoadHistoryUntilMessage,
        scrollToTimelineMessage: timelineController.scrollToMessage,
        checkLinkedMessage,
        handleLinkedMessageMissing,
    });
    const {
        navigation,
        handlePromptNavigatorSelect,
        canLoadEarlierPrompts,
        showPromptNavigator,
        promptTurnIds,
        promptPreviewsByTurnId,
        promptTimesByTurnId,
        railActiveTurnId,
    } = useColumnTurnNavigation({
        pinned,
        isMobile,
        isDesktopExpandedInput,
        currentSessionId,
        timelineController,
        scrollRef,
    });
    const { authSessionExpired, isSessionHydrating, retrySessionLoad } = useColumnSessionLoad({
        active,
        currentSessionId,
        effectiveSessionDirectory,
        sync,
        ensureSessionRenderable,
        currentSessionKey,
        onManualNavigation,
        restoreSnapshot,
        hasRenderableSessionSnapshot,
        loadStatus: sessionMessageLoadState.status,
    });
    const chatSearchQueryRef = React.useRef('');
    const chatSearchNavSeqRef = React.useRef(0);
    const chatSearchScrollNodeRef = React.useRef<HTMLDivElement | null>(null);
    chatSearchScrollNodeRef.current = scrollNode;
    const chatSearch = useChatSearch({
        sessionId: currentSessionId,
        directory: effectiveSessionDirectory,
        onNavigate: async (hit) => {
            if (hit.target.kind !== 'session') return false;
            const seq = ++chatSearchNavSeqRef.current;
            await Promise.resolve(controllerLoadHistoryUntilMessage(hit.target.entryId, { maxBatches: 20 })).catch(() => false);
            const scrolled = await Promise.resolve(timelineController.scrollToMessage(hit.target.entryId)).catch(() => false);
            if (scrolled && typeof requestAnimationFrame !== 'undefined') {
                requestAnimationFrame(() => {
                    if (seq !== chatSearchNavSeqRef.current) return;
                    const node = chatSearchScrollNodeRef.current;
                    const query = chatSearchQueryRef.current;
                    if (node && query) revealSearchMatchInMessage(node, hit.target.entryId, query);
                });
            }
            return scrolled;
        },
    });
    chatSearchQueryRef.current = chatSearch.state.query;
    const [chatSearchFocusNonce, setChatSearchFocusNonce] = React.useState(0);
    useKeybind('find_in_file', (event) => {
        if (!active || event.defaultPrevented) return false;
        if (isForeignEditableFocus(document.activeElement, chatRootRef.current)) return false;
        if (event.target instanceof Element && event.target.closest('[data-find-surface]')) return false;
        chatSearch.open();
        setChatSearchFocusNonce((value) => value + 1);
        return true;
    });

    usePiCatalog(currentSessionId, effectiveSessionDirectory ?? null);
    const { attachComposerSlot, draftPresentationExiting, draftLayoutVisible, floatingComposer } = useComposerPresentation({
        currentSessionId,
        materializedDraftSessionId,
        draftOpen,
        isDesktopExpandedInput,
        useCompactDraftLayout,
        clearMaterializedDraftSession,
    });
    const scrollNodeRef = React.useMemo(() => ({ current: scrollNode }), [scrollNode]);
    const currentSession = useSession(currentSessionId, effectiveSessionDirectory);
    const subsessionLeadEnabled = useUIStore((state) => state.subsessionLeadEnabled);
    const showLeadDigest = isActiveLeadSession(currentSession) && subsessionLeadEnabled;
    useScrollShadow(scrollNodeRef, {
        observeMutations: false,
        hideTopShadow: isMobile && stickyUserHeader,
        hideBottomShadow: floatingComposer,
    });

    if (!currentSessionId && !draftOpen) {
        if (autoOpenDraft && !initError) {
            return <div className="flex h-full flex-col bg-background" />;
        }
        return (
            <div className="flex flex-col h-full bg-background">
                <ChatEmptyState />
            </div>
        );
    }

    const sessionPlaceholder = resolveSessionPlaceholder({
        t,
        draftOpen,
        draftPresentationExiting,
        useCompactDraftLayout,
        isDesktopExpandedInput,
        isSessionHydrating,
        messageCount: visibleSessionMessages.length,
        sessionIsWorking,
        loadStatus: sessionMessageLoadState.status,
        authSessionExpired,
        retrySessionLoad,
    });

    const formsInChat = resolveFormsInChat({
        questionsInChat,
        pinned,
        transcriptShown: sessionPlaceholder === undefined && !isDesktopExpandedInput,
    });


    const sessionSurface = (
        <div className="relative flex min-h-0 flex-1 flex-col">
        {showLeadDigest ? (
            <LeadDigestRow key={`${currentSessionId}:${currentSession?.metadata ? getLeadDigest(currentSession.metadata)?.updatedAt ?? 0 : 0}`} sessionId={currentSessionId ?? ''} directory={currentSession?.directory} metadata={currentSession?.metadata} />
        ) : null}
        <ChatViewport
            placeholder={sessionPlaceholder}
            currentSessionId={currentSessionId ?? ''}
            currentSessionKey={currentSessionKey ?? currentSessionId ?? ''}
            isDesktopExpandedInput={isDesktopExpandedInput}
            isMobile={isMobile}
            formsInChat={formsInChat}
            floatingComposer={floatingComposer}
            statusRowClearance={sessionIsWorking ? composerOverlayHeight : 0}
            directory={effectiveSessionDirectory}
            scrollRef={scrollRef}
            registerList={registerList}
            captureOutgoingPosition={captureOutgoingPosition}
            onIsAtEndChange={onIsAtEndChange}
            onListMetricsChange={onListMetricsChange}
            onTimelineDataChange={onTimelineDataChange}
            messageListRef={messageListRef}
            renderedMessages={timelineController.renderedMessages}
            isLoadingOlder={timelineController.isLoadingOlder}
            sessionIsWorking={sessionIsWorking}
            sessionTurnActive={sessionTurnActive}
            streamingMessageId={streamingMessageId}
            activeStreamingPhase={activeStreamingPhase}
            retryOverlay={retryOverlay}
            scrollToBottom={resumeToLatestInstant}
            onScrollbarDrag={onManualNavigation}
            endPinningReleased={userOwnsScroll}
            revealGate={revealGate}
            isProgrammaticFollowActive={isFollowingProgrammatically}
            showLoadOlderButton={showLoadOlderButton}
            onLoadOlder={handleLoadOlderClick}
            promptTurnIds={promptTurnIds}
            promptPreviewsByTurnId={promptPreviewsByTurnId}
            promptTimesByTurnId={promptTimesByTurnId}
            railActiveTurnId={railActiveTurnId}
            onSelectTurn={handlePromptNavigatorSelect}
            showPromptNavigator={showPromptNavigator}
            canLoadEarlierPrompts={canLoadEarlierPrompts}
            isLoadingOlderPrompts={timelineController.isLoadingOlder}
            onLoadEarlierPrompts={handleLoadOlderClick}
        />
        </div>
    );

    return (
        <div
            ref={attachColumnRoot}
            data-chat-column={pinned ? 'pinned' : 'main'}
            data-chat-session-id={pinned ? currentSessionId ?? undefined : undefined}
            data-chat-working={pinned && sessionIsWorking ? 'true' : undefined}
            data-chat-line-height={chatLineHeightStyle ? clampChatLineHeight(chatLineHeight) : undefined}
            // SAFETY: CSS custom properties are valid inline style keys omitted from React.CSSProperties.
            style={chatLineHeightStyle as React.CSSProperties | undefined}
            className="flex h-full min-h-0 bg-background"
        >
            <ChatColumnProviders
                session={chatColumnSession}
                actions={columnActions}
                mobileCommentComposer={mobileCommentComposer}
                quoteHighlights={chatQuoteHighlights}
                promptReadOnly={promptReadOnly}
            >
                <ChatQuoteHighlightLayer
                    store={chatQuoteHighlights}
                    scrollNode={scrollNode}
                    loadHistoryUntilMessage={loadQuoteSource}
                    scrollToMessage={scrollToQuoteSource}
                />
                <ConversationProvider allowed={!pinned && !readOnly}>
                <ActiveConversationBridge
                    sessionId={currentSessionId}
                    working={sessionIsWorking}
                    blocked={promptReadOnly}
                    messages={visibleSessionMessages}
                    ready={hasRenderableSessionSnapshot && sessionMessageLoadState.status === 'ready'}
                    streamingMessageId={streamingMessageId}
                    directory={effectiveSessionDirectory}
                />
                <div
                    ref={chatRootRef}
                    data-composer-bound
                    data-live-tail={(sessionStatusForCurrent.type === 'busy' || sessionStatusForCurrent.type === 'retry') && isFollowingProgrammatically ? 'true' : undefined}
                    className="relative flex min-w-0 flex-1 flex-col h-full bg-background"
                >
                    <ReturnToParentButton
                        sessionId={currentSessionId}
                        directory={effectiveSessionDirectory}
                        hidden={hideReturnToParent}
                        openSession={columnActions.openSession}
                    />
                    <ProjectTrustBanner directory={effectiveSessionDirectory ?? null} />
                    <SubsessionPendingTaskBanner
                        sessionId={currentSessionId}
                        directory={effectiveSessionDirectory}
                        messageCount={visibleSessionMessages.length}
                        sessionIsWorking={sessionIsWorking}
                        promptReadOnly={promptReadOnly}
                    />
                    {sessionSurface}
                    {chatSearch.state.isOpen ? (
                        <ChatSearchBar
                            key={chatSearchFocusNonce}
                            state={chatSearch.state}
                            onQueryChange={chatSearch.setQuery}
                            onNext={() => { void chatSearch.next(); }}
                            onPrevious={() => { void chatSearch.previous(); }}
                            onClose={chatSearch.close}
                        />
                    ) : null}
                    <FormDockModeContext.Provider value={resolveFormDockMode(formsInChat, showScrollButton)}>
                    <ComposerSlot
                        attachComposerSlot={attachComposerSlot}
                        floatingComposer={floatingComposer}
                        isDesktopExpandedInput={isDesktopExpandedInput}
                        draftLayoutVisible={draftLayoutVisible}
                        useCompactDraftLayout={useCompactDraftLayout}
                        draftPresentationExiting={draftPresentationExiting}
                        showRiders={!draftLayoutVisible && !isDesktopExpandedInput && visibleSessionMessages.length > 0}
                        showScrollToBottom={timelineController.showScrollToBottom}
                        sessionIsWorking={sessionIsWorking}
                        onResumeToLatest={navigation.resumeToLatest}
                        userOwnsScroll={userOwnsScroll}
                        onStatusOverlayNode={onStatusOverlayNode}
                        promptReadOnly={promptReadOnly}
                        messageSelectionActive={messageSelectionActive}
                        currentSessionId={currentSessionId}
                        directory={effectiveSessionDirectory}
                        isMobile={isMobile}
                        permissionCount={sessionPermissions.length}
                        sessionStatusType={sessionStatusForCurrent.type}
                        active={active}
                        scrollToBottomOnSend={scrollToBottomOnSend}
                    />
                    </FormDockModeContext.Provider>

                    <ExtUiPromptDialog sessionId={currentSessionId} />
                    <TimelineDialog
                        open={isTimelineDialogOpen}
                        onOpenChange={setTimelineDialogOpen}
                        onScrollToMessage={timelineController.scrollToMessage}
                        onScrollByTurnOffset={navigation.scrollByTurnOffset}
                        onResumeToLatest={resumeToLatestInstant}
                        canLoadEarlier={timelineController.historySignals.canLoadEarlier}
                        isLoadingEarlier={timelineController.isLoadingOlder}
                        onLoadEarlier={handleLoadOlderClick}
                    />
                </div>
                </ConversationProvider>
            </ChatColumnProviders>
            {workStatusOverlayMountable && workStatusOverlayHost ? createPortal(
                <WorkStatusPanel
                    overlay
                    visible={showWorkStatusOverlay}
                    sessionId={currentSessionId ?? null}
                    directory={effectiveSessionDirectory ?? null}
                    repositoryEnabled={!isManagedChatContext}
                />,
                workStatusOverlayHost,
            ) : null}
            {workStatusPanelMountable && workStatusHost ? createPortal(
                <WorkStatusPanel
                    visible={showWorkStatusPanel}
                    measured={workStatusMeasured}
                    reserved={workStatusReserved}
                    besidePanel={workStatusRoomyBesidePanel}
                    sessionId={currentSessionId ?? null}
                    directory={effectiveSessionDirectory ?? null}
                    repositoryEnabled={!isManagedChatContext}
                />,
                workStatusHost,
            ) : null}
        </div>
    );
};

export const ChatContainer: React.FC<ChatContainerProps> = ({ externalTranscript, ...props }) => (
    externalTranscript
        ? <ExternalTranscriptView transcript={externalTranscript} />
        : <SessionChatContainer {...props} />
);
