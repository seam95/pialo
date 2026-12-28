import React from 'react';
import { setWorkStatusColumn } from '@/components/layout/rightSlot';
import { beginLayoutAnimation } from '@/lib/layoutAnimation';

export const useWorkStatusColumnSync = ({
  enabled,
  measured,
  wantsColumn,
  besidePanel,
  transitionMs,
}: {
  enabled: boolean;
  measured: boolean;
  wantsColumn: boolean;
  besidePanel: boolean;
  transitionMs: number;
}): void => {
  const prevWantsColumnRef = React.useRef<boolean | null>(null);

  React.useLayoutEffect(() => {
    if (!enabled || !measured) return;
    const prev = prevWantsColumnRef.current;
    const shouldAnimate = prev !== null && prev !== wantsColumn;
    prevWantsColumnRef.current = wantsColumn;
    setWorkStatusColumn(wantsColumn, besidePanel, shouldAnimate);
    if (shouldAnimate) beginLayoutAnimation(transitionMs);
  }, [besidePanel, enabled, measured, transitionMs, wantsColumn]);

  React.useLayoutEffect(() => {
    if (!enabled) return undefined;
    return () => {
      prevWantsColumnRef.current = null;
      setWorkStatusColumn(false, false, false);
    };
  }, [enabled]);
};
