import React from 'react';
import { isIMECompositionEvent } from '@/lib/ime';
import { isRightToLeft, useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { clampContextEditorTreeWidth, useUIStore } from '@/stores/useUIStore';
import { useWindowPointerRelease } from '@/hooks/useWindowPointerRelease';
import { SidebarFilesTree } from './SidebarFilesTree';

const NARROW_OVERLAY_THRESHOLD_PX = 560;

export const EditorTreeColumn: React.FC<{
  visible: boolean;
  active: boolean;
  fill?: boolean;
  side: 'left' | 'right';
}> = ({ visible, active, fill = false, side }) => {
  const { t } = useI18n();
  const width = useUIStore((state) => state.contextEditorTreeWidth);
  const setWidth = useUIStore((state) => state.setContextEditorTreeWidth);
  const toggleContextEditorTree = useUIStore((state) => state.toggleContextEditorTree);
  const [isResizing, setIsResizing] = React.useState(false);
  const [resizingPointerId, setResizingPointerId] = React.useState<number | null>(null);
  const [containerWidth, setContainerWidth] = React.useState<number>(9999);
  const startXRef = React.useRef(0);
  const startWidthRef = React.useRef(width);
  const liveWidthRef = React.useRef<number | null>(null);
  const pointerIDRef = React.useRef<number | null>(null);
  const columnRef = React.useRef<HTMLDivElement | null>(null);

  React.useLayoutEffect(() => {
    const parent = columnRef.current?.parentElement;
    if (!parent || !globalThis.ResizeObserver) return undefined;
    const measure = () => {
      if (parent.clientWidth > 0) setContainerWidth(parent.clientWidth);
    };
    measure();
    const observer = new ResizeObserver((entries) => {
      const w = entries[entries.length - 1]?.contentRect.width;
      if (w && w > 0) setContainerWidth(w);
    });
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  const overlayMode = !fill && containerWidth < NARROW_OVERLAY_THRESHOLD_PX;

  React.useEffect(() => {
    if (!overlayMode || !visible || !active) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || isIMECompositionEvent(event)) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      event.preventDefault();
      event.stopPropagation();
      toggleContextEditorTree();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [active, overlayMode, toggleContextEditorTree, visible]);

  const applyLiveTreeWidth = React.useCallback((nextWidth: number) => {
    const column = columnRef.current;
    if (!column) return;
    column.style.width = `${nextWidth}px`;
    column.style.setProperty('--tr-editor-tree-width', `${nextWidth}px`);
  }, []);

  const finishResize = React.useCallback(() => {
    const activePointerId = pointerIDRef.current;
    if (activePointerId !== null) {
      try {
        columnRef.current?.releasePointerCapture?.(activePointerId);
      } catch {
        void 0;
      }
    }
    const finalWidth = clampContextEditorTreeWidth(liveWidthRef.current ?? width);
    pointerIDRef.current = null;
    liveWidthRef.current = null;
    setResizingPointerId(null);
    setIsResizing(false);
    setWidth(finalWidth);
  }, [setWidth, width]);

  useWindowPointerRelease({ pointerId: resizingPointerId, onRelease: finishResize });

  const handlePointerDown = (event: React.PointerEvent) => {
    if (!visible || overlayMode) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      void 0;
    }
    pointerIDRef.current = event.pointerId;
    setResizingPointerId(event.pointerId);
    setIsResizing(true);
    startXRef.current = event.clientX;
    startWidthRef.current = width;
    liveWidthRef.current = width;
    event.preventDefault();
  };

  const handlePointerMove = (event: React.PointerEvent) => {
    if (!isResizing || pointerIDRef.current !== event.pointerId) return;
    const towardEditor = side === 'left' ? event.clientX - startXRef.current : startXRef.current - event.clientX;
    const delta = isRightToLeft(event.currentTarget) ? -towardEditor : towardEditor;
    const nextWidth = clampContextEditorTreeWidth(startWidthRef.current + delta);
    if (liveWidthRef.current === nextWidth) return;
    liveWidthRef.current = nextWidth;
    applyLiveTreeWidth(nextWidth);
  };

  const handlePointerEnd = (event: React.PointerEvent) => {
    if (pointerIDRef.current !== event.pointerId) return;
    finishResize();
  };

  const appliedWidth = visible ? width : 0;

  if (overlayMode) {
    return (
      <div ref={columnRef} data-editor-tree-overlay={visible ? 'true' : 'false'} className={cn(!visible && 'pointer-events-none')}>
        {visible ? (
          <>
            <button
              type="button"
              aria-label={t('contextRail.editorTree.toggle')}
              className="absolute inset-0 z-30 bg-black/25"
              onClick={toggleContextEditorTree}
            />
            <div
              className={cn(
                'absolute inset-y-0 z-40 max-w-[85%] overflow-hidden bg-background shadow-lg',
                side === 'left' ? 'inset-s-0 border-e border-edge-muted' : 'inset-e-0 border-s border-edge-muted',
              )}
              style={{ width }}
              onClick={(event) => {
                if (event.target instanceof Element && event.target.closest('[data-file-tree-row="file"]')) {
                  toggleContextEditorTree();
                }
              }}
            >
              <SidebarFilesTree visible={active} />
            </div>
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div
      ref={columnRef}
      className={cn(
        'relative h-full flex-shrink-0 overflow-hidden bg-background will-change-[width] motion-reduce:transition-none',
        fill && (side === 'left' ? 'me-auto' : 'ms-auto'),
      )}
      style={{
        width: `${isResizing ? (liveWidthRef.current ?? appliedWidth) : appliedWidth}px`,
        maxWidth: fill ? '100%' : undefined,
        // SAFETY: CSS custom property is valid in React inline style objects.
        ['--tr-editor-tree-width' as string]: `${isResizing ? (liveWidthRef.current ?? width) : width}px`,
        overflowX: 'clip',
        transitionProperty: isResizing ? 'none' : 'width',
        transitionDuration: '200ms',
        transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
      }}
      aria-hidden={!visible}
    >
      {visible && !fill && (
        <div aria-hidden="true" className={cn('pointer-events-none absolute inset-y-0 z-20 w-px bg-border', side === 'left' ? 'inset-e-0' : 'inset-s-0')} />
      )}
      {visible && !fill && (
        <div
          className={cn(
            'absolute top-0 z-20 h-full w-[3px] cursor-col-resize transition-colors hover:bg-[var(--interactive-border)]/80',
            side === 'left' ? 'inset-e-0' : 'inset-s-0',
            isResizing && 'bg-[var(--interactive-border)]',
          )}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          role="separator"
          aria-orientation="vertical"
          aria-label={t('contextPanel.actions.resizePanelAria')}
        />
      )}
      <div
        className={cn(
          'relative z-10 h-full shrink-0 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
          isResizing && 'pointer-events-none',
          !visible && 'pointer-events-none select-none opacity-0',
        )}
        style={{ width: 'var(--tr-editor-tree-width)', maxWidth: fill ? '100%' : undefined }}
        aria-hidden={!visible}
      >
        <SidebarFilesTree visible={visible && active} />
      </div>
    </div>
  );
};
