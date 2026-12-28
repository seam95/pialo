import React from 'react';
import { setRightToolsHeaderVisible } from '@/components/layout/rightSlot';
import { registerCloseTabTarget } from '@/lib/closeTabTarget';

export function useRightToolsHeaderSync(visible: boolean, widthPx: number | null): void {
  React.useLayoutEffect(() => {
    setRightToolsHeaderVisible(visible);
  }, [visible]);

  React.useEffect(() => () => setRightToolsHeaderVisible(false), []);

  React.useLayoutEffect(() => {
    document.documentElement.style.setProperty(
      '--tr-right-tools-width',
      visible && widthPx !== null ? `${widthPx}px` : '0px',
    );
  }, [visible, widthPx]);

  React.useEffect(() => () => {
    document.documentElement.style.removeProperty('--tr-right-tools-width');
  }, []);
}

export function useRightToolsHeaderCloseTarget(
  host: HTMLElement | null,
  closeTabId: string | null,
  requestCloseTabs: (tabIds: readonly string[]) => void,
): void {
  React.useEffect(() => {
    if (!host || !closeTabId) return undefined;
    return registerCloseTabTarget(() => requestCloseTabs([closeTabId]), { current: host });
  }, [closeTabId, host, requestCloseTabs]);
}
