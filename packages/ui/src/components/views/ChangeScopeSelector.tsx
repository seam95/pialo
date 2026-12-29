import React from 'react';
import { Icon } from '@/components/icon/Icon';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { useSegmentedIndicator } from '@/hooks/useSegmentedIndicator';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { PendingDiffScope } from '@/stores/useUIStore';

interface ChangeScopeSelectorProps {
    scope: PendingDiffScope;
    workingCount: number;
    stagedCount?: number;
    workspaceCount?: number;
    turnCount: number | null;
    branchCount: number | null;
    commitCount: number | null;
    showCommitOption: boolean;
    showBranchOption: boolean;
    layout?: 'dropdown' | 'segmented';
    onScopeChange?: (scope: PendingDiffScope) => void;
}

type ScopeItem = {
    value: 'turn' | 'working' | 'commit' | 'branch';
    label: string;
    count: number | null;
};

const SegmentedScopeBar: React.FC<{
    items: readonly ScopeItem[];
    active: ScopeItem['value'];
    ariaLabel: string;
    onSelect: (value: ScopeItem['value']) => void;
}> = ({ items, active, ariaLabel, onSelect }) => {
    const { direction } = useI18n();
    const [pressing, setPressing] = React.useState(false);
    const itemsKey = items.map((item) => `${item.value}:${item.label}:${item.count ?? ''}`).join('|');
    const { containerRef, setItemRef, indicator, animate } = useSegmentedIndicator(active, itemsKey, direction);

    return (
        <div
            ref={containerRef}
            role="radiogroup"
            aria-label={ariaLabel}
            onPointerDown={() => setPressing(true)}
            onPointerUp={() => setPressing(false)}
            onPointerLeave={() => setPressing(false)}
            onPointerCancel={() => setPressing(false)}
            className="tr-recessed relative inline-flex h-7 shrink-0 items-center rounded-md p-0.5"
        >
            {indicator ? (
                <span
                    aria-hidden
                    // oxlint-disable-next-line pialo/no-physical-sides -- offsetLeft and offsetWidth measurements are physical coordinates
                    className="tr-raised pointer-events-none absolute inset-y-0.5 left-0 rounded-sm bg-background"
                    style={{
                        width: `${indicator.width}px`,
                        transform: `translate3d(${indicator.x}px, 0, 0) scale(${pressing ? 0.97 : 1})`,
                        transition: animate
                            ? 'transform var(--tr-motion-layout-duration) var(--tr-motion-layout-easing), opacity 150ms ease-out'
                            : 'none',
                    }}
                />
            ) : null}
            {items.map((item) => {
                const selected = item.value === active;
                return (
                    <button
                        key={item.value}
                        ref={(node) => setItemRef(item.value, node)}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => onSelect(item.value)}
                        className={cn(
                            'relative z-10 inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-sm px-2 typography-meta font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                            selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                        )}
                    >
                        <span>{item.label}</span>
                        {item.count !== null ? (
                            <span className="tabular-nums text-muted-foreground">
                                {item.count}
                            </span>
                        ) : null}
                    </button>
                );
            })}
        </div>
    );
};

export const ChangeScopeSelector = React.memo<ChangeScopeSelectorProps>(({
    scope,
    workingCount,
    workspaceCount,
    turnCount,
    branchCount,
    commitCount,
    showCommitOption,
    showBranchOption,
    layout = 'dropdown',
    onScopeChange,
}) => {
    const { t } = useI18n();
    const [open, setOpen] = React.useState(false);
    const normalizedScope: ScopeItem['value'] = scope === 'staged' ? 'working' : scope;
    const effectiveWorkspaceCount = workspaceCount ?? workingCount;
    const items = React.useMemo<ScopeItem[]>(() => {
        const list: ScopeItem[] = [
            { value: 'turn', label: t('diffView.scope.lastTurn'), count: turnCount },
            { value: 'working', label: t('diffView.scope.workspace'), count: effectiveWorkspaceCount },
        ];
        if (showCommitOption) {
            list.push({ value: 'commit', label: t('commitComparison.mode'), count: commitCount });
        }
        if (showBranchOption) {
            list.push({ value: 'branch', label: t('diffView.scope.branch'), count: branchCount });
        }
        return list;
    }, [branchCount, commitCount, effectiveWorkspaceCount, showBranchOption, showCommitOption, t, turnCount]);

    if (layout === 'segmented') {
        return (
            <SegmentedScopeBar
                items={items}
                active={normalizedScope}
                ariaLabel={t('diffView.scope.selectorAria')}
                onSelect={(value) => onScopeChange?.(value)}
            />
        );
    }

    const currentItem = items.find((item) => item.value === normalizedScope) ?? items[1] ?? items[0];
    const currentCount = currentItem?.count ?? null;
    const currentLabel = currentItem?.label ?? t('diffView.scope.workspace');

    return (
        <DropdownMenu open={open} onOpenChange={setOpen}>
            <HoverTooltip label={t('contextTooltips.diff.scope')} side="bottom">
                <DropdownMenuTrigger asChild>
                    <button
                        type="button"
                        className="flex h-7 flex-shrink-0 items-center gap-1.5 rounded-md px-2 typography-ui-label font-semibold text-foreground outline-none hover:bg-interactive-hover focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label={t('diffView.scope.selectorAria')}
                    >
                        <span className="whitespace-nowrap">
                            {currentLabel}{currentCount !== null && <span className="diff-toolbar__scope-count">: {currentCount}</span>}
                        </span>
                        <Icon name="arrow-down-s" className="size-4 flex-shrink-0 opacity-60" />
                    </button>
                </DropdownMenuTrigger>
            </HoverTooltip>
            <DropdownMenuContent align="start" className="w-44">
                <DropdownMenuRadioGroup
                    value={normalizedScope}
                    onValueChange={(value) => {
                        if (value === 'working' || value === 'turn' || value === 'branch' || value === 'commit') {
                            onScopeChange?.(value);
                            setOpen(false);
                        }
                    }}
                >
                    {items.map((item) => (
                        <DropdownMenuRadioItem key={item.value} value={item.value}>
                            <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
                                <span>{item.label}</span>
                                <span className="typography-meta text-muted-foreground">{item.count ?? '…'}</span>
                            </span>
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    );
});
