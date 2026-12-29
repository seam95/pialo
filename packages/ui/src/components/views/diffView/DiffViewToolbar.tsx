import React from 'react';
import { ContextPanelHeaderToolbar } from '@/components/layout/contextPanelHeaderSlot';
import { useInContextPanelHeader } from '@/components/layout/contextPanelHeaderSlotContext';
import { useDiffToolbarFit } from '../useDiffToolbarFit';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Icon } from '@/components/icon/Icon';
import { ToolbarButton } from '@/components/ui/action-toolbar';
import type { DiffViewMode } from '@/components/chat/message/types';
import type { GitIdentityProfile } from '@/lib/api/types';
import { describeIdentityApplicability, identityDisplayName, type IdentityApplicability } from '@/lib/gitIdentity';

const DIFF_TOOLBAR_VIEW_OPTIONS = ['tree', 'wrap', 'whitespace', 'layout'] as const;
type DiffToolbarMenuOption = typeof DIFF_TOOLBAR_VIEW_OPTIONS[number];

export interface DiffToolbarRepositoryMenu {
    onOpenHistory?: () => void;
    onOpenGraph?: () => void;
    onOpenStashes?: () => void;
    onOpenUpdateBranch?: () => void;
    onOpenReintegrateCommits?: () => void;
    activeIdentityProfile?: GitIdentityProfile | null;
    availableIdentities?: GitIdentityProfile[];
    onSelectIdentity?: (profile: GitIdentityProfile) => void;
    isApplyingIdentity?: boolean;
    identityApplicability?: (identity: GitIdentityProfile) => IdentityApplicability;
}

interface DiffViewToolbarProps {
    children: React.ReactNode;
    hasFiles: boolean;
    isMobileLayout: boolean;
    showSidebarToggle?: boolean;
    diffFileListMode: 'flat' | 'tree';
    setDiffFileListMode: (mode: 'flat' | 'tree') => void;
    diffWrapLines: boolean;
    setDiffWrapLines: (wrap: boolean) => void;
    diffWrapLinesStore: boolean;
    diffHideWhitespace: boolean;
    setDiffHideWhitespace: (hide: boolean) => void;
    currentLayoutForAllFiles: 'inline' | 'side-by-side' | null;
    handleHeaderLayoutChange: (mode: DiffViewMode) => void;
    repositoryMenu?: DiffToolbarRepositoryMenu;
}

export function DiffViewToolbar({
    children, hasFiles, isMobileLayout, showSidebarToggle = false, diffFileListMode, setDiffFileListMode,
    diffWrapLines, setDiffWrapLines, diffWrapLinesStore, diffHideWhitespace, setDiffHideWhitespace,
    currentLayoutForAllFiles, handleHeaderLayoutChange, repositoryMenu,
}: DiffViewToolbarProps) {
    const { t } = useI18n();
    const inPanelHeader = useInContextPanelHeader();
    const toolbarRef = React.useRef<HTMLDivElement | null>(null);
    useDiffToolbarFit(toolbarRef);
    const toolbarMenuOptions: ReadonlyArray<DiffToolbarMenuOption> = DIFF_TOOLBAR_VIEW_OPTIONS;
    const hasRepoActions = Boolean(
        repositoryMenu && (
            repositoryMenu.onOpenHistory
            || repositoryMenu.onOpenGraph
            || repositoryMenu.onOpenStashes
            || repositoryMenu.onOpenUpdateBranch
            || repositoryMenu.onOpenReintegrateCommits
        )
    );
    const hasIdentityMenu = Boolean(
        repositoryMenu?.onSelectIdentity && (repositoryMenu.availableIdentities?.length ?? 0) > 0
    );
    const showMoreMenu = hasFiles || hasRepoActions || hasIdentityMenu;

    const toolbarMenuItem = (option: DiffToolbarMenuOption) => {
        switch (option) {
            case 'tree':
                if (isMobileLayout) return null;
                return {
                    label: t('diffView.fileTree.showAsTree'),
                    icon: <Icon name="node-tree" className="size-4" />,
                    on: diffFileListMode === 'tree',
                    select: () => setDiffFileListMode(diffFileListMode === 'tree' ? 'flat' : 'tree'),
                };
            case 'wrap':
                return { label: t('diffView.actions.wrapLines'), icon: <Icon name="text-wrap" className="size-4" />, on: diffWrapLines, select: () => setDiffWrapLines(!diffWrapLinesStore) };
            case 'whitespace':
                return {
                    label: t('diffView.actions.hideWhitespace'),
                    icon: <Icon name="space" className="size-4" />,
                    on: diffHideWhitespace,
                    select: () => setDiffHideWhitespace(!diffHideWhitespace),
                };
            case 'layout': {
                if (!currentLayoutForAllFiles) return null;
                const sideBySide = currentLayoutForAllFiles === 'side-by-side';
                return {
                    label: t('diffView.layout.sideBySide'),
                    icon: <Icon name="layout-column" className="size-4" />,
                    on: sideBySide,
                    select: () => handleHeaderLayoutChange(sideBySide ? 'unified' : 'side-by-side'),
                };
            }
        }
    };
    return (
        <ContextPanelHeaderToolbar>
            <div ref={toolbarRef} className={cn('flex min-w-0 items-center gap-1.5', inPanelHeader ? 'flex-1 py-1 pe-1' : 'h-10 shrink-0 border-b border-edge-muted bg-background px-2')}>
                {children}
                {hasFiles && !isMobileLayout && currentLayoutForAllFiles ? (
                    <div
                        role="group"
                        aria-label={t('diffView.toolbar.viewSection')}
                        className="tr-recessed flex h-7 shrink-0 items-center rounded-md p-0.5"
                    >
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <button
                                    type="button"
                                    aria-label={t('diffView.layout.unified')}
                                    aria-pressed={currentLayoutForAllFiles === 'inline'}
                                    onClick={() => handleHeaderLayoutChange('unified')}
                                    className={cn(
                                        'flex h-6 w-6 items-center justify-center rounded-sm transition-[background-color,color,opacity,transform] duration-150 ease-out active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                        currentLayoutForAllFiles === 'inline'
                                            ? 'tr-raised bg-background text-foreground'
                                            : 'text-muted-foreground hover:text-foreground',
                                    )}
                                >
                                    <Icon name="file-list-2" className="size-3.5" />
                                </button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" sideOffset={6}>{t('diffView.layout.unified')}</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <button
                                    type="button"
                                    aria-label={t('diffView.layout.sideBySide')}
                                    aria-pressed={currentLayoutForAllFiles === 'side-by-side'}
                                    onClick={() => handleHeaderLayoutChange('side-by-side')}
                                    className={cn(
                                        'flex h-6 w-6 items-center justify-center rounded-sm transition-[background-color,color,opacity,transform] duration-150 ease-out active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                        currentLayoutForAllFiles === 'side-by-side'
                                            ? 'tr-raised bg-background text-foreground'
                                            : 'text-muted-foreground hover:text-foreground',
                                    )}
                                >
                                    <Icon name="layout-column" className="size-3.5" />
                                </button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" sideOffset={6}>{t('diffView.layout.sideBySide')}</TooltipContent>
                        </Tooltip>
                    </div>
                ) : null}
                {showSidebarToggle && !isMobileLayout && hasFiles ? (
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <ToolbarButton
                                label={t('diffView.toolbar.toggleSidebar')}
                                icon="layout-left"
                                pressed={diffFileListMode === 'tree'}
                                onClick={() => setDiffFileListMode(diffFileListMode === 'tree' ? 'flat' : 'tree')}
                                className="flex-shrink-0"
                            />
                        </TooltipTrigger>
                        <TooltipContent side="bottom" sideOffset={6}>{t('diffView.toolbar.toggleSidebar')}</TooltipContent>
                    </Tooltip>
                ) : null}
                {showMoreMenu && (
                    <DropdownMenu>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <span className="diff-toolbar__more flex-shrink-0">
                                    <DropdownMenuTrigger asChild>
                                        <ToolbarButton label={t('diffView.actions.moreActions')} icon="more" />
                                    </DropdownMenuTrigger>
                                </span>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" sideOffset={6}>{t('diffView.actions.moreActions')}</TooltipContent>
                        </Tooltip>
                        <DropdownMenuContent align="end" className="min-w-56">
                            {hasRepoActions && repositoryMenu ? (
                                <>
                                    <DropdownMenuLabel>{t('diffView.toolbar.repositorySection')}</DropdownMenuLabel>
                                    {repositoryMenu.onOpenHistory ? (
                                        <DropdownMenuItem className="flex items-center gap-2" onSelect={repositoryMenu.onOpenHistory}>
                                            <Icon name="history" className="size-4" />
                                            <span>{t('gitView.history.title')}</span>
                                        </DropdownMenuItem>
                                    ) : null}
                                    {repositoryMenu.onOpenGraph ? (
                                        <DropdownMenuItem className="flex items-center gap-2" onSelect={repositoryMenu.onOpenGraph}>
                                            <Icon name="git-branch" className="size-4" />
                                            <span>{t('gitView.graph.title')}</span>
                                        </DropdownMenuItem>
                                    ) : null}
                                    {repositoryMenu.onOpenStashes ? (
                                        <DropdownMenuItem className="flex items-center gap-2" onSelect={repositoryMenu.onOpenStashes}>
                                            <Icon name="archive-stack" className="size-4" />
                                            <span>{t('gitView.stashes.title')}</span>
                                        </DropdownMenuItem>
                                    ) : null}
                                    {repositoryMenu.onOpenUpdateBranch ? (
                                        <DropdownMenuItem className="flex items-center gap-2" onSelect={repositoryMenu.onOpenUpdateBranch}>
                                            <Icon name="git-merge" className="size-4" />
                                            <span>{t('gitView.header.updateBranch')}</span>
                                        </DropdownMenuItem>
                                    ) : null}
                                    {repositoryMenu.onOpenReintegrateCommits ? (
                                        <DropdownMenuItem className="flex items-center gap-2" onSelect={repositoryMenu.onOpenReintegrateCommits}>
                                            <Icon name="split-cells-horizontal" className="size-4" />
                                            <span>{t('gitView.integrate.title')}</span>
                                        </DropdownMenuItem>
                                    ) : null}
                                </>
                            ) : null}
                            {hasIdentityMenu && repositoryMenu?.onSelectIdentity ? (
                                <>
                                    {hasRepoActions ? <DropdownMenuSeparator /> : null}
                                    <DropdownMenuSub>
                                        <DropdownMenuSubTrigger className="flex items-center gap-2">
                                            <Icon name={repositoryMenu.isApplyingIdentity ? 'loader-4' : 'user-3'} className={cn('size-4', repositoryMenu.isApplyingIdentity && 'animate-spin')} />
                                            <span className="min-w-0 flex-1 truncate">
                                                {repositoryMenu.activeIdentityProfile
                                                    ? identityDisplayName(repositoryMenu.activeIdentityProfile, t)
                                                    : t('diffView.toolbar.identitySection')}
                                            </span>
                                        </DropdownMenuSubTrigger>
                                        <DropdownMenuSubContent className="w-64 overflow-y-auto">
                                            <DropdownMenuLabel>{t('diffView.toolbar.identitySection')}</DropdownMenuLabel>
                                            {(repositoryMenu.availableIdentities ?? []).map((profile) => {
                                                const isSelected = repositoryMenu.activeIdentityProfile?.id === profile.id;
                                                const fit = repositoryMenu.identityApplicability?.(profile) ?? { applicable: true as const };
                                                return (
                                                    <DropdownMenuItem
                                                        key={profile.id}
                                                        disabled={!fit.applicable || repositoryMenu.isApplyingIdentity}
                                                        onSelect={() => repositoryMenu.onSelectIdentity?.(profile)}
                                                    >
                                                        <span className="flex min-w-0 flex-1 flex-col">
                                                            <span className="typography-ui-label text-foreground truncate">
                                                                {identityDisplayName(profile, t)}
                                                            </span>
                                                            <span className="typography-meta text-muted-foreground truncate">
                                                                {!fit.applicable
                                                                    ? describeIdentityApplicability(fit, t)
                                                                    : profile.userEmail || t('gitView.identity.systemNoAuthor')}
                                                            </span>
                                                        </span>
                                                        {isSelected ? <Icon name="check" className="ms-auto size-4 shrink-0 text-foreground" /> : null}
                                                    </DropdownMenuItem>
                                                );
                                            })}
                                        </DropdownMenuSubContent>
                                    </DropdownMenuSub>
                                </>
                            ) : null}
                            {hasFiles ? (
                                <>
                                    {(hasRepoActions || hasIdentityMenu) ? (
                                        <>
                                            <DropdownMenuSeparator />
                                            <DropdownMenuLabel>{t('diffView.toolbar.viewSection')}</DropdownMenuLabel>
                                        </>
                                    ) : null}
                                    {toolbarMenuOptions.map((option) => {
                                        const item = toolbarMenuItem(option);
                                        if (!item) return null;
                                        return (
                                            <DropdownMenuItem key={option} className="flex items-center gap-2" onClick={item.select}>
                                                {item.icon}
                                                <span className="min-w-0 truncate typography-ui-label text-foreground">{item.label}</span>
                                                {item.on ? <Icon name="check" className="ms-auto size-4 text-foreground" /> : null}
                                            </DropdownMenuItem>
                                        );
                                    })}
                                </>
                            ) : null}
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
            </div>
        </ContextPanelHeaderToolbar>
    );
}
