import React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { toast } from 'sonner';

import { formatCost } from '@/components/chat/work-status/subagentCost';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { FormCard } from '@/components/chat/FormCard';
import { PermissionCard } from '@/components/chat/PermissionCard';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useDirectorySync } from '@/sync/sync-context';
import type { State } from '@/sync/types';
import type { Session } from '@/lib/pi/model';
import type { WireSubagentSummary } from '@pialo/contracts';

import { useSubagentList } from '@/hooks/useSubagentList';
import { useSubagentRows } from '@/components/chat/work-status/useSubagentRows';
import { openPiSubagentTab, openSubagentSessionTab } from './panel';
import { PiSubagentStatusText } from './PiSubagentStatusText';

const RowFrame: React.FC<{
  onClick: () => void;
  children: React.ReactNode;
  action?: React.ReactNode;
}> = ({ onClick, children, action }) => (
  <div className="tr-tile mb-2 flex items-start gap-2 rounded-lg px-3 py-2">
    <button type="button" onClick={onClick} className="flex min-w-0 flex-1 items-start gap-1.5 text-start">
      <Icon name="arrow-right-s" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground rtl:-scale-x-100" />
      <span className="min-w-0 flex-1">{children}</span>
    </button>
    {action}
  </div>
);

const PiSubagentListRow: React.FC<{
  summary: WireSubagentSummary;
  open: () => void;
  onStop: () => void;
}> = ({ summary, open, onStop }) => {
  const { t } = useI18n();
  const running = summary.status === 'running' || summary.status === 'queued';
  return (
    <RowFrame
      onClick={open}
      action={running ? (
        <Button size="xs" variant="ghost" onClick={onStop}>
          {t('chat.toolPart.background.stopLabel')}
        </Button>
      ) : null}
    >
      <span className="typography-ui-label block truncate text-foreground">
        {summary.name ? `${summary.name} · ` : ''}{summary.description || t('chat.workStatus.subagent.untitled')}
      </span>
      <span className="typography-micro block text-muted-foreground">
        {summary.role} · <PiSubagentStatusText summary={summary} />
        {summary.worktree ? ` · ${summary.worktree.branch ?? summary.worktree.path}` : ''}
        {summary.tokens !== undefined && summary.tokens > 0 ? ` · ${summary.tokens} tokens` : ''}
        {summary.cost !== undefined && summary.cost > 0 ? ` · ${formatCost(summary.cost)}` : ''}
      </span>
      {summary.error ? <span className="typography-micro block text-[var(--status-error)]">{summary.error}</span> : null}
    </RowFrame>
  );
};

const ChildSessionRow: React.FC<{ session: Session; open: () => void }> = ({ session, open }) => {
  const { t } = useI18n();
  return (
    <RowFrame onClick={open}>
      <span className="typography-ui-label block truncate text-foreground">
        {session.title?.trim() || t('chat.workStatus.subagent.untitled')}
      </span>
      <span className="typography-micro block text-muted-foreground">
        {session.cost > 0 ? formatCost(session.cost) : ''}
      </span>
    </RowFrame>
  );
};

const SUBAGENT_VIRTUAL_THRESHOLD = 24;
const SUBAGENT_ESTIMATE_PX = 56;

export const SubagentsPanel: React.FC<{ directory: string | null }> = ({ directory }) => {
  const { t } = useI18n();
  const sessionId = useSessionUIStore((state) => state.currentSessionId);
  const list = useSubagentList(sessionId);
  const rows = useSubagentRows(sessionId, directory);
  const permissions = useDirectorySync(React.useCallback((state: State) => state.permission, []));
  const forms = useDirectorySync(React.useCallback((state: State) => state.form, []));
  const [scrollElement, setScrollElement] = React.useState<HTMLElement | null>(null);
  const [headerElement, setHeaderElement] = React.useState<HTMLDivElement | null>(null);
  const [listElement, setListElement] = React.useState<HTMLDivElement | null>(null);
  const [scrollMargin, setScrollMargin] = React.useState(0);
  const pendingRows = rows.filter((row) => (
    (permissions[row.child.id]?.length ?? 0) > 0 || (forms[row.child.id]?.length ?? 0) > 0
  ));
  const pendingCardCount = pendingRows.length;
  const hasErrorBanner = Boolean(list.error);
  React.useLayoutEffect(() => {
    if (!scrollElement || !listElement) {
      setScrollMargin(0);
      return;
    }
    const measure = () => {
      const offset = listElement.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top + scrollElement.scrollTop;
      const next = Math.max(0, Math.round(offset));
      setScrollMargin((prev) => (prev === next ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(scrollElement);
    observer.observe(listElement);
    if (headerElement) observer.observe(headerElement);
    return () => observer.disconnect();
  }, [hasErrorBanner, headerElement, listElement, pendingCardCount, scrollElement]);
  const shouldVirtualize = list.entries.length > SUBAGENT_VIRTUAL_THRESHOLD;
  const virtualizer = useVirtualizer<HTMLElement, HTMLDivElement>({
    count: shouldVirtualize ? list.entries.length : 0,
    enabled: shouldVirtualize && scrollElement !== null,
    getScrollElement: () => scrollElement,
    estimateSize: () => SUBAGENT_ESTIMATE_PX,
    getItemKey: (index) => list.entries[index]?.key ?? index,
    overscan: 6,
    scrollMargin,
  });

  if (!sessionId) {
    return <p className="px-4 py-6 typography-meta text-muted-foreground">{t('subagents.panel.empty')}</p>;
  }

  if (list.count === 0 && list.loading) {
    return (
      <div className="flex items-center gap-2 px-4 py-6 text-muted-foreground">
        <Icon name="loader-4" className="size-4 animate-spin" />
        <span className="typography-meta">{t('common.loading')}</span>
      </div>
    );
  }

  if (list.count === 0 && !list.error) {
    return <p className="px-4 py-6 typography-meta text-muted-foreground">{t('subagents.panel.empty')}</p>;
  }

  const renderEntry = (entry: (typeof list.entries)[number]) => {
    if (entry.kind === 'pi') {
      return (
        <PiSubagentListRow
          key={entry.key}
          summary={entry.summary}
          open={() => {
            if (!directory) return;
            openPiSubagentTab(directory, {
              sessionId,
              childSessionId: entry.summary.childSessionId,
              label: entry.summary.description,
            });
          }}
          onStop={() => {
            void list.stop(entry.summary.childSessionId, entry.summary.executionId)
              .catch(() => toast.error(t('chat.toolPart.subagent.stopFailed')));
          }}
        />
      );
    }
    return (
      <ChildSessionRow
        key={entry.key}
        session={entry.session}
        open={() => {
          if (!directory) return;
          openSubagentSessionTab(directory, {
            parentSessionId: sessionId,
            childSessionId: entry.session.id,
            directory: entry.session.directory,
            label: entry.session.title,
          });
        }}
      />
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScrollableOverlay
        ref={setScrollElement}
        outerClassName="min-h-0 flex-1"
        className={cn('px-3 py-3', shouldVirtualize && '[overflow-anchor:none]')}
        disableHorizontal
      >
        <div ref={setHeaderElement}>
          {pendingRows.map((row) => (
            <div key={row.child.id} className="mb-2 flex flex-col gap-2 rounded-lg px-3 py-2">
              {(forms[row.child.id] ?? []).map((form) => (
                <FormCard key={form.id} form={form} directory={directory ?? undefined} />
              ))}
              {(permissions[row.child.id] ?? []).map((permission) => (
                <PermissionCard key={permission.id} permission={permission} />
              ))}
            </div>
          ))}
          {list.error ? (
            <div className="mb-2 flex items-center gap-2 rounded-lg bg-[var(--status-error)]/10 px-3 py-2">
              <span className="min-w-0 flex-1 typography-micro text-muted-foreground">
                {t('chat.container.sessionLoadError.title')}
              </span>
              <Button size="xs" variant="ghost" onClick={() => { void list.retry(); }}>
                {t('chat.container.sessionLoadError.retry')}
              </Button>
            </div>
          ) : null}
        </div>
        {shouldVirtualize && scrollElement ? (
          <div ref={setListElement} style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((item) => {
              const entry = list.entries[item.index];
              if (!entry) return null;
              return (
                <div
                  key={entry.key}
                  data-index={item.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${item.start - scrollMargin}px)`,
                  }}
                >
                  {renderEntry(entry)}
                </div>
              );
            })}
          </div>
        ) : list.entries.map(renderEntry)}
      </ScrollableOverlay>
      <div className="flex shrink-0 flex-wrap items-center gap-x-1.5 border-t border-edge px-3 py-2 typography-micro text-muted-foreground">
        <span className="tabular-nums" dir="auto">{t('subagents.panel.summary', { done: list.finished, total: list.count })}</span>
        {list.cost > 0 ? (
          <>
            <span aria-hidden>·</span>
            <span className={cn('tabular-nums')} dir="ltr">{formatCost(list.cost)}</span>
          </>
        ) : null}
      </div>
    </div>
  );
};
