import React from 'react';

import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { Button } from '@/components/ui/button';
import { SETTINGS_SECTION_TITLE_CLASS } from './SettingsSection';

interface CapabilityDetailBackButtonProps {
  label: string;
  disabled?: boolean;
  onBack: () => void;
}

export const CapabilityDetailBackButton: React.FC<CapabilityDetailBackButtonProps> = ({
  label,
  disabled,
  onBack,
}) => (
  <Button variant="ghost" size="sm" className="-ms-2 mb-4" disabled={disabled} onClick={onBack}>
    <Icon name="arrow-left-s" className="size-4" />
    {label}
  </Button>
);

interface CapabilityDetailHeaderProps {
  icon: IconName;
  title: React.ReactNode;
  titleDir?: 'ltr' | 'auto';
  badges?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}

export const CapabilityDetailHeader: React.FC<CapabilityDetailHeaderProps> = ({
  icon,
  title,
  titleDir,
  badges,
  description,
  actions,
}) => (
  <div className="flex items-start gap-3">
    <span className="tr-tile-inset mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg">
      <Icon name={icon} className="size-4 text-muted-foreground" />
    </span>
    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <h2 dir={titleDir} className={SETTINGS_SECTION_TITLE_CLASS}>{title}</h2>
        {badges}
      </div>
      {description != null ? (
        <div className="mt-1 typography-meta break-words text-muted-foreground">{description}</div>
      ) : null}
    </div>
    {actions != null ? (
      <div className="flex shrink-0 items-center gap-1.5">
        {actions}
      </div>
    ) : null}
  </div>
);
