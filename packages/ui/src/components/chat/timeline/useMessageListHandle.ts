import React from 'react';
import type { LegendListRef } from '@legendapp/list/react';

import {
    captureMessageViewportAnchor,
    type MessageViewportAnchor,
    type ViewportAnchorAlignment,
} from '../lib/scroll/messageViewportAnchor';
import { groupExpansionKey, groupPreviewAllKey } from '../lib/turns/timelineRows';
import type { MessageListHandle } from './types';
import type { useTimelineRowIndexes } from './useTimelineRowIndexes';
import { listenForNavigationCancel, useNavigationSettle } from './useNavigationSettle';

type PendingReveal = {
    sessionKey: string;
    messageId: string;
    slice?: string;
    behavior: ScrollBehavior;
    offsetTop: number;
};

export const useMessageListHandle = (
    ref: React.ForwardedRef<MessageListHandle>,
    {
        sessionKey,
        listRef,
        rows,
        indexes,
        expandTurnActivity,
    }: {
        sessionKey: string;
        listRef: React.RefObject<Pick<LegendListRef, 'getScrollableNode' | 'scrollToIndex' | 'scrollToEnd'> | null>;
        rows: readonly unknown[];
        indexes: ReturnType<typeof useTimelineRowIndexes>;
        expandTurnActivity: (turnId: string) => boolean;
    },
) => {
    const {
        messageIndexMap,
        turnIndexMap,
        rowIndexByKey,
        collapsibleTurnByMessageId,
        hiddenTargetByMessageId,
        hiddenTargetBySliceKey,
    } = indexes;
    const pendingRevealRef = React.useRef<PendingReveal | null>(null);

    const resolveScrollContainer = React.useCallback((): HTMLElement | null => {
        return listRef.current?.getScrollableNode() ?? null;
    }, [listRef]);

    const anchorRowIndex = React.useCallback((anchor: MessageViewportAnchor): number | undefined => (
        (anchor.slice ? rowIndexByKey.get(`step:${anchor.messageId}:${anchor.slice}`) : undefined)
            ?? messageIndexMap.get(anchor.messageId)
    ), [messageIndexMap, rowIndexByKey]);

    const revealFoldedTarget = React.useCallback((messageId: string, slice?: string): boolean => {
        const sliceTarget = slice ? hiddenTargetBySliceKey.get(`step:${messageId}:${slice}`) : undefined;
        const target = sliceTarget ?? hiddenTargetByMessageId.get(messageId);
        if (target) {
            if (target.groupKey) {
                let opened = false;
                if (expandTurnActivity(groupExpansionKey(target.turnId, target.groupKey))) opened = true;
                if (target.showAllSteps && expandTurnActivity(groupPreviewAllKey(target.turnId, target.groupKey))) {
                    opened = true;
                }
                return opened;
            }
            return expandTurnActivity(target.turnId);
        }
        const turnId = collapsibleTurnByMessageId.get(messageId);
        if (!turnId) return false;
        return expandTurnActivity(turnId);
    }, [collapsibleTurnByMessageId, expandTurnActivity, hiddenTargetByMessageId, hiddenTargetBySliceKey]);

    const findMessageElement = React.useCallback((messageId: string): HTMLElement | null => {
        const container = resolveScrollContainer();
        if (!container) {
            return null;
        }
        return container.querySelector(`[data-message-id="${messageId}"]:not([data-message-slice])`)
            ?? container.querySelector(`[data-message-id="${messageId}"]`);
    }, [resolveScrollContainer]);

    const findAnchorElement = React.useCallback((anchor: MessageViewportAnchor): HTMLElement | null => (
        anchor.slice && rowIndexByKey.has(`step:${anchor.messageId}:${anchor.slice}`)
            ? resolveScrollContainer()?.querySelector<HTMLElement>(`[data-message-id="${anchor.messageId}"][data-message-slice="${anchor.slice}"]`) ?? null
            : findMessageElement(anchor.messageId)
    ), [findMessageElement, resolveScrollContainer, rowIndexByKey]);

    const scrollHistoryIndexIntoView = React.useCallback((index: number) => {
        if (index < 0 || index >= rows.length) {
            return false;
        }

        const list = listRef.current;
        if (!list) {
            return false;
        }

        void list.scrollToIndex({ index, animated: false, viewPosition: 0 });
        return true;
    }, [listRef, rows.length]);

    const { cancelNavigationRef, settleNavigationTarget } = useNavigationSettle(sessionKey, resolveScrollContainer);

    const stopPendingCancelRef = React.useRef<(() => void) | null>(null);
    const clearPendingReveal = React.useCallback(() => {
        pendingRevealRef.current = null;
        stopPendingCancelRef.current?.();
        stopPendingCancelRef.current = null;
    }, []);
    const startPendingReveal = React.useCallback((reveal: PendingReveal) => {
        clearPendingReveal();
        pendingRevealRef.current = reveal;
        const container = resolveScrollContainer();
        if (!container) return;
        const stop = listenForNavigationCancel(container, clearPendingReveal);
        stopPendingCancelRef.current = stop;
    }, [clearPendingReveal, resolveScrollContainer]);

    const scrollMessageElementIntoView = React.useCallback((messageId: string, behavior: ScrollBehavior = 'auto', slice?: string) => {
        const container = resolveScrollContainer();
        if (!container) {
            return false;
        }
        const messageElement = slice
            ? container.querySelector<HTMLElement>(`[data-message-id="${messageId}"][data-message-slice="${slice}"]`) ?? findMessageElement(messageId)
            : findMessageElement(messageId);
        if (!messageElement) {
            return false;
        }

        const containerRect = container.getBoundingClientRect();
        const messageRect = messageElement.getBoundingClientRect();
        const offset = 50;
        const top = messageRect.top - containerRect.top + container.scrollTop - offset;
        container.scrollTo({ top, behavior });
        return true;
    }, [findMessageElement, resolveScrollContainer]);

    const alignViewportAnchor = React.useCallback((anchor: MessageViewportAnchor): ViewportAnchorAlignment => {
        const index = anchorRowIndex(anchor);
        const container = resolveScrollContainer();
        if (index === undefined || !container) {
            return 'missing';
        }
        if (revealFoldedTarget(anchor.messageId, anchor.slice)) {
            startPendingReveal({
                sessionKey,
                messageId: anchor.messageId,
                slice: anchor.slice,
                behavior: 'auto',
                offsetTop: anchor.offsetTop,
            });
            scrollHistoryIndexIntoView(index);
            return 'moved';
        }

        const element = findAnchorElement(anchor);
        if (!element) {
            return scrollHistoryIndexIntoView(index) ? 'moved' : 'missing';
        }
        const delta = element.getBoundingClientRect().top
            - container.getBoundingClientRect().top
            - anchor.offsetTop;
        if (Math.abs(delta) <= 0.5) {
            return 'aligned';
        }
        const before = container.scrollTop;
        container.scrollTop += delta;
        return Math.abs(container.scrollTop - before) < 0.5 ? 'aligned' : 'moved';
    }, [anchorRowIndex, findAnchorElement, resolveScrollContainer, revealFoldedTarget, scrollHistoryIndexIntoView, sessionKey, startPendingReveal]);

    React.useLayoutEffect(() => {
        const pending = pendingRevealRef.current;
        if (pending) {
            if (pending.sessionKey !== sessionKey) {
                clearPendingReveal();
            } else if (!revealFoldedTarget(pending.messageId, pending.slice)) {
                clearPendingReveal();
                const index = (pending.slice ? rowIndexByKey.get(`step:${pending.messageId}:${pending.slice}`) : undefined)
                    ?? messageIndexMap.get(pending.messageId);
                if (index !== undefined) {
                    const findTarget = () => findAnchorElement({ messageId: pending.messageId, slice: pending.slice, offsetTop: pending.offsetTop });
                    const didScroll = (pending.offsetTop === 50 && scrollMessageElementIntoView(pending.messageId, pending.behavior, pending.slice))
                        || scrollHistoryIndexIntoView(index);
                    if (didScroll && pending.behavior !== 'smooth') {
                        settleNavigationTarget(findTarget, pending.offsetTop);
                    }
                }
            }
        }
        if (!ref) {
            return;
        }

        const handle: MessageListHandle = {
            scrollToTurnId: (turnId: string, options?: { behavior?: ScrollBehavior }) => {
                cancelNavigationRef.current?.();
                clearPendingReveal();
                const behavior = options?.behavior ?? 'auto';
                const index = turnIndexMap.get(turnId);
                if (index === undefined) {
                    return false;
                }

                const container = resolveScrollContainer();
                if (!container) {
                    return false;
                }
                const findTurnElement = () => container.querySelector<HTMLElement>(`[data-turn-id="${turnId}"]`);
                const turnElement = findTurnElement();
                if (turnElement) {
                    turnElement.scrollIntoView({ behavior, block: 'start' });
                    if (behavior !== 'smooth') settleNavigationTarget(findTurnElement, 0);
                    return true;
                }

                if (!scrollHistoryIndexIntoView(index)) {
                    return false;
                }
                if (behavior !== 'smooth') settleNavigationTarget(findTurnElement, 0);
                return true;
            },

            scrollToMessageId: (messageId: string, options?: { behavior?: ScrollBehavior }) => {
                cancelNavigationRef.current?.();
                clearPendingReveal();
                const behavior = options?.behavior ?? 'auto';
                const index = messageIndexMap.get(messageId);
                if (index === undefined) {
                    return false;
                }

                if (revealFoldedTarget(messageId)) {
                    startPendingReveal({ sessionKey, messageId, behavior, offsetTop: 50 });
                    return true;
                }
                const didScroll = scrollMessageElementIntoView(messageId, behavior)
                    || scrollHistoryIndexIntoView(index);
                if (didScroll && behavior !== 'smooth') {
                    settleNavigationTarget(() => findMessageElement(messageId), 50);
                }
                return didScroll;
            },

            holdViewportAnchor: (anchor) => {
                settleNavigationTarget(() => findAnchorElement(anchor), anchor.offsetTop);
            },

            isHistoryVirtualized: () => true,

            captureViewportAnchor: () => {
                const container = resolveScrollContainer();
                return container ? captureMessageViewportAnchor(container) : null;
            },

            restoreViewportAnchor: (anchor) => alignViewportAnchor(anchor) !== 'missing',

            alignViewportAnchor,

            hasMessageRow: (messageId) => messageIndexMap.has(messageId),

            scrollToBottom: () => {
                clearPendingReveal();
                const list = listRef.current;
                if (list) {
                    void list.scrollToEnd({ animated: false });
                    return;
                }
                const container = resolveScrollContainer();
                if (!container) return;
                container.scrollTop = container.scrollHeight + 4096;
            },
        };

        if (typeof ref === 'function') {
            ref(handle);
            return () => {
                ref(null);
            };
        }

        const objectRef = ref;
        objectRef.current = handle;
        return () => {
            if (objectRef.current === handle) objectRef.current = null;
        };
    }, [alignViewportAnchor, cancelNavigationRef, clearPendingReveal, findAnchorElement, findMessageElement, indexes, listRef, messageIndexMap, resolveScrollContainer, revealFoldedTarget, rowIndexByKey, rows, scrollHistoryIndexIntoView, scrollMessageElementIntoView, sessionKey, settleNavigationTarget, startPendingReveal, turnIndexMap, ref]);
};
