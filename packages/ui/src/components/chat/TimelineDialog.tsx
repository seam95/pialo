import React from 'react';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useSessionMessageLoader, useSessionMessageRecords, useSyncDirectory } from '@/sync/sync-context';
import { useChatColumnActions, useChatSessionSelection } from './chatColumnSession';
import { Icon } from "@/components/icon/Icon";
import { getCurrentIntlLocale, useI18n } from '@/lib/i18n';
import { getFullText, getMessagePreview } from './lib/messagePreview';
import { foldPromptEntries } from './lib/promptPreviews';
import { useDeviceInfo } from '@/lib/device';
import { cn } from '@/lib/utils';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { piClient } from '@/lib/pi/client';
import type { WireSessionTreeNode } from '@pialo/contracts';
import { projectSessionTree } from './lib/sessionTreeDepth';
import { useInputStore } from '@/sync/input-store';
import { createChatDraftIdentity, readChatDraft } from '@/lib/chatDraftPersistence';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { toast } from 'sonner';

interface TimelineDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onScrollToMessage?: (messageId: string) => void | Promise<boolean>;
    onScrollByTurnOffset?: (offset: number) => void;
    onResumeToLatest?: () => void;
    canLoadEarlier?: boolean;
    isLoadingEarlier?: boolean;
    onLoadEarlier?: () => void;
}

const dateGroupFormatters = new Map<string, Intl.DateTimeFormat>();
const messageTimeFormatters = new Map<string, Intl.DateTimeFormat>();

const getFormatter = (
    cache: Map<string, Intl.DateTimeFormat>,
    options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat => {
    const locale = getCurrentIntlLocale();
    let formatter = cache.get(locale);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat(locale, options);
        cache.set(locale, formatter);
    }
    return formatter;
};

const formatDateGroup = (timestamp: number): string =>
    getFormatter(dateGroupFormatters, { year: 'numeric', month: 'short', day: 'numeric' }).format(timestamp);

const formatMessageTime = (timestamp: number): string =>
    getFormatter(messageTimeFormatters, { hour: 'numeric', minute: '2-digit' }).format(timestamp);

export const TimelineDialog: React.FC<TimelineDialogProps> = ({
    open,
    onOpenChange,
    ...bodyProps
}) => {
    const { sessionId: currentSessionId, directory: currentSessionDirectory } = useChatSessionSelection();
    const [searchQuery, setSearchQuery] = React.useState('');

    if (!currentSessionId) return null;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-2xl max-h-[70vh] max-md:max-h-[85dvh] flex flex-col overflow-y-auto">
                <TimelineDialogBody
                    {...bodyProps}
                    onOpenChange={onOpenChange}
                    currentSessionId={currentSessionId}
                    currentSessionDirectory={currentSessionDirectory ?? undefined}
                    searchQuery={searchQuery}
                    onSearchQueryChange={setSearchQuery}
                />
            </DialogContent>
        </Dialog>
    );
};

interface TimelineDialogBodyProps extends Omit<TimelineDialogProps, 'open'> {
    currentSessionId: string;
    currentSessionDirectory: string | undefined;
    searchQuery: string;
    onSearchQueryChange: (query: string) => void;
}

const TimelineDialogBody: React.FC<TimelineDialogBodyProps> = ({
    onOpenChange,
    onScrollToMessage,
    onScrollByTurnOffset,
    onResumeToLatest,
    canLoadEarlier = false,
    isLoadingEarlier = false,
    onLoadEarlier,
    currentSessionId,
    currentSessionDirectory,
    searchQuery,
    onSearchQueryChange,
}) => {
    const { t } = useI18n();
    const messages = useSessionMessageRecords(currentSessionId, currentSessionDirectory);
    const messageLoader = useSessionMessageLoader();
    const syncDirectory = useSyncDirectory();
    const historyDirectory = currentSessionDirectory ?? syncDirectory;
    React.useEffect(() => {
        if (!historyDirectory) return;
        return messageLoader.retainSessionHistory({ directory: historyDirectory, sessionID: currentSessionId }, 'browsing');
    }, [currentSessionId, historyDirectory, messageLoader]);
    const { isMobile } = useDeviceInfo();
    const { openSession, pinned } = useChatColumnActions();
    const [tree, setTree] = React.useState<WireSessionTreeNode[]>([]);
    const [leafId, setLeafId] = React.useState<string | null>(null);
    const [view, setView] = React.useState<'timeline' | 'branches'>('timeline');
    const [selectedNode, setSelectedNode] = React.useState<string | null>(null);
    const [showDetails, setShowDetails] = React.useState(false);
    const [treeError, setTreeError] = React.useState<string | null>(null);
    const [busy, setBusy] = React.useState(false);

    React.useEffect(() => {
        let cancelled = false;
        void piClient.getSessionTree(currentSessionId, currentSessionDirectory ?? null)
            .then((result) => {
                if (!cancelled) {
                    setTree(result.tree);
                    setLeafId(result.leafId);
                    setTreeError(null);
                }
            })
            .catch(() => {
                if (!cancelled) setTreeError(t('chat.container.sessionLoadError.retry'));
            });
        return () => {
            cancelled = true;
        };
    }, [currentSessionDirectory, currentSessionId, t]);

    const branchRows = React.useMemo(() => projectSessionTree(tree, leafId, showDetails), [tree, leafId, showDetails]);

    const navigateTree = React.useCallback(async (targetId: string) => {
        setBusy(true);
        try {
            const result = await piClient.navigateSessionTree({ sessionId: currentSessionId, targetId });
            if (result.cancelled) return;
            const identity = createChatDraftIdentity(getRuntimeKey(), historyDirectory, currentSessionId);
            if (result.editorText && identity && !readChatDraft(identity).text.trim()) {
                useInputStore.getState().setPendingInputText(result.editorText, 'append', pinned ? currentSessionId : null);
            }
            if (historyDirectory) {
                const target = { directory: historyDirectory, sessionID: currentSessionId };
                await messageLoader.replaceBranchHistory(target, 500);
                const snapshot = messageLoader.getSnapshot(target);
                if (snapshot.status === 'error') throw snapshot.error ?? new Error(t('chat.timeline.empty.session'));
            }
            onOpenChange(false);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : t('chat.timeline.empty.session'));
        } finally {
            setBusy(false);
        }
    }, [currentSessionId, historyDirectory, messageLoader, onOpenChange, pinned, t]);

    const forkAt = React.useCallback(async (entryId: string) => {
        setBusy(true);
        try {
            const forked = await piClient.forkSession(currentSessionId, { entryId, directory: currentSessionDirectory });
            openSession(forked.id, forked.directory);
            onOpenChange(false);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : t('chat.chatInput.toast.forkFailed'));
        } finally {
            setBusy(false);
        }
    }, [currentSessionDirectory, currentSessionId, onOpenChange, openSession, t]);

    const itemRefs = React.useRef<(HTMLDivElement | null)[]>([]);
    const listRef = React.useRef<HTMLDivElement | null>(null);
    const focusSearchInput = React.useCallback((node: HTMLInputElement | null) => {
        node?.focus();
    }, []);
    const pendingLoadAnchorRef = React.useRef<{ messageId: string; top: number } | null>(null);
    const preservingLoadPositionRef = React.useRef(false);

    const userMessages = React.useMemo(() => {
        return foldPromptEntries(messages).map((message) => ({ message }));
    }, [messages]);

    const filteredMessages = React.useMemo(() => {
        const trimmedQuery = searchQuery.trim();
        if (!trimmedQuery) return userMessages;

        const query = trimmedQuery.toLowerCase();
        return userMessages.filter(({ message }) => {
            const fullText = getFullText(message.parts).toLowerCase();
            return fullText.includes(query);
        });
    }, [userMessages, searchQuery]);

    const [selectedIndex, setSelectedIndex] = React.useState(() => (
        searchQuery.trim() ? 0 : Math.max(0, filteredMessages.length - 1)
    ));

    React.useEffect(() => {
        if (preservingLoadPositionRef.current) {
            return;
        }

        setSelectedIndex(searchQuery.trim() ? 0 : Math.max(0, filteredMessages.length - 1));
    }, [filteredMessages, searchQuery]);

    React.useEffect(() => {
        itemRefs.current = itemRefs.current.slice(0, filteredMessages.length);
    }, [filteredMessages.length]);

    React.useEffect(() => {
        if (preservingLoadPositionRef.current) {
            return;
        }

        itemRefs.current[selectedIndex]?.scrollIntoView({
            block: 'nearest',
        });
    }, [selectedIndex]);

    React.useEffect(() => {
        if (!preservingLoadPositionRef.current || pendingLoadAnchorRef.current || isLoadingEarlier) {
            return;
        }

        preservingLoadPositionRef.current = false;
    }, [filteredMessages.length, isLoadingEarlier]);

    const openedWithQueryRef = React.useRef(searchQuery.trim() !== '');
    React.useLayoutEffect(() => {
        const container = listRef.current;
        if (openedWithQueryRef.current || !container) {
            return;
        }

        container.scrollTop = container.scrollHeight;
    }, []);

    React.useLayoutEffect(() => {
        const anchor = pendingLoadAnchorRef.current;
        const container = listRef.current;
        if (!anchor || !container || isLoadingEarlier) {
            return;
        }

        pendingLoadAnchorRef.current = null;
        const anchoredRow = itemRefs.current.find((row) => row?.dataset.timelineMessageId === anchor.messageId);
        if (!anchoredRow) {
            return;
        }

        const nextTop = anchoredRow.getBoundingClientRect().top - container.getBoundingClientRect().top;
        container.scrollTop += nextTop - anchor.top;
    }, [filteredMessages.length, isLoadingEarlier]);

    const handleLoadEarlier = React.useCallback(() => {
        const container = listRef.current;
        if (container) {
            const containerTop = container.getBoundingClientRect().top;
            const firstVisibleRow = itemRefs.current.find((row) => {
                if (!row) return false;
                return row.getBoundingClientRect().bottom >= containerTop;
            });

            if (firstVisibleRow?.dataset.timelineMessageId) {
                pendingLoadAnchorRef.current = {
                    messageId: firstVisibleRow.dataset.timelineMessageId,
                    top: firstVisibleRow.getBoundingClientRect().top - containerTop,
                };
            }
        }

        preservingLoadPositionRef.current = true;
        onLoadEarlier?.();
    }, [onLoadEarlier]);

    const navigateToMessage = React.useCallback(async (messageId: string) => {
        const didNavigate = await onScrollToMessage?.(messageId);
        if (didNavigate === false) {
            return;
        }
        onOpenChange(false);
    }, [onOpenChange, onScrollToMessage]);

    const handleSearchKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLInputElement>) => {
        const total = filteredMessages.length;
        if (total === 0) {
            return;
        }

        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setSelectedIndex((current) => (current + 1) % total);
            return;
        }

        if (event.key === 'ArrowUp') {
            event.preventDefault();
            setSelectedIndex((current) => (current - 1 + total) % total);
            return;
        }

        if (event.key === 'Enter') {
            event.preventDefault();
            const safeIndex = ((selectedIndex % total) + total) % total;
            const selected = filteredMessages[safeIndex];
            if (selected) {
                void navigateToMessage(selected.message.info.id);
            }
        }
    }, [filteredMessages, navigateToMessage, selectedIndex]);


    const turnActions = (
        <>
            <button
                type="button"
                className="typography-micro text-muted-foreground hover:text-foreground"
                onClick={() => {
                    void onScrollByTurnOffset?.(-1);
                    onOpenChange(false);
                }}
            >
                {t('chat.timeline.actions.previousTurn')}
            </button>
            <span className="text-muted-foreground">/</span>
            <button
                type="button"
                className="typography-micro text-muted-foreground hover:text-foreground"
                onClick={() => {
                    onResumeToLatest?.();
                    onOpenChange(false);
                }}
            >
                {t('chat.timeline.actions.latest')}
            </button>
        </>
    );

    return (
        <>
                <DialogHeader className="shrink-0">
                    <DialogTitle className="flex items-center gap-2">
                        <Icon name="time" className="h-5 w-5" />
                        {t('chat.timeline.title')}
                    </DialogTitle>
                    {!isMobile && (
                        <DialogDescription>
                            {t('chat.timeline.description')}
                        </DialogDescription>
                    )}
                </DialogHeader>

                <div className="flex shrink-0 gap-1" role="group">
                    <Button size="sm" variant="chip" aria-pressed={view === 'timeline'} onClick={() => setView('timeline')}>
                        {t('chat.timeline.title')}
                    </Button>
                    <Button size="sm" variant="chip" aria-pressed={view === 'branches'} onClick={() => setView('branches')}>
                        {t('diffView.scope.branch')}
                    </Button>
                </div>

                {view === 'branches' ? <>
                    <div className="flex justify-end"><Button size="sm" variant="ghost" aria-pressed={showDetails} onClick={() => setShowDetails((current) => !current)}>{t('chat.permissionCard.showDetails')}</Button></div>
                    <ScrollableOverlay outerClassName="min-h-0 flex-1" disableHorizontal>
                        {treeError ? <p role="alert" className="typography-meta text-destructive">{treeError}</p> : null}
                        {branchRows.map(({ node, depth, active, current, branch, last, guides }) => (
                            <div key={node.id}>
                                <div className="relative flex min-h-9 items-center gap-2 rounded-sm max-md:min-h-11" style={{ paddingInlineStart: `${depth * 16 + 20}px` }}>
                                    {guides.map((show, index) => show ? <span key={index} aria-hidden className="absolute inset-y-0 w-px bg-border" style={{ insetInlineStart: `${index * 16 + 8}px` }} /> : null)}
                                    <span aria-hidden className={cn('absolute inset-y-0 w-px', active ? 'bg-primary' : 'bg-border')} style={{ insetInlineStart: `${depth * 16 + 8}px` }} />
                                    {branch && depth > 0 ? <span aria-hidden className={cn('absolute top-0 h-1/2 w-4 border-s border-b', active ? 'border-primary' : 'border-border', last && 'rounded-es-sm')} style={{ insetInlineStart: `${(depth - 1) * 16 + 8}px` }} /> : null}
                                    <span aria-hidden className={cn('absolute size-2 rounded-full border', active ? 'border-primary bg-primary' : 'border-border bg-background')} style={{ insetInlineStart: `${depth * 16 + 4}px` }} />
                                    <button type="button" className={cn('min-w-0 flex-1 truncate rounded-sm px-1 py-1 text-start typography-small hover:bg-interactive-hover', selectedNode === node.id && 'bg-interactive-selection text-interactive-selection-foreground')} onClick={() => setSelectedNode(node.id)} title={node.preview ?? node.label} dir="auto">
                                        {node.preview ?? node.label ?? (showDetails ? node.entryType : t('diffView.scope.branch'))}
                                    </button>
                                    {current ? <span className="shrink-0 typography-meta text-muted-foreground">{t('desktopHostSwitcher.header.current')}</span> : null}
                                </div>
                                {selectedNode === node.id ? (
                                    <div className="flex flex-wrap gap-1 ps-5 pb-2">
                                        <Button size="sm" variant="ghost" disabled={busy || current} onClick={() => void navigateTree(node.id)}>{t('chat.timeline.actions.revertFromHere')}</Button>
                                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void forkAt(node.id)}>{t('chat.timeline.help.createSessionFromHere')}</Button>
                                    </div>
                                ) : null}
                            </div>
                        ))}
                    </ScrollableOverlay>
                </> : <>
                <div className="relative mt-2 shrink-0">
                    <Icon name="search" className="absolute inset-s-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                        ref={focusSearchInput}
                        placeholder={t('chat.timeline.searchPlaceholder')}
                        value={searchQuery}
                        onChange={(e) => onSearchQueryChange(e.target.value)}
                        onKeyDown={handleSearchKeyDown}
                        className="ps-9 w-full"
                    />
                </div>

                {canLoadEarlier && onLoadEarlier && (
                    <div className="flex shrink-0 justify-center py-1">
                        <Button
                            type="button"
                            variant="link"
                            size="sm"
                            onClick={handleLoadEarlier}
                            disabled={isLoadingEarlier}
                            className="h-auto px-1 py-0 text-muted-foreground hover:text-foreground"
                        >
                            {isLoadingEarlier && (
                                <Icon name="loader-4" className="size-4 animate-spin" />
                            )}
                            {t('chat.history.loadOlder')}
                        </Button>
                    </div>
                )}

                <ScrollableOverlay ref={listRef} outerClassName="min-h-0 flex-1" disableHorizontal>
                    {filteredMessages.length === 0 ? (
                        <div className="text-center text-muted-foreground py-8">
                            {searchQuery ? t('chat.timeline.empty.search') : t('chat.timeline.empty.session')}
                        </div>
                    ) : (
                        filteredMessages.map(({ message }, index) => {
                            const preview = getMessagePreview(message.parts, undefined, t);
                            const timestamp = message.info.time.created;
                            const dateGroup = formatDateGroup(timestamp);
                            const previous = filteredMessages[index - 1];
                            const previousDateGroup = previous
                                ? formatDateGroup(previous.message.info.time.created)
                                : null;
                            const showDateGroup = dateGroup !== previousDateGroup;
                            const messageTime = formatMessageTime(timestamp);
                            const isSelected = index === selectedIndex;

                            const snippet = searchQuery.trim()
                                ? getSearchSnippet(getFullText(message.parts), searchQuery)
                                : null;

                            return (
                                <React.Fragment key={message.info.id}>
                                    {showDateGroup && (
                                        <div className="sticky top-0 z-10 flex items-center gap-3 bg-background py-2">
                                            <div className="h-px flex-1 bg-edge" />
                                            <span className="typography-meta text-muted-foreground">
                                                {dateGroup}
                                            </span>
                                            <div className="h-px flex-1 bg-edge" />
                                        </div>
                                    )}
                                    <div
                                        ref={(element) => {
                                            itemRefs.current[index] = element;
                                        }}
                                        role="button"
                                        tabIndex={0}
                                        data-timeline-message-id={message.info.id}
                                        className={cn(
                                            "group flex items-center gap-3 py-1.5 hover:bg-interactive-hover/30 rounded transition-colors cursor-pointer",
                                            isSelected && "bg-interactive-selection text-interactive-selection-foreground"
                                        )}
                                        onClick={() => void navigateToMessage(message.info.id)}
                                        onKeyDown={(event) => {
                                            if (event.target !== event.currentTarget) return;
                                            if (event.key !== 'Enter' && event.key !== ' ') return;
                                            event.preventDefault();
                                            void navigateToMessage(message.info.id);
                                        }}
                                        onMouseEnter={() => setSelectedIndex(index)}
                                    >
                                        <span className={cn(
                                            "typography-meta min-w-16 flex-shrink-0 text-end tabular-nums whitespace-nowrap",
                                            isSelected ? "text-interactive-selection-foreground/70" : "text-muted-foreground"
                                        )}>
                                            {messageTime}
                                        </span>
                                        <p dir="auto" className={cn(
                                            "flex-1 min-w-0 typography-small truncate tr-ui-start-align",
                                            isSelected ? "text-interactive-selection-foreground" : "text-foreground"
                                        )}>
                                            {snippet ?? (preview || t('chat.timeline.noTextContent'))}
                                            {!snippet && preview && preview.length >= 80 && '…'}
                                        </p>

                                        <div className="flex-shrink-0 h-5 flex items-center me-2">
                                        </div>
                                    </div>
                                </React.Fragment>
                            );
                        })
                    )}
                </ScrollableOverlay>

                </>}
                {view === 'timeline' && (isMobile ? (
                    <div className="mt-2 flex shrink-0 items-center justify-center gap-2 border-t border-edge pt-2">
                        {turnActions}
                    </div>
                ) : (
                    <div className="mt-4 p-3 bg-muted/30 rounded-lg shrink-0">
                        <p className="typography-meta text-muted-foreground font-medium mb-2">{t('chat.timeline.actions.title')}</p>
                        <div className="mb-2 flex items-center gap-2">
                            {turnActions}
                        </div>
                        <div className="flex flex-col gap-1.5 typography-meta text-muted-foreground">
                            <div className="flex items-center gap-2">
                                <span>{t('chat.timeline.help.clickMessage')}</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <Icon name="arrow-go-back" className="h-4 w-4 flex-shrink-0" />
                                <span>{t('chat.timeline.help.undoToPoint')}</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <Icon name="git-branch" className="h-4 w-4 flex-shrink-0" />
                                <span>{t('chat.timeline.help.createSessionFromHere')}</span>
                            </div>
                        </div>
                    </div>
                ))}
        </>
    );
};

function getSearchSnippet(text: string, query: string, contextChars: number = 30): string | null {
    const lowerText = text.toLowerCase();
    const lowerQuery = query.toLowerCase();
    const matchIndex = lowerText.indexOf(lowerQuery);
    if (matchIndex === -1) return null;

    const start = Math.max(0, matchIndex - contextChars);
    const end = Math.min(text.length, matchIndex + query.length + contextChars);
    return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\n/g, ' ')}${end < text.length ? '…' : ''}`;
}
