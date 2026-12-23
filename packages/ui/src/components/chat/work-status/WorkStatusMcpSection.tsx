import React from 'react';
import type { McpServerView } from '@pialo/contracts';

import { Switch } from '@/components/ui/switch';
import { useMcpSettings } from '@/hooks/useMcpSettings';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

import { useListFold } from './listFold';
import { useReportWorkStatusPresence } from './presenceContext';
import {
  WorkStatusCollapsibleSection,
  WorkStatusFoldRow,
  WorkStatusRow,
} from './WorkStatusPrimitives';

type Props = {
  sessionId: string | null;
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

export const WorkStatusMcpSection: React.FC<Props> = ({ sessionId, directory }) => {
  const { t } = useI18n();
  const { status, setEnabled } = useMcpSettings(directory);
  const [disabledOpen, toggleDisabled] = useListFold(sessionId);

  const servers = status?.servers ?? [];
  const visible = Boolean(directory) && servers.length > 0;
  useReportWorkStatusPresence('mcp', visible);

  if (!visible) return null;

  const activeServers = servers.filter((server) => server.enabled);
  const disabledServers = servers.filter((server) => !server.enabled);

  const renderServer = (server: McpServerView) => {
    const globallyLocked = server.globalEnabled === false;
    const statusHint = server.state === 'needs-auth'
      ? t('chat.workStatus.mcp.needsAuth')
      : server.state === 'failed'
        ? t('chat.workStatus.mcp.failed')
        : server.temporary
          ? t('settings.mcp.workbench.temporaryBadge')
          : null;

    return (
      <WorkStatusRow
        key={`${server.scope}:${server.name}`}
        leading={(
          <span
            aria-hidden
            className={cn('size-1.5 shrink-0 rounded-full', STATE_DOT_CLASS[server.state])}
          />
        )}
        label={(
          <span className={cn(!server.enabled && 'text-muted-foreground')}>
            {server.name}
          </span>
        )}
        value={(
          <>
            {statusHint ? (
              <span className={cn(
                'text-[0.6875rem]',
                server.state === 'failed' && 'text-[var(--status-error-text)]',
                server.state === 'needs-auth' && 'text-[var(--status-warning-text)]',
                server.state !== 'failed' && server.state !== 'needs-auth' && 'text-muted-foreground',
              )}>
                {statusHint}
              </span>
            ) : null}
            <Switch
              size="sm"
              checked={server.enabled}
              disabled={globallyLocked}
              aria-label={t('chat.workStatus.mcp.toggle', { name: server.name })}
              onCheckedChange={(checked: boolean) => void setEnabled(server.name, checked)}
            />
          </>
        )}
        tooltip={server.detail ?? server.targetLabel}
      />
    );
  };

  return (
    <WorkStatusCollapsibleSection
      id="mcp"
      title={t('chat.workStatus.section.mcp')}
      icon="server"
      defaultExpanded
      summary={`${activeServers.length}/${servers.length}`}
    >
      <div className="space-y-0.5">
        {activeServers.map(renderServer)}
        {disabledServers.length > 0 ? (
          <>
            {disabledOpen ? (
              <div className="tr-status-reveal flex flex-col">
                {disabledServers.map(renderServer)}
              </div>
            ) : null}
            <WorkStatusFoldRow
              open={disabledOpen}
              onToggle={toggleDisabled}
              label={t('chat.workStatus.mcp.disabledCount', { count: disabledServers.length })}
            />
          </>
        ) : null}
      </div>
    </WorkStatusCollapsibleSection>
  );
};
