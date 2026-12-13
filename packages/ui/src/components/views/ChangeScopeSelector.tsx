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
import { useI18n } from '@/lib/i18n';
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
    onScopeChange?: (scope: PendingDiffScope) => void;
}

export const ChangeScopeSelector = React.memo<ChangeScopeSelectorProps>(({
    scope,
    workingCount,
    workspaceCount,
    turnCount,
    branchCount,
    commitCount,
    showCommitOption,
    showBranchOption,
    onScopeChange,
}) => {
    const { t } = useI18n();
    const [open, setOpen] = React.useState(false);
    const normalizedScope: PendingDiffScope = scope === 'staged' ? 'working' : scope;
    const effectiveWorkspaceCount = workspaceCount ?? workingCount;
    const currentCount = normalizedScope === 'turn'
        ? turnCount
        : normalizedScope === 'branch'
            ? branchCount
            : normalizedScope === 'commit'
                ? commitCount
                : effectiveWorkspaceCount;
    const currentLabel = normalizedScope === 'turn'
        ? t('diffView.scope.lastTurn')
        : normalizedScope === 'branch'
            ? t('diffView.scope.branch')
            : normalizedScope === 'commit'
                ? t('commitComparison.mode')
                : t('diffView.scope.workspace');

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
                    <DropdownMenuRadioItem value="turn">
                        <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
                            <span>{t('diffView.scope.lastTurn')}</span>
                            <span className="typography-meta text-muted-foreground">{turnCount ?? '…'}</span>
                        </span>
                    </DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="working">
                        <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
                            <span>{t('diffView.scope.workspace')}</span>
                            <span className="typography-meta text-muted-foreground">{effectiveWorkspaceCount}</span>
                        </span>
                    </DropdownMenuRadioItem>
                    {showCommitOption && (
                        <DropdownMenuRadioItem value="commit">
                            <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
                                <span>{t('commitComparison.mode')}</span>
                                <span className="typography-meta text-muted-foreground">{commitCount ?? '…'}</span>
                            </span>
                        </DropdownMenuRadioItem>
                    )}
                    {showBranchOption ? (
                        <DropdownMenuRadioItem value="branch">
                            <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
                                <span>{t('diffView.scope.branch')}</span>
                                <span className="typography-meta text-muted-foreground">{branchCount ?? '…'}</span>
                            </span>
                        </DropdownMenuRadioItem>
                    ) : null}
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    );
});
