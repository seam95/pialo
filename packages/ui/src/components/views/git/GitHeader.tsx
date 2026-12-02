import React from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Icon } from "@/components/icon/Icon";
import type { IconName } from "@/components/icon/icons";
import { BranchSelector } from './BranchSelector';
import { WorktreeBranchDisplay } from './WorktreeBranchDisplay';
import { NestedRepoPicker } from './NestedRepoPicker';
import type {
  GitStatus,
  GitIdentityProfile,
  GitRemoteComparison,
} from '@/lib/api/types';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { describeIdentityApplicability, identityDisplayName, type IdentityApplicability } from '@/lib/gitIdentity';
import { useDeviceInfo } from '@/lib/device';
import { ContextPanelHeaderToolbar } from '@/components/layout/contextPanelHeaderSlot';
import { useInContextPanelHeader } from '@/components/layout/contextPanelHeaderSlotContext';
import { useToolbarFit } from '@/components/views/useDiffToolbarFit';
import { GIT_PANEL_HEADER_FIT } from './gitPanelHeaderFit';

interface GitHeaderProps {
  directory: string;
  status: GitStatus | null;
  localBranches: string[];
  remoteBranches: string[];
  branchInfo: Record<string, { ahead?: number; behind?: number }> | undefined;
  onCheckoutBranch: (branch: string) => void;
  onCreateBranch: (name: string) => Promise<void>;
  onRenameBranch?: (oldName: string, newName: string) => Promise<void>;
  activeIdentityProfile: GitIdentityProfile | null;
  availableIdentities: GitIdentityProfile[];
  onSelectIdentity: (profile: GitIdentityProfile) => void;
  isApplyingIdentity: boolean;
  identityAttention?: string | null;
  identityApplicability?: (identity: GitIdentityProfile) => IdentityApplicability;
  onIdentityMenuOpen?: () => void;
  isWorktreeMode: boolean;
  onOpenHistory?: () => void;
  onOpenGraph?: () => void;
  onOpenStashes?: () => void;
  onOpenUpdateBranch?: () => void;
  onOpenReintegrateCommits?: () => void;
  syncControls?: React.ReactNode;
  repositoryOptions?: string[];
  selectedRepository?: string | null;
  onSelectRepository?: (repository: string) => void;
  repositoryRoot?: string;
}

const IDENTITY_ICON_MAP: Record<string, IconName> = {
  branch: 'git-branch',
  briefcase: 'briefcase',
  house: 'home',
  graduation: 'graduation-cap',
  code: 'code',
  heart: 'heart',
  user: 'user-3',
  fingerprint: 'fingerprint',
};

const IDENTITY_COLOR_MAP: Record<string, string> = {
  keyword: 'var(--syntax-keyword)',
  error: 'var(--status-error)',
  string: 'var(--syntax-string)',
  function: 'var(--syntax-function)',
  type: 'var(--syntax-type)',
  success: 'var(--status-success)',
  info: 'var(--status-info)',
  warning: 'var(--status-warning)',
};

function getIdentityColor(token?: string | null) {
  if (!token) {
    return 'var(--primary)';
  }
  return IDENTITY_COLOR_MAP[token] || 'var(--primary)';
}

interface IdentityIconProps {
  icon?: string | null;
  className?: string;
  colorToken?: string | null;
  quiet?: boolean;
}

const IdentityIcon: React.FC<IdentityIconProps> = ({ icon, className, colorToken, quiet = false }) => {
  const iconName = IDENTITY_ICON_MAP[icon ?? 'branch'];
  const style = quiet ? undefined : { color: getIdentityColor(colorToken) };
  return (
    <Icon
      name={iconName ?? 'user-3'}
      className={className}
      style={style}
    />
  );
};

interface IdentityDropdownProps {
  activeProfile: GitIdentityProfile | null;
  identities: GitIdentityProfile[];
  onSelect: (profile: GitIdentityProfile) => void;
  isApplying: boolean;
  iconOnly?: boolean;
  attention?: string | null;
  applicability?: (identity: GitIdentityProfile) => IdentityApplicability;
  triggerClassName?: string;
  menuAlign?: 'start' | 'end';
  onOpen?: () => void;
  quiet?: boolean;
}

export const IdentityDropdown: React.FC<IdentityDropdownProps> = ({
  activeProfile,
  identities,
  onSelect,
  isApplying,
  iconOnly = false,
  attention = null,
  applicability,
  triggerClassName,
  menuAlign = 'end',
  onOpen,
  quiet = false,
}) => {
  const { t } = useI18n();
  const isDisabled = isApplying || identities.length === 0;

  return (
    <DropdownMenu onOpenChange={(open) => { if (open) onOpen?.(); }}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className={cn('min-w-0 max-w-[15rem] justify-start gap-1.5 px-2 py-1 typography-ui-label', triggerClassName)}
              style={quiet ? undefined : { color: getIdentityColor(activeProfile?.color) }}
              disabled={isDisabled}
              aria-label={t('gitView.header.identityTooltip')}
            >
              {isApplying ? (
                <Icon name="loader-4" className="size-4 animate-spin" />
              ) : (
                <IdentityIcon
                  icon={activeProfile?.icon}
                  colorToken={activeProfile?.color}
                  quiet={quiet}
                  className={cn('size-4', quiet && 'text-muted-foreground')}
                />
              )}
              {!iconOnly && (
                <span className="git-identity-label min-w-0 flex-1 truncate text-start">
                  {activeProfile ? identityDisplayName(activeProfile, t) : t('gitView.header.noIdentity')}
                </span>
              )}
              {attention ? (
                <Icon name="close-circle" className="size-3.5 shrink-0 text-[var(--status-error)]" />
              ) : null}
              <Icon name="arrow-down-s" className="size-4 opacity-60" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent sideOffset={8}>
          {attention ?? (iconOnly && activeProfile ? identityDisplayName(activeProfile, t) : t('gitView.header.identityTooltip'))}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align={menuAlign} className="w-64 overflow-y-auto">
        {identities.length === 0 ? (
          <div className="px-2 py-1.5">
            <p className="typography-meta text-muted-foreground">
              {t('gitView.header.noProfiles')}
            </p>
          </div>
        ) : (
          identities.map((profile) => {
            const isSelected = activeProfile?.id === profile.id;
            const fit = applicability?.(profile) ?? { applicable: true as const };
            return (
              <DropdownMenuItem key={profile.id} disabled={!fit.applicable} onSelect={() => onSelect(profile)}>
                <span className="flex items-center gap-2">
                  <IdentityIcon
                    icon={profile.icon}
                    colorToken={profile.color}
                    className="size-4"
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="typography-ui-label text-foreground">
                      {identityDisplayName(profile, t)}
                    </span>
                    <span className="typography-meta text-muted-foreground">
                      {!fit.applicable ? describeIdentityApplicability(fit, t)
                        : profile.userEmail || t('gitView.identity.systemNoAuthor')}
                    </span>
                  </span>
                  {isSelected ? (
                    <Icon name="check" className="ms-auto size-4 text-foreground" />
                  ) : null}
                </span>
              </DropdownMenuItem>
            );
          })
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

interface UpstreamStatusPillProps {
  comparison: GitRemoteComparison;
  trackingBranch: string | null;
  tooltipDelayMs?: number;
}

const UpstreamStatusPill: React.FC<UpstreamStatusPillProps> = ({
  comparison,
  trackingBranch,
  tooltipDelayMs = 1000,
}) => {
  const { t } = useI18n();
  const target = `${comparison.remote}/${comparison.branch}`;
  const isSynced = comparison.ahead === 0 && comparison.behind === 0;
  const tooltipText = trackingBranch
    ? t('gitView.header.upstreamTooltipTracking', { target, tracking: trackingBranch })
    : t('gitView.header.upstreamTooltip', { target });

  return (
    <Tooltip delayDuration={tooltipDelayMs}>
      <TooltipTrigger asChild>
        <div className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-md border border-[var(--interactive-border)] bg-[var(--surface-elevated)] px-2 typography-micro text-muted-foreground">
          <Icon name="git-branch" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate text-foreground/80">{target}</span>
          {isSynced ? (
            <span className="tabular-nums text-muted-foreground">{t('gitView.header.upstreamSynced')}</span>
          ) : (
            <span className="inline-flex items-center gap-1 tabular-nums">
              {comparison.ahead > 0 ? (
                <span className="text-[var(--status-info)]">↑{comparison.ahead}</span>
              ) : null}
              {comparison.behind > 0 ? (
                <span className="text-[var(--status-warning)]">↓{comparison.behind}</span>
              ) : null}
            </span>
          )}
        </div>
      </TooltipTrigger>
      <TooltipContent sideOffset={8}>{tooltipText}</TooltipContent>
    </Tooltip>
  );
};

export const GitHeader: React.FC<GitHeaderProps> = ({
  directory,
  status,
  localBranches,
  remoteBranches,
  branchInfo,
  onCheckoutBranch,
  onCreateBranch,
  onRenameBranch,
  activeIdentityProfile,
  availableIdentities,
  onSelectIdentity,
  isApplyingIdentity,
  identityAttention = null,
  identityApplicability: identityApplicabilityOf,
  onIdentityMenuOpen,
  isWorktreeMode,
  onOpenHistory,
  onOpenGraph,
  onOpenStashes,
  onOpenUpdateBranch,
  onOpenReintegrateCommits,
  syncControls,
  repositoryOptions,
  selectedRepository,
  onSelectRepository,
  repositoryRoot,
}) => {
  const inPanelHeader = useInContextPanelHeader();
  const { t } = useI18n();
  const { isMobile } = useDeviceInfo();
  const panelToolbarRef = React.useRef<HTMLDivElement | null>(null);
  useToolbarFit(panelToolbarRef, GIT_PANEL_HEADER_FIT);
  if (!status) {
    return null;
  }

  const repositoryOptionsForPicker = (repositoryOptions ?? []).filter(Boolean);

  const hasRepositoryViewItems = Boolean(
    onOpenHistory || onOpenGraph || onOpenStashes || onOpenUpdateBranch || onOpenReintegrateCommits
  );

  const managementButtons = (
    <div className="flex items-center gap-1 shrink-0">
      {hasRepositoryViewItems ? (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-7 px-0"
                  aria-label={t('gitView.header.repositoryViews')}
                >
                  <Icon name="more-fill" className="size-4" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent sideOffset={8}>{t('gitView.header.repositoryViews')}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end">
            {onOpenHistory ? (
              <DropdownMenuItem onSelect={onOpenHistory}>
                <Icon name="history" className="size-4" />
                {t('gitView.history.title')}
              </DropdownMenuItem>
            ) : null}
            {onOpenGraph ? (
              <DropdownMenuItem onSelect={onOpenGraph}>
                <Icon name="git-branch" className="size-4" />
                {t('gitView.graph.title')}
              </DropdownMenuItem>
            ) : null}
            {onOpenStashes ? (
              <DropdownMenuItem onSelect={onOpenStashes}>
                <Icon name="archive-stack" className="size-4" />
                {t('gitView.stashes.title')}
              </DropdownMenuItem>
            ) : null}
            {onOpenUpdateBranch ? (
              <DropdownMenuItem onSelect={onOpenUpdateBranch}>
                <Icon name="git-merge" className="size-4" />
                {t('gitView.header.updateBranch')}
              </DropdownMenuItem>
            ) : null}
            {onOpenReintegrateCommits ? (
              <DropdownMenuItem onSelect={onOpenReintegrateCommits}>
                <Icon name="split-cells-horizontal" className="size-4" />
                {t('gitView.integrate.title')}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );

  const upstreamStatusPill = status.upstreamComparison ? (
    <UpstreamStatusPill
      comparison={status.upstreamComparison}
      trackingBranch={status.tracking}
      tooltipDelayMs={1000}
    />
  ) : null;

  const identityControl = (
    <IdentityDropdown
      iconOnly
      activeProfile={activeIdentityProfile}
      identities={availableIdentities}
      onSelect={onSelectIdentity}
      isApplying={isApplyingIdentity}
      attention={identityAttention}
      onOpen={onIdentityMenuOpen}
      applicability={identityApplicabilityOf}
    />
  );

  const branchControls = (
    <div data-git-header-pickers="" className="flex min-w-0 flex-1 items-center gap-1">
      {isWorktreeMode && !isMobile ? (
        <WorktreeBranchDisplay
          currentBranch={status.current}
          onRename={onRenameBranch}
        />
      ) : (
        <BranchSelector
          directory={directory}
          currentBranch={status.current}
          localBranches={localBranches}
          remoteBranches={remoteBranches}
          branchInfo={branchInfo}
          currentBranchAhead={status.ahead}
          onCheckout={onCheckoutBranch}
          onCreate={onCreateBranch}
          switchBlockedNotice={(status.files?.length ?? 0) > 0 ? t('gitView.branch.switchBlockedNotice') : null}
        />
      )}
      {repositoryOptionsForPicker.length > 0 && onSelectRepository ? (
        <NestedRepoPicker
          repositories={repositoryOptionsForPicker}
          selectedRepository={selectedRepository ?? null}
          onSelectRepository={onSelectRepository}
          repositoryRoot={repositoryRoot}
        />
      ) : null}
    </div>
  );

  if (inPanelHeader) {
    return (
      <>
        <ContextPanelHeaderToolbar>
          <div ref={panelToolbarRef} className="@container/git-header flex min-w-0 flex-1 items-center gap-2 pe-1">
            {branchControls}
            {syncControls}
            {managementButtons}
          </div>
        </ContextPanelHeaderToolbar>
        <header className="flex h-10 min-w-0 items-center gap-2 px-3">
          <div className="shrink-0">{identityControl}</div>
          <div className="min-w-0 flex-1" />
          {upstreamStatusPill ? (
            <div className="min-w-0 shrink">{upstreamStatusPill}</div>
          ) : null}
        </header>
      </>
    );
  }

  return (
    <header className="@container/git-header border-b border-edge-muted px-3 py-2 bg-transparent">
      <div className="flex items-center justify-between gap-2 min-w-0">
        {branchControls}
        <div className="flex shrink-0 items-center gap-1">
          {syncControls}
          {identityControl}
        </div>
      </div>

      <div className="mt-1.5 flex h-8 min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1" />
        {upstreamStatusPill ? (
          <div className="min-w-0 shrink">{upstreamStatusPill}</div>
        ) : null}
        {managementButtons}
      </div>
    </header>
  );
};
