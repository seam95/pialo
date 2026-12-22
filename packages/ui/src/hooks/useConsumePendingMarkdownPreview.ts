import React from 'react';

import { useUIStore } from '@/stores/useUIStore';

const normalizePath = (value: string): string => value.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/+$/, '');

export const useConsumePendingMarkdownPreview = (
  selectedPath: string | undefined,
  pendingPath: string | null,
  onConsume: (path: string) => void,
): void => {
  const onConsumeRef = React.useRef(onConsume);
  onConsumeRef.current = onConsume;

  React.useEffect(() => {
    if (!selectedPath || !pendingPath) return;
    if (normalizePath(pendingPath) !== normalizePath(selectedPath)) return;
    onConsumeRef.current(selectedPath);
    useUIStore.getState().setPendingMarkdownPreviewPath(null);
  }, [selectedPath, pendingPath]);
};
