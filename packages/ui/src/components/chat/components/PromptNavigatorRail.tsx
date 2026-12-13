import React from 'react';
import type { Part } from '@/lib/pi/model';

import { Icon } from '@/components/icon/Icon';
import { handleDropdownNavigationKey } from '@/components/ui/dropdown-navigation';
import { getCurrentIntlLocale, useI18n, type I18nKey, type I18nParams } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionMessageLoader } from '@/sync/sync-context';
import { cn } from '@/lib/utils';
import { getPromptPreviewText } from '../lib/messagePreview';
import { buildPromptDotIndexes, nearestPromptDotIndex } from '../lib/promptNavigatorDots';
import { useChatColumnActions } from '../chatColumnSession';

type PromptEntry = {
    turnId: string;
    title: string;
    body: string;
};

type PromptNavigatorRailProps = {
    sessionId: string;
    directory?: string;
    turnIds: string[];
    previewsByTurnId: Map<string, Part[]>;
    timesByTurnId?: Map<string, number>;
    activeTurnId: string | null;
    onSelectTurn: (turnId: string) => void;
    canLoadEarlier: boolean;
    isLoadingOlder: boolean;
    onLoadEarlier: () => void;
};

const TITLE_MAX_CHARS = 64;
const BODY_MAX_CHARS = 240;
const PANEL_SHOW_DELAY_MS = 120;
const PANEL_HIDE_DELAY_MS = 160;

const truncate = (text: string, maxLength: number): string =>
    text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;

const buildPromptEntries = (
    turnIds: string[],
    previewsByTurnId: Map<string, Part[]>,
    t: (key: I18nKey, params?: I18nParams) => string,
): PromptEntry[] => turnIds.map((turnId) => {
    const text = getPromptPreviewText(previewsByTurnId.get(turnId) ?? [], t).trim();
    const lineBreak = text.indexOf('\n');
    const title = truncate((lineBreak === -1 ? text : text.slice(0, lineBreak)).trim(), TITLE_MAX_CHARS);
    const body = truncate(lineBreak === -1 ? '' : text.slice(lineBreak + 1).trim(), BODY_MAX_CHARS);
    return {
        turnId,
        title: title.length > 0 ? title : t('chat.timeline.noTextContent'),
        body,
    };
});

const timeFormatters = new Map<string, Intl.DateTimeFormat>();

const formatPromptTime = (timestamp: number | undefined): string | null => {
    if (timestamp === undefined) {
        return null;
    }
    const locale = getCurrentIntlLocale();
    let formatter = timeFormatters.get(locale);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });
        timeFormatters.set(locale, formatter);
    }
    return formatter.format(timestamp);
};

export function PromptNavigatorRail({
    sessionId,
    directory,
    turnIds,
    previewsByTurnId,
    timesByTurnId,
    activeTurnId,
    onSelectTurn,
    canLoadEarlier,
    isLoadingOlder,
    onLoadEarlier,
}: PromptNavigatorRailProps) {
    const { t } = useI18n();
    const { pinned } = useChatColumnActions();
    const isKeyboardNavOpen = useUIStore((state) => (pinned ? false : state.isPromptNavigatorPanelOpen));
    const setPromptNavigatorPanelOpen = useUIStore((state) => state.setPromptNavigatorPanelOpen);
    const navRef = React.useRef<HTMLElement | null>(null);
    const [hoveredIndex, setHoveredIndex] = React.useState<number | null>(null);
    const hoveredIndexRef = React.useRef<number | null>(null);
    hoveredIndexRef.current = hoveredIndex;
    const [pointerDotPos, setPointerDotPos] = React.useState<number | null>(null);
    const [highlightedIndex, setHighlightedIndex] = React.useState<number | null>(null);
    const [cardTransition, setCardTransition] = React.useState<{
        dotIndex: number | null;
        entering: boolean;
    }>({ dotIndex: null, entering: false });

    const entries = React.useMemo(
        () => buildPromptEntries(turnIds, previewsByTurnId, t),
        [previewsByTurnId, t, turnIds],
    );
    const isOpen = hoveredIndex !== null || isKeyboardNavOpen;

    const messageLoader = useSessionMessageLoader();
    React.useEffect(() => {
        if (!isOpen || !directory) {
            return;
        }
        return messageLoader.retainSessionHistory({ directory, sessionID: sessionId }, 'browsing');
    }, [directory, isOpen, messageLoader, sessionId]);

    const activeIndex = React.useMemo(() => {
        if (!activeTurnId) {
            return -1;
        }
        return entries.findIndex((entry) => entry.turnId === activeTurnId);
    }, [activeTurnId, entries]);
    const currentIndex = activeIndex >= 0 ? activeIndex : entries.length - 1;

    const dotIndexes = React.useMemo(() => buildPromptDotIndexes(entries.length), [entries.length]);
    const activeDotIndex = React.useMemo(
        () => nearestPromptDotIndex(dotIndexes, currentIndex),
        [currentIndex, dotIndexes],
    );

    const showTimerRef = React.useRef<number | null>(null);
    const hideTimerRef = React.useRef<number | null>(null);
    const suppressHoverRef = React.useRef(false);
    const clearShowTimer = React.useCallback(() => {
        if (showTimerRef.current !== null) {
            window.clearTimeout(showTimerRef.current);
            showTimerRef.current = null;
        }
    }, []);
    const clearTimers = React.useCallback(() => {
        clearShowTimer();
        if (hideTimerRef.current !== null) {
            window.clearTimeout(hideTimerRef.current);
            hideTimerRef.current = null;
        }
    }, [clearShowTimer]);
    React.useEffect(() => clearTimers, [clearTimers]);

    const close = React.useCallback(() => {
        clearTimers();
        setPointerDotPos(null);
        setHoveredIndex(null);
        setHighlightedIndex(null);
        if (!pinned) {
            setPromptNavigatorPanelOpen(false);
        }
    }, [clearTimers, pinned, setPromptNavigatorPanelOpen]);

    React.useEffect(() => () => {
        if (!pinned) {
            setPromptNavigatorPanelOpen(false);
        }
    }, [pinned, setPromptNavigatorPanelOpen]);

    const showDot = React.useCallback((index: number, dotPos: number) => {
        if (suppressHoverRef.current) {
            return;
        }
        setPointerDotPos(dotPos);
        clearTimers();
        if (hoveredIndexRef.current !== null) {
            setHoveredIndex(index);
            return;
        }
        showTimerRef.current = window.setTimeout(() => {
            showTimerRef.current = null;
            if (suppressHoverRef.current) {
                return;
            }
            setHoveredIndex(index);
        }, PANEL_SHOW_DELAY_MS);
    }, [clearTimers]);

    const handleRailEnter = React.useCallback(() => {
        if (hideTimerRef.current !== null) {
            window.clearTimeout(hideTimerRef.current);
            hideTimerRef.current = null;
        }
    }, []);

    const handleRailLeave = React.useCallback(() => {
        suppressHoverRef.current = false;
        setPointerDotPos(null);
        clearTimers();
        if (isKeyboardNavOpen) {
            return;
        }
        hideTimerRef.current = window.setTimeout(() => {
            hideTimerRef.current = null;
            setHoveredIndex(null);
        }, PANEL_HIDE_DELAY_MS);
    }, [clearTimers, isKeyboardNavOpen]);

    const handleSelect = React.useCallback((index: number) => {
        const entry = entries[index];
        if (!entry) {
            return;
        }
        onSelectTurn(entry.turnId);
        suppressHoverRef.current = true;
        clearTimers();
        setPointerDotPos(null);
        setHoveredIndex(null);
        setHighlightedIndex(null);
        if (!pinned) {
            setPromptNavigatorPanelOpen(false);
        }
    }, [clearTimers, entries, onSelectTurn, pinned, setPromptNavigatorPanelOpen]);

    const moveHighlight = React.useCallback((index: number) => {
        setHighlightedIndex(Math.max(0, Math.min(entries.length - 1, index)));
    }, [entries.length]);

    React.useEffect(() => {
        if (!isKeyboardNavOpen) {
            return;
        }
        navRef.current?.focus();
        setHighlightedIndex((index) => index ?? currentIndex);
    }, [currentIndex, isKeyboardNavOpen]);

    const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLElement>) => {
        if (entries.length === 0) {
            return;
        }
        const current = highlightedIndex ?? currentIndex;
        if (handleDropdownNavigationKey(event, (key) => moveHighlight(current + (key === 'ArrowUp' ? -1 : 1)))) {
            return;
        }
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            moveHighlight(current + (event.key === 'ArrowUp' ? -1 : 1));
            return;
        }
        if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault();
            moveHighlight(event.key === 'Home' ? 0 : entries.length - 1);
            return;
        }
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            handleSelect(current);
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            close();
        }
    }, [close, currentIndex, entries.length, handleSelect, highlightedIndex, moveHighlight]);

    const handleBlur = React.useCallback((event: React.FocusEvent<HTMLElement>) => {
        if (event.currentTarget.contains(event.relatedTarget)) {
            return;
        }
        if (isKeyboardNavOpen) {
            close();
        }
    }, [close, isKeyboardNavOpen]);

    const cardIndex = hoveredIndex ?? (isKeyboardNavOpen ? (highlightedIndex ?? currentIndex) : null);
    const cardEntry = cardIndex !== null ? entries[cardIndex] : undefined;
    const cardDotIndex = cardEntry !== undefined && cardIndex !== null ? nearestPromptDotIndex(dotIndexes, cardIndex) : null;
    const rawCardDotPos = cardDotIndex !== null ? dotIndexes.indexOf(cardDotIndex) : -1;
    const cardDotPos = rawCardDotPos >= 0 ? rawCardDotPos : null;
    const validPointerDotPos =
        pointerDotPos !== null && pointerDotPos < dotIndexes.length ? pointerDotPos : null;
    const focusDotPos = validPointerDotPos ?? cardDotPos;
    const isRailFocused = focusDotPos !== null;

    let isCardEntering = cardTransition.entering;
    if (cardTransition.dotIndex !== cardDotIndex) {
        isCardEntering = cardTransition.dotIndex === null && cardDotIndex !== null;
        setCardTransition({ dotIndex: cardDotIndex, entering: isCardEntering });
    }

    if (entries.length === 0) {
        return null;
    }

    const currentPromptLabel = t('chat.promptNavigator.currentPrompt');
    const loadMoreLabel = t('chat.promptNavigator.loadMore');

    return (
        <nav
            ref={navRef}
            aria-label={t('chat.promptNavigator.aria')}
            tabIndex={-1}
            className="tr-prompt-navigator pointer-events-none absolute inset-y-0 z-20 flex items-center outline-none"
            onMouseEnter={handleRailEnter}
            onMouseLeave={handleRailLeave}
            onBlur={handleBlur}
            onKeyDown={handleKeyDown}
        >
            <div
                data-rail-active={isRailFocused ? 'true' : undefined}
                className="tr-prompt-navigator__track pointer-events-auto flex flex-col items-center gap-0.5"
            >
                {canLoadEarlier ? (
                    <button
                        type="button"
                        tabIndex={-1}
                        aria-label={loadMoreLabel}
                        title={loadMoreLabel}
                        disabled={isLoadingOlder}
                        className={cn(
                            'flex h-4 w-3 items-center justify-center rounded-full text-muted-foreground hover:text-foreground',
                            isLoadingOlder && 'cursor-wait',
                        )}
                        onMouseEnter={() => {
                            clearShowTimer();
                            setPointerDotPos(null);
                        }}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                            if (!isLoadingOlder) {
                                onLoadEarlier();
                            }
                        }}
                    >
                        <Icon
                            name={isLoadingOlder ? 'loader-4' : 'arrow-up-s'}
                            className={cn('size-3', isLoadingOlder && 'animate-spin')}
                        />
                    </button>
                ) : null}
                {dotIndexes.map((index, dotPos) => {
                    const entry = entries[index];
                    if (!entry) {
                        return null;
                    }
                    const isActive = index === activeDotIndex;
                    const isCard = index === cardDotIndex && cardEntry !== undefined && cardIndex !== null;
                    const cardTime = isCard ? formatPromptTime(timesByTurnId?.get(cardEntry.turnId)) : null;
                    const dist = focusDotPos === null ? null : Math.abs(dotPos - focusDotPos);
                    const isFocusedDot = dist === 0;
                    const isAdjacentDot = dist === 1;
                    const showActiveRing = isActive && isRailFocused && !isFocusedDot;
                    return (
                        <div key={entry.turnId} className="relative">
                            <button
                                type="button"
                                tabIndex={-1}
                                aria-label={isActive ? `${currentPromptLabel}: ${entry.title}` : entry.title}
                                aria-current={isActive ? 'true' : undefined}
                                data-dist={isFocusedDot ? '0' : isAdjacentDot ? '1' : undefined}
                                className="tr-prompt-navigator__dot-btn relative flex h-4 w-3 items-center justify-center"
                                onMouseEnter={() => showDot(index, dotPos)}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => handleSelect(index)}
                            >
                                <span aria-hidden="true" className="tr-prompt-navigator__halo" />
                                {isActive ? (
                                    <span
                                        aria-hidden="true"
                                        data-visible={showActiveRing ? 'true' : undefined}
                                        className="tr-prompt-navigator__active-ring"
                                    />
                                ) : null}
                                <span
                                    aria-hidden="true"
                                    data-active={isActive ? 'true' : undefined}
                                    className="tr-prompt-navigator__dot"
                                />
                            </button>
                            {isCard ? (
                                <div
                                    data-entering={isCardEntering ? 'true' : undefined}
                                    className={cn(
                                        'tr-prompt-navigator__card pointer-events-auto absolute top-1/2 start-full ms-2 w-80 max-w-[min(20rem,calc(100vw-3rem))] -translate-y-1/2 rounded-xl p-3',
                                        'tr-glass-popover tr-glass-floating',
                                    )}
                                >
                                    <div dir="auto" className="tr-ui-start-align line-clamp-1 text-sm font-medium text-foreground">
                                        {cardEntry.title}
                                    </div>
                                    {cardEntry.body ? (
                                        <p dir="auto" className="tr-ui-start-align mt-1 line-clamp-3 whitespace-pre-wrap text-sm leading-snug text-muted-foreground">
                                            {cardEntry.body}
                                        </p>
                                    ) : null}
                                    <div className="mt-2 flex items-center justify-between typography-meta text-muted-foreground">
                                        <span>{cardIndex + 1} / {entries.length}</span>
                                        {cardTime ? <span>{cardTime}</span> : null}
                                    </div>
                                </div>
                            ) : null}
                        </div>
                    );
                })}
            </div>
        </nav>
    );
}
