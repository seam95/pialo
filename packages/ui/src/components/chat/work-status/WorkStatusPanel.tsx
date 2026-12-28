import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { openMcpServerSettings } from '@/components/sections/shared/capabilityTrustNavigation';
import { Button } from '@/components/ui/button';
import { ScrollShadow, ScrollShadowBands } from '@/components/ui/ScrollShadow';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { isIMECompositionEvent } from '@/lib/ime';
import { useLayoutAnimationMs } from '@/hooks/useLayoutAnimationMs';
import { useLayoutAnimationOnChange } from '@/hooks/useLayoutAnimationOnChange';
import { useMcpSettings } from '@/hooks/useMcpSettings';
import { DockedPanelSurfaceContext } from '@/hooks/usePageColors';
import { useI18n } from '@/lib/i18n';
import { LAYOUT_ANIMATION_EASING } from '@/lib/layoutAnimation';
import { cn } from '@/lib/utils';
import { NARROW_SINGLE_VIEW_MAX_WIDTH } from '@/lib/workspace/zones';
import { normalizeContextPanelDirectoryKey, useUIStore } from '@/stores/useUIStore';
import { setWorkStatusColumn } from '@/components/layout/rightSlot';
import { LeaveWorkStatusContext } from './leaveWorkStatus';
import { WorkStatusPresenceProvider } from './presence';
import { useReportWorkStatusPresence } from './presenceContext';
import { getWorkStatusPanelPresentation } from './sections';
import { useWorkStatusSectionLayout } from './useWorkStatusSectionLayout';
import { WORK_STATUS_PANEL_WIDTH } from './useWorkStatusVisibility';
import { WorkStatusFlatRows } from './WorkStatusFlatRows';
import { WorkStatusPanelCard } from './WorkStatusPrimitives';
import { WorkStatusSectionsDialog } from './WorkStatusSectionsDialog';

type Props = {
  sessionId: string | null;
  directory: string | null;
  repositoryEnabled?: boolean;
  visible: boolean;
  reserved?: boolean;
  besidePanel?: boolean;
  overlay?: boolean;
};

const PANEL_TRANSITION_EASING = LAYOUT_ANIMATION_EASING;

const WorkStatusMcpAlert: React.FC<{
  directory: string | null;
  onLeave: (target?: 'tools' | 'chat') => void;
}> = ({ directory, onLeave }) => {
  const { t } = useI18n();
  const { status: mcpStatus } = useMcpSettings(directory);
  const mcpIssues = React.useMemo(
    () => (mcpStatus?.servers ?? []).filter((server) => server.state === 'failed' || server.state === 'needs-auth'),
    [mcpStatus?.servers],
  );
  useReportWorkStatusPresence('mcp-alert', mcpIssues.length > 0);
  if (mcpIssues.length === 0) return null;
  return (
    <button
      type="button"
      data-work-status-mcp-alert="true"
      className="mx-2 mt-2 flex items-center gap-2 rounded-md px-2 py-1.5 text-start text-[0.75rem] font-medium"
      style={{ backgroundColor: 'var(--status-warning-background)', color: 'var(--status-warning-text)' }}
      onClick={() => {
        const first = mcpIssues[0];
        onLeave('chat');
        openMcpServerSettings({ scope: first.scope, name: first.name }, directory);
      }}
    >
      <Icon name="alert" className="size-3.5 shrink-0" />
      <span className="truncate">
        {t(mcpIssues.length === 1 ? 'chat.workStatus.mcpAlertSingle' : 'chat.workStatus.mcpAlertPlural', { count: mcpIssues.length })}
      </span>
    </button>
  );
};

export const WorkStatusPanel: React.FC<Props> = ({
  sessionId,
  directory,
  visible,
  reserved = false,
  besidePanel = false,
  repositoryEnabled = true,
  overlay = false,
}) => {
  const { t, direction } = useI18n();
  const panelTransitionMs = useLayoutAnimationMs();
  const setScrollTop = useUIStore((state) => state.setWorkStatusScrollTop);
  const setOverlayOpen = useUIStore((state) => state.setWorkStatusOverlayOpen);
  const sectionLayout = useWorkStatusSectionLayout();
  const { allSectionsHidden, sectionOrder, hiddenSections } = sectionLayout;
  const [sectionsDialogOpen, setSectionsDialogOpen] = React.useState(false);
  const [renderedSections, setRenderedSections] = React.useState(1);
  const frameRef = React.useRef<number | null>(null);
  const [contentMounted, setContentMounted] = React.useState(visible);

  const { interactive, showEmptyState } = getWorkStatusPanelPresentation({
    visible,
    contentMounted,
    renderedSections,
    allSectionsHidden,
  });

  React.useEffect(() => {
    if (visible) {
      setContentMounted(true);
      setRenderedSections((count) => Math.max(count, 1));
      return undefined;
    }
    const timer = window.setTimeout(() => setContentMounted(false), panelTransitionMs);
    return () => window.clearTimeout(timer);
  }, [panelTransitionMs, visible]);

  const empty = contentMounted && renderedSections === 0 && !allSectionsHidden;
  const wantsColumn = !overlay && reserved && !empty;
  const wantsColumnBesidePanel = wantsColumn && besidePanel;
  React.useLayoutEffect(() => {
    if (overlay) return undefined;
    setWorkStatusColumn(wantsColumn, wantsColumnBesidePanel);
    return () => setWorkStatusColumn(false, false);
  }, [overlay, wantsColumn, wantsColumnBesidePanel]);

  useLayoutAnimationOnChange(!overlay && visible && wantsColumn, panelTransitionMs);

  const leaveWorkStatus = React.useCallback((target: 'tools' | 'chat' = 'tools') => {
    const ui = useUIStore.getState();
    ui.setWorkStatusOverlayOpen(false);
    if (ui.expandedContextZone) ui.setExpandedContextZone(null);
    if (target === 'chat' && directory && window.innerWidth <= NARROW_SINGLE_VIEW_MAX_WIDTH) {
      ui.closeContextPanel(normalizeContextPanelDirectoryKey(directory));
    }
  }, [directory]);

  const restore = React.useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const stored = useUIStore.getState().workStatusScrollTop;
    if (stored > 0) node.scrollTop = stored;
  }, []);

  const handleScroll = React.useCallback((event: React.UIEvent<HTMLElement>) => {
    const { scrollTop } = event.currentTarget;
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      setScrollTop(scrollTop);
    });
  }, [setScrollTop]);

  React.useEffect(() => () => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
  }, []);

  React.useEffect(() => {
    setScrollTop(0);
  }, [sessionId, setScrollTop]);

  const overlayRef = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    if (!overlay || !visible || sectionsDialogOpen) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (overlayRef.current?.contains(target)) return;
      if (target?.closest('[data-work-status-toggle]')) return;
      if (target?.closest('[data-work-status-popup]')) return;
      setOverlayOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || isIMECompositionEvent(event)) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (event.target instanceof Element && event.target.closest('[role="dialog"]')) return;
      setOverlayOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [overlay, setOverlayOpen, visible, sectionsDialogOpen]);

  return (
    <aside
      ref={overlayRef}
      aria-label={t('chat.workStatus.ariaLabel')}
      aria-hidden={!interactive}
      inert={!interactive}
      className={cn(
        'relative my-4 ms-2 me-4 flex shrink-0 flex-col self-start overflow-hidden',
        'max-h-[calc(100%-2rem)]',
        overlay && ['pointer-events-auto absolute inset-e-3 top-3 z-40 mx-0 my-0', 'max-h-[calc(100%-1.5rem)]'],
        'motion-reduce:transition-none',
        'rounded-xl',
        overlay && 'tr-panel-edge',
      )}
      data-edge-hidden={overlay && !interactive ? '' : undefined}
      data-edge-floating={overlay ? '' : undefined}
      style={{
        width: WORK_STATUS_PANEL_WIDTH,
        maxWidth: overlay ? 'calc(100% - 1.5rem)' : undefined,
        opacity: overlay || interactive ? 1 : 0,
        transform: overlay ? (visible ? 'translateY(0) scale(1)' : 'translateY(-6px) scale(0.98)') : undefined,
        transformOrigin: direction === 'rtl' ? 'top left' : 'top right',
        transitionProperty: overlay ? 'transform, box-shadow' : 'opacity',
        transitionDuration: `${panelTransitionMs}ms`,
        transitionTimingFunction: PANEL_TRANSITION_EASING,
        pointerEvents: interactive ? undefined : 'none',
      }}
    >
      <DockedPanelSurfaceContext.Provider value={!overlay}>
        <LeaveWorkStatusContext.Provider value={leaveWorkStatus}>
          <div
            className={cn('relative flex min-h-0 flex-1 flex-col', overlay && 'tr-glass-panel rounded-[inherit]')}
            style={overlay ? {
              opacity: interactive ? 1 : 0,
              transitionProperty: 'opacity',
              transitionDuration: `${panelTransitionMs}ms`,
              transitionTimingFunction: PANEL_TRANSITION_EASING,
            } : undefined}
          >
            {contentMounted ? (
              <WorkStatusPresenceProvider onChange={setRenderedSections}>
                <WorkStatusMcpAlert
                  directory={directory}
                  onLeave={leaveWorkStatus}
                />
                <ScrollShadow ref={restore} onScroll={handleScroll} size={24} className="tr-hide-scrollbar min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-2">
                  <WorkStatusPanelCard settleKey={visible ? sessionId ?? '' : null}>
                    <div className="flex h-7 shrink-0 items-center justify-between gap-2 px-1.5" data-work-status-header="true">
                      <span className="truncate text-[0.8125rem] font-medium text-foreground">{t('chat.workStatus.title')}</span>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label={t('chat.workStatus.sections.open')}
                            onClick={() => setSectionsDialogOpen(true)}
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground"
                          >
                            <Icon name="list-settings" className="size-[13px]" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="bottom" sideOffset={6}>{t('chat.workStatus.sections.open')}</TooltipContent>
                      </Tooltip>
                    </div>
                    <WorkStatusFlatRows
                      sessionId={sessionId}
                      directory={directory}
                      repositoryEnabled={repositoryEnabled}
                      itemOrder={sectionOrder}
                      hiddenItems={hiddenSections}
                    />
                  </WorkStatusPanelCard>
                </ScrollShadow>
                {overlay ? null : <ScrollShadowBands surface="var(--tr-chat-background, var(--background))" size={24} />}
              </WorkStatusPresenceProvider>
            ) : null}

            {showEmptyState ? (
              <div className="flex flex-col items-center justify-center px-4 py-8 text-center">
                <span className="text-sm text-muted-foreground">{t('chat.workStatus.sections.allHidden')}</span>
                <Button variant="link" size="xs" onClick={() => setSectionsDialogOpen(true)} className="mt-2 normal-case text-muted-foreground hover:text-foreground">
                  {t('chat.workStatus.sections.open')}
                </Button>
              </div>
            ) : null}
          </div>
        </LeaveWorkStatusContext.Provider>
      </DockedPanelSurfaceContext.Provider>

      <WorkStatusSectionsDialog open={sectionsDialogOpen} onOpenChange={setSectionsDialogOpen} />
    </aside>
  );
};
