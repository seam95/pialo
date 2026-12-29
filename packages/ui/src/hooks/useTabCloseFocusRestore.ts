import React from 'react';

type PendingTabCloseFocus = {
  closedId: string;
  fallbackId: string | null;
};

export function useTabCloseFocusRestore(
  pendingRef: React.MutableRefObject<PendingTabCloseFocus | null>,
  itemIds: readonly string[],
  itemOrderKey: string,
  rovingTabId: string | null,
  tabButtonRefs: React.RefObject<Map<string, HTMLButtonElement>>,
): void {
  const itemIdsRef = React.useRef(itemIds);
  itemIdsRef.current = itemIds;

  React.useLayoutEffect(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    const currentIds = itemIdsRef.current;
    if (currentIds.includes(pending.closedId)) {
      return;
    }
    pendingRef.current = null;
    const targetId = (rovingTabId && currentIds.includes(rovingTabId))
      ? rovingTabId
      : (pending.fallbackId && currentIds.includes(pending.fallbackId) ? pending.fallbackId : null);
    if (targetId) {
      tabButtonRefs.current?.get(targetId)?.focus();
    }
  }, [itemOrderKey, pendingRef, rovingTabId, tabButtonRefs]);
}
