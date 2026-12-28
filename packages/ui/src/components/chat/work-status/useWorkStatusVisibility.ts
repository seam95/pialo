import React from 'react';
import { useUIStore } from '@/stores/useUIStore';

export const WORK_STATUS_PANEL_WIDTH = 300;

const WORK_STATUS_MIN_CHAT_WIDTH = 560;

const WORK_STATUS_PANEL_GUTTER = 24;

export const WORK_STATUS_COLUMN_WIDTH = WORK_STATUS_PANEL_WIDTH + WORK_STATUS_PANEL_GUTTER;

export const WORK_STATUS_REQUIRED_UPPER_WIDTH = WORK_STATUS_COLUMN_WIDTH + WORK_STATUS_MIN_CHAT_WIDTH;

type Options = {
  isMobile: boolean;
};

type Result = {
  fits: boolean;
  measured: boolean;
  roomy: boolean;
  roomyBesidePanel: boolean;
  rowRef: (node: HTMLDivElement | null) => void;
  visible: boolean;
};

export const useWorkStatusVisibility = ({ isMobile }: Options): Result => {
  const [rowNode, setRowNode] = React.useState<HTMLDivElement | null>(null);
  const [wideEnough, setWideEnough] = React.useState<boolean | null>(null);
  const rowRef = React.useCallback((node: HTMLDivElement | null) => { setRowNode(node); }, []);

  const panelEnabled = useUIStore((state) => state.workStatusPanelEnabled);
  const expandedZone = useUIStore((state) => state.expandedContextZone);

  const applyUpperWidth = React.useCallback((measured: number) => {
    setWideEnough(measured >= WORK_STATUS_REQUIRED_UPPER_WIDTH);
  }, []);

  React.useEffect(() => {
    if (!rowNode || typeof ResizeObserver === 'undefined') {
      setWideEnough(null);
      return undefined;
    }

    const measured = rowNode.closest<HTMLElement>('[data-workspace-upper]')
      ?? rowNode.closest<HTMLElement>('[data-chat-area]')
      ?? rowNode;
    applyUpperWidth(measured.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      applyUpperWidth(entry.contentRect.width);
    });
    observer.observe(measured);
    return () => observer.disconnect();
  }, [applyUpperWidth, rowNode]);

  const measured = rowNode !== null && wideEnough !== null;
  const fits = !isMobile && expandedZone === null && rowNode !== null && wideEnough === true;
  const roomy = fits;
  const visible = panelEnabled && fits;

  return { rowRef, visible, fits, measured, roomy, roomyBesidePanel: fits };
};
