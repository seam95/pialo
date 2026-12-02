import React from 'react';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { cn } from '@/lib/utils';

interface SettingsSidebarLayoutProps {
  header?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  variant?: 'sidebar' | 'background';
}

export const SettingsSidebarLayout: React.FC<SettingsSidebarLayoutProps> = ({
  header,
  footer,
  children,
  className,
  variant = 'sidebar',
}) => {

  const bgClass = variant === 'background'
    ? 'bg-background'
    : 'bg-sidebar';

  const surface = variant === 'background'
    ? 'var(--background)'
    : 'var(--sidebar)';

  return (
    <div
      className={cn(
        'flex h-full flex-col',
        bgClass,
        className
      )}
    >
      {header}

      <div className="relative flex flex-1 min-h-0 flex-col">
        <ScrollableOverlay
          outerClassName="flex-1 min-h-0"
          className="space-y-0.5 px-3 py-2 overflow-x-hidden"
          useScrollShadow
          scrollShadowSurface={surface}
        >
          {children}
        </ScrollableOverlay>
      </div>

      {footer}
    </div>
  );
};
