import React from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import type { GitIdentityProfile } from '@/lib/api/types';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { describeIdentityApplicability, identityDisplayName, type IdentityApplicability } from '@/lib/gitIdentity';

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
