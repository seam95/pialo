import React from 'react';

import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { useI18n } from '@/lib/i18n';
import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';

const detailResetListeners = new Set<() => void>();

export function resetCapabilityDetails(): void {
  for (const listener of detailResetListeners) {
    listener();
  }
}

export function useRuntimeKey(): string {
  return React.useSyncExternalStore(
    subscribeRuntimeEndpointChanged,
    getRuntimeKey,
    getRuntimeKey,
  );
}

export function useCapabilityDetailReset(onReset: () => void, scopeKey?: string): void {
  const onResetRef = React.useRef(onReset);
  onResetRef.current = onReset;

  React.useEffect(() => {
    const listener = () => { onResetRef.current(); };
    detailResetListeners.add(listener);
    return () => {
      detailResetListeners.delete(listener);
    };
  }, []);

  const previousScopeRef = React.useRef(scopeKey);
  React.useEffect(() => {
    if (scopeKey === undefined) return;
    if (previousScopeRef.current === scopeKey) return;
    previousScopeRef.current = scopeKey;
    onResetRef.current();
  }, [scopeKey]);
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

export function useMountedRef(): React.RefObject<boolean> {
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  return mountedRef;
}

export function useNotifyBoolean(value: boolean, callback: ((next: boolean) => void) | undefined): void {
  React.useEffect(() => {
    callback?.(value);
  }, [callback, value]);

  React.useEffect(() => () => {
    callback?.(false);
  }, [callback]);
}

export function useKeyedEffect(key: string, effect: () => void | (() => void)): void {
  const effectRef = React.useRef(effect);
  effectRef.current = effect;
  React.useEffect(() => {
    void key;
    return effectRef.current();
  }, [key]);
}
