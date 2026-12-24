import React from 'react';
import type { McpServerView } from '@pialo/contracts';

import { openMcpServerSettings } from '@/components/sections/shared/capabilityTrustNavigation';
import { useMcpSettings } from '@/hooks/useMcpSettings';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

import { useLeaveWorkStatus } from './leaveWorkStatus';
import { useReportWorkStatusPresence } from './presenceContext';
import {
  WorkStatusCollapsibleSection,
  WorkStatusRow,
} from './WorkStatusPrimitives';

type Props = {
  directory: string | null;
};

const STATE_DOT_CLASS = {
  connected: 'bg-[var(--status-success)]',
  connecting: 'bg-[var(--status-info)]',
  idle: 'bg-muted-foreground/50',
  disabled: 'bg-muted-foreground/30',
  failed: 'bg-[var(--status-error)]',
  'needs-auth': 'bg-[var(--status-warning)]',
} satisfies Record<McpServerView['state'], string>;

export const WorkStatusMcpSection: React.FC<Props> = ({ directory }) => {
  const { t } = useI18n();
  const leaveWorkStatus = useLeaveWorkStatus();
  const { status } = useMcpSettings(directory);

  const servers = status?.servers ?? [];
  const visible = Boolean(directory) && servers.length > 0;
  useReportWorkStatusPresence('mcp', visible);

  if (!visible) return null;

  return (
    <WorkStatusCollapsibleSection
      id="mcp"
      title={t('chat.workStatus.section.mcp')}
      icon="server"
      defaultExpanded
      summary={servers.length}
    >
      <div className="space-y-0.5">
        {servers.map((server) => (
          <WorkStatusRow
            key={`${server.scope}:${server.name}`}
            leading={(
              <span
                aria-hidden
                className={cn('size-1.5 shrink-0 rounded-full', STATE_DOT_CLASS[server.state])}
              />
            )}
            label={(
              <span className={cn(!server.enabled ? 'text-muted-foreground' : 'text-foreground')}>
                {server.name}
              </span>
            )}
            value={(
              <span className="text-[0.6875rem] font-normal text-muted-foreground">
                {server.scope === 'user'
                  ? t('chat.workStatus.mcp.scopeGlobal')
                  : t('chat.workStatus.mcp.scopeProject')}
              </span>
            )}
            tooltip={server.detail ?? server.targetLabel}
            onClick={() => {
              leaveWorkStatus?.();
              openMcpServerSettings({ scope: server.scope, name: server.name }, directory);
            }}
          />
        ))}
      </div>
    </WorkStatusCollapsibleSection>
  );
};
