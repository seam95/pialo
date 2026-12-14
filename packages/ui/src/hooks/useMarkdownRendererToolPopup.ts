import * as React from 'react';

import type { ToolPopupContent } from '@/components/chat/message/types';
import { useUIStore } from '@/stores/useUIStore';
import { lazyWithChunkRecovery } from '@/lib/chunkLoadRecovery';

const ToolOutputDialog = lazyWithChunkRecovery(() => import('@/components/chat/message/ToolOutputDialog'));

export type MarkdownRendererToolPopup = {
  popup: ToolPopupContent | null;
  onShowPopup: (content: ToolPopupContent) => void;
  onOpenChange: (open: boolean) => void;
  dialog: React.ReactNode;
};

export function useMarkdownRendererToolPopup(): MarkdownRendererToolPopup {
  const [popup, setPopup] = React.useState<ToolPopupContent | null>(null);
  const onShowPopup = React.useCallback((content: ToolPopupContent) => {
    setPopup({ ...content, open: true });
  }, []);
  const onOpenChange = React.useCallback((open: boolean) => {
    setPopup((current) => (current ? { ...current, open } : current));
  }, []);
  const dialog = popup
    ? React.createElement(
        React.Suspense,
        { fallback: null },
        React.createElement(ToolOutputDialog, { popup, onOpenChange, isMobile: useUIStore.getState().isMobile }),
      )
    : null;
  return { popup, onShowPopup, onOpenChange, dialog };
}

export function MarkdownRendererToolPopupHost({ children }: {
  children: (onShowPopup: MarkdownRendererToolPopup['onShowPopup']) => React.ReactNode;
}): React.ReactNode {
  const popup = useMarkdownRendererToolPopup();
  return React.createElement(React.Fragment, null, children(popup.onShowPopup), popup.dialog);
}
