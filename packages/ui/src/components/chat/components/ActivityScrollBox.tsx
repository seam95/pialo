import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useActivityScrollBox } from '@/hooks/useActivityScrollBox';
import { useWaitingBlink } from '@/hooks/useDurationTicker';
import { useDeviceInfo } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { ActivityScrollBoxContext } from './activityScrollContext';

export interface ActivityScrollBoxProps {
    children: React.ReactNode;
    autoFollow?: boolean;
    scrollId?: string;
    stepCount?: number;
    headerSummary?: React.ReactNode;
    className?: string;
    contentClassName?: string;
}

const ScrollToBottomPillButton: React.FC<{
    visible: boolean;
    unreadCount: number;
    isMobile: boolean;
    label: string;
    onClick: () => void;
}> = ({ visible, unreadCount, isMobile, label, onClick }) => {
    const button = (
        <button
            type="button"
            onClick={onClick}
            aria-label={label}
            aria-hidden={!visible}
            tabIndex={visible ? 0 : -1}
            className={cn(
                'tr-surface-floating inline-flex items-center justify-center rounded-full [corner-shape:round]',
                'border border-black/[0.06] dark:border-white/[0.08]',
                'shadow-[0_2px_6px_-2px_rgb(0_0_0_/_0.10)] dark:shadow-[0_2px_6px_-2px_rgb(0_0_0_/_0.35)]',
                'text-muted-foreground hover:text-foreground transition-opacity duration-150',
                isMobile ? 'h-9 min-w-9' : 'h-7 min-w-7',
                unreadCount > 0 && 'gap-1 px-2',
                visible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
            )}
        >
            <Icon name="arrow-down" className={isMobile ? 'size-4 shrink-0' : 'size-3.5 shrink-0'} />
            {unreadCount > 0 ? (
                <span className="font-mono text-xs font-medium tabular-nums text-[var(--status-info)]">
                    {unreadCount}
                </span>
            ) : null}
        </button>
    );

    if (isMobile) return button;

    return (
        <Tooltip>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent side="top" sideOffset={6}>{label}</TooltipContent>
        </Tooltip>
    );
};

export const ActivityScrollBox: React.FC<ActivityScrollBoxProps> = ({
    children,
    autoFollow = false,
    scrollId,
    stepCount = 0,
    headerSummary,
    className,
    contentClassName,
}) => {
    const { t } = useI18n();
    const { isMobile } = useDeviceInfo();

    const {
        scrollRef,
        contentRef,
        showScrollToBottom,
        unreadCount,
        scrollToBottom,
        onWheel,
        onTouchStart,
        onTouchMove,
        onTouchEnd,
        onTouchCancel,
        onScroll,
    } = useActivityScrollBox({ autoFollow, stepCount });

    const waitingBlink = useWaitingBlink(Boolean(autoFollow && headerSummary));

    const maxHeightClass = isMobile
        ? 'max-h-[min(420px,56vh)]'
        : 'max-h-[min(540px,62vh)]';

    return (
        <div className="relative min-w-0">
            {autoFollow && headerSummary ? (
                <div data-activity-header="true" className="flex items-center gap-2 pb-1 text-[var(--tools-description)]">
                    <div className="flex min-w-0 items-center gap-1.5 typography-meta">
                        <span
                            aria-hidden="true"
                            className={cn('size-1.5 shrink-0 rounded-full bg-[var(--status-info)]', waitingBlink)}
                        />
                        <span className="flex min-w-0 items-center gap-1.5 truncate">{headerSummary}</span>
                    </div>
                </div>
            ) : null}
            <div className="relative min-w-0">
                <ScrollableOverlay
                    ref={scrollRef}
                    id={scrollId}
                    outerClassName={className}
                    className={cn(maxHeightClass, 'min-w-0')}
                    useScrollShadow
                    scrollShadowSurface="var(--background)"
                    scrollShadowSize={28}
                    disableHorizontal
                    fillContainer={false}
                    userIntentOnly={autoFollow}
                    data-scrollable="true"
                    data-activity-scroll-box="true"
                    onWheel={onWheel}
                    onTouchStart={onTouchStart}
                    onTouchMove={onTouchMove}
                    onTouchEnd={onTouchEnd}
                    onTouchCancel={onTouchCancel}
                    onScroll={onScroll}
                >
                    <ActivityScrollBoxContext.Provider value={true}>
                        <div ref={contentRef} className={cn('min-w-0', contentClassName)}>
                            {children}
                        </div>
                    </ActivityScrollBoxContext.Provider>
                </ScrollableOverlay>
                {autoFollow ? (
                    <div className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex justify-center">
                        <ScrollToBottomPillButton
                            visible={showScrollToBottom}
                            unreadCount={unreadCount}
                            isMobile={isMobile}
                            label={t('chat.scrollToBottom.aria')}
                            onClick={scrollToBottom}
                        />
                    </div>
                ) : null}
            </div>
        </div>
    );
};
