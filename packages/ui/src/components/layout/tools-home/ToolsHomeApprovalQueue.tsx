import React from 'react';
import { toast } from 'sonner';
import { z } from 'zod';

import { FormCard } from '@/components/chat/FormCard';
import { PermissionCard } from '@/components/chat/PermissionCard';
import { permissionSummaryMetadataSchema, summarizePermission } from '@/components/chat/permissionSummary';
import { SubagentStatusGlyph } from '@/components/chat/subagents/SubagentStatusGlyph';
import type { SubagentRow } from '@/components/chat/work-status/useSubagentRows';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import type { FormRequest } from '@/lib/pi/model';
import { cn, formatPathForDisplay } from '@/lib/utils';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import * as sessionActions from '@/sync/session-actions';
import type { PermissionReply, PermissionRequest } from '@/types/permission';

type PendingApprovalItem =
  | { kind: 'permission'; key: string; subagentTitle: string; permission: PermissionRequest }
  | { kind: 'form'; key: string; subagentTitle: string; form: FormRequest };

type ToolsHomeApprovalQueueProps = {
  rows: readonly SubagentRow[];
  permissions: Readonly<Record<string, PermissionRequest[] | undefined>>;
  forms: Readonly<Record<string, FormRequest[] | undefined>>;
  effectiveDirectory: string;
  visible: boolean;
};

const permissionCommandMetadataSchema = z.object({
  command: z.string().optional(),
  cmd: z.string().optional(),
  script: z.string().optional(),
}).catch({});

const readPermissionPreview = (permission: PermissionRequest, homeDirectory: string | null): string => {
  const tool = (permission.action || '').toLowerCase();
  const metadata = permission.metadata ?? {};
  if (tool === 'shell' || tool === 'bash' || tool === 'shell_command') {
    const parsed = permissionCommandMetadataSchema.parse(metadata);
    const cmd = parsed.command?.trim() || parsed.cmd?.trim() || parsed.script?.trim() || (permission.resources ?? [])[0] || '';
    return cmd.split(/\r?\n/, 1)[0]?.trim() ?? '';
  }
  const summary = summarizePermission(
    permission.action || 'unknown',
    permission.resources ?? [],
    permissionSummaryMetadataSchema.parse(metadata),
    Object.keys(metadata).length > 0,
  );
  const firstTarget = summary.targets[0];
  if (!firstTarget) return '';
  return firstTarget.isPath ? formatPathForDisplay(firstTarget.value, homeDirectory) : firstTarget.value;
};

const CompactPermissionRow: React.FC<{
  item: Extract<PendingApprovalItem, { kind: 'permission' }>;
  expanded: boolean;
  onToggle: () => void;
  visible: boolean;
}> = ({ item, expanded, onToggle, visible }) => {
  const { t } = useI18n();
  const homeDirectory = useDirectoryStore((state) => state.homeDirectory);
  const [responding, setResponding] = React.useState(false);
  const inFlightRef = React.useRef(false);
  const { permission } = item;
  const summary = summarizePermission(
    permission.action || 'unknown',
    permission.resources ?? [],
    permissionSummaryMetadataSchema.parse(permission.metadata),
    Object.keys(permission.metadata ?? {}).length > 0,
  );
  const actionLabel = summary.tool ? t(summary.titleKey, { tool: summary.tool }) : t(summary.titleKey);
  const preview = readPermissionPreview(permission, homeDirectory);

  const respond = React.useCallback((reply: PermissionReply) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setResponding(true);
    void sessionActions.respondToPermission(permission.sessionID, permission.id, reply)
      .catch(() => {
        toast.error(t('toolsHome.approvals.respondFailed'));
      })
      .finally(() => {
        inFlightRef.current = false;
        setResponding(false);
      });
  }, [permission.id, permission.sessionID, t]);

  return (
    <div
      data-tools-home-approval-item={item.key}
      className="border-t border-edge-muted first:border-t-0"
    >
      <div className="flex min-h-9 items-center gap-1.5 px-2.5 py-1.5">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? t('toolsHome.approvals.collapse') : t('toolsHome.approvals.expand')}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-2 text-start"
        >
          <SubagentStatusGlyph status="blocked" active={visible} />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-baseline gap-1.5">
              <span className="shrink-0 typography-meta font-medium text-foreground">{actionLabel}</span>
              {preview ? (
                <span dir="ltr" className="min-w-0 flex-1 truncate font-mono typography-micro text-muted-foreground">
                  {preview}
                </span>
              ) : null}
            </span>
            <span dir="auto" className="block truncate typography-micro text-muted-foreground">
              {item.subagentTitle}
            </span>
          </span>
        </button>
        {expanded ? (
          <Icon
            name="arrow-down-s"
            className="size-3.5 shrink-0 rotate-180 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none"
          />
        ) : (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-busy={responding || undefined}
              onClick={() => respond('reject')}
              className="text-[var(--error-text)]"
            >
              {t('chat.permissionCard.deny')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              aria-busy={responding || undefined}
              onClick={() => respond('once')}
            >
              {t('chat.permissionCard.allowOnce')}
            </Button>
          </div>
        )}
      </div>
      <div
        className="tr-collapse"
        data-open={expanded ? 'true' : 'false'}
        aria-hidden={!expanded}
        inert={!expanded}
      >
        <div className="tr-collapse-inner">
          {expanded ? (
            <div className="px-2 pb-2">
              <PermissionCard permission={permission} />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};

const CompactFormRow: React.FC<{
  item: Extract<PendingApprovalItem, { kind: 'form' }>;
  expanded: boolean;
  onToggle: () => void;
  effectiveDirectory: string;
  visible: boolean;
}> = ({ item, expanded, onToggle, effectiveDirectory, visible }) => {
  const { t } = useI18n();
  const title = item.form.title?.trim() || t('toolsHome.approvals.questionFallback');
  return (
    <div
      data-tools-home-approval-item={item.key}
      className="border-t border-edge-muted first:border-t-0"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex min-h-9 w-full items-center gap-2 px-2.5 py-1.5 text-start"
      >
        <SubagentStatusGlyph status="asked" active={visible} />
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate typography-meta font-medium text-foreground">
            {title}
          </span>
          <span dir="auto" className="block truncate typography-micro text-muted-foreground">
            {item.subagentTitle}
          </span>
        </span>
        <Icon
          name="arrow-down-s"
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none',
            expanded && 'rotate-180',
          )}
        />
      </button>
      <div
        className="tr-collapse"
        data-open={expanded ? 'true' : 'false'}
        aria-hidden={!expanded}
        inert={!expanded}
      >
        <div className="tr-collapse-inner">
          {expanded ? (
            <div className="px-2 pb-2">
              <FormCard form={item.form} directory={effectiveDirectory || undefined} />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};

export const ToolsHomeApprovalQueue: React.FC<ToolsHomeApprovalQueueProps> = ({
  rows,
  permissions,
  forms,
  effectiveDirectory,
  visible,
}) => {
  const { t } = useI18n();
  const [expandedKey, setExpandedKey] = React.useState<string | null>(null);

  const items = React.useMemo<PendingApprovalItem[]>(() => {
    const list: PendingApprovalItem[] = [];
    for (const row of rows) {
      const title = row.child.title?.trim() || t('chat.workStatus.subagent.untitled');
      for (const form of forms[row.child.id] ?? []) {
        list.push({ kind: 'form', key: `form:${form.id}`, subagentTitle: title, form });
      }
      for (const permission of permissions[row.child.id] ?? []) {
        list.push({ kind: 'permission', key: `perm:${permission.id}`, subagentTitle: title, permission });
      }
    }
    return list;
  }, [forms, permissions, rows, t]);

  if (items.length === 0) return null;

  if (items.length === 1) {
    const only = items[0];
    return (
      <div className="mb-2 flex flex-col gap-2 px-1">
        {only.kind === 'form' ? (
          <FormCard form={only.form} directory={effectiveDirectory || undefined} />
        ) : (
          <PermissionCard permission={only.permission} />
        )}
      </div>
    );
  }

  return (
    <div
      data-tools-home-approval-queue="true"
      className="tr-tile mb-2.5 overflow-hidden rounded-lg"
    >
      <div className="flex items-center gap-2 px-2.5 py-1.5 typography-micro font-medium text-[var(--status-warning-text)]">
        <SubagentStatusGlyph status="blocked" active={visible} />
        <span>{t('toolsHome.approvals.waitingCount', { count: items.length })}</span>
      </div>
      <div className="border-t border-edge-muted">
        {items.map((item) => {
          const isExpanded = expandedKey === item.key;
          const toggle = () => setExpandedKey((current) => (current === item.key ? null : item.key));
          if (item.kind === 'form') {
            return (
              <CompactFormRow
                key={item.key}
                item={item}
                expanded={isExpanded}
                onToggle={toggle}
                effectiveDirectory={effectiveDirectory}
                visible={visible}
              />
            );
          }
          return (
            <CompactPermissionRow
              key={item.key}
              item={item}
              expanded={isExpanded}
              onToggle={toggle}
              visible={visible}
            />
          );
        })}
      </div>
    </div>
  );
};
