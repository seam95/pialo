import React from 'react';

import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { useI18n } from '@/lib/i18n';

const detailResetListeners = new Set<() => void>();

export function resetCapabilityDetails(): void {
  for (const listener of detailResetListeners) {
    listener();
  }
}

export function useCapabilityDetailReset(onReset: () => void): void {
  const onResetRef = React.useRef(onReset);
  onResetRef.current = onReset;

  React.useEffect(() => {
    const listener = () => { onResetRef.current(); };
    detailResetListeners.add(listener);
    return () => {
      detailResetListeners.delete(listener);
    };
  }, []);
}

export function useCapabilityDetailLeave(options: {
  dirty: boolean;
  onLeave: () => void;
}) {
  const { t } = useI18n();
  const { confirm, dialog } = useConfirmDialog();
  const { dirty, onLeave } = options;

  const requestLeave = React.useCallback(() => {
    if (!dirty) {
      onLeave();
      return;
    }
    void confirm({
      title: t('settings.capability.unsaved.title'),
      message: t('settings.capability.unsaved.message'),
      action: t('settings.capability.unsaved.discard'),
      destructive: true,
    }).then((confirmed) => {
      if (confirmed) onLeave();
    });
  }, [confirm, dirty, onLeave, t]);

  return { requestLeave, unsavedDialog: dialog };
}
