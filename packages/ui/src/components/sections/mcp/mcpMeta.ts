import type { McpServerView } from '@pialo/contracts';

import type { IconName } from '@/components/icon/icons';
import type { I18nKey } from '@/lib/i18n/store';

export const MCP_STATE_DOT_CLASS = {
  connected: 'bg-[var(--status-success)]',
  connecting: 'bg-muted-foreground',
  idle: 'border border-muted-foreground/60',
  disabled: 'bg-muted-foreground/50',
  failed: 'bg-[var(--status-error)]',
  'needs-auth': 'bg-[var(--status-warning)]',
} satisfies Record<McpServerView['state'], string>;

export const MCP_STATE_TEXT_CLASS = {
  connected: 'text-muted-foreground',
  connecting: 'text-muted-foreground',
  idle: 'text-muted-foreground',
  disabled: 'text-muted-foreground',
  failed: 'text-[var(--status-error)]',
  'needs-auth': 'text-[var(--status-warning)]',
} satisfies Record<McpServerView['state'], string>;

export const MCP_TRANSPORT_ICON = {
  stdio: 'terminal',
  http: 'link',
  override: 'server',
} satisfies Record<McpServerView['transport'], IconName>;

export const MCP_STATE_LABEL_KEY = {
  connected: 'settings.mcp.workbench.state.connected',
  connecting: 'settings.mcp.workbench.state.connecting',
  idle: 'settings.mcp.workbench.state.idle',
  disabled: 'settings.mcp.workbench.state.disabled',
  failed: 'settings.mcp.workbench.state.failed',
  'needs-auth': 'settings.mcp.workbench.state.needsAuth',
} satisfies Record<McpServerView['state'], I18nKey>;
