import { useUIStore } from '@/stores/useUIStore';
import { useBtwStore } from '@/stores/useBtwStore';
import { buildBtwTabDedupeKey } from '@/stores/ui/contextTabs';

export const openBtwTab = (
  directory: string,
  parentSessionId: string,
  options?: { pending?: boolean; replacing?: boolean; label?: string | null },
): void => {
  if (!directory || !parentSessionId) return;
  const label = options?.label?.trim() || 'btw';
  useUIStore.getState().openContextPanelTab(directory, {
    mode: 'chat',
    dedupeKey: buildBtwTabDedupeKey(parentSessionId),
    label,
    sessionTitleFallback: label,
    ownerSessionId: parentSessionId,
  });
  const current = useBtwStore.getState().byParent[parentSessionId];
  const patch = options?.replacing
    ? { collapsed: false, pending: true, replacing: true }
    : current?.replacing && !current.creating
      ? { collapsed: false, pending: false, replacing: false }
      : options?.pending
        ? { collapsed: false, pending: true }
        : { collapsed: false };
  useBtwStore.getState().setPanelState(parentSessionId, patch);
};
