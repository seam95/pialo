import React from 'react';
import { isTerminalEventTarget } from '@/lib/terminalFocus';
import { routeZoomCommand } from '@/lib/zoomCommands';
import { DEFAULT_CODE_FONT_SIZE, useUIStore } from '@/stores/useUIStore';

interface ThemeProviderProps {
  children: React.ReactNode;
}

export const ThemeProvider: React.FC<ThemeProviderProps> = ({ children }) => {
  const fontSize = useUIStore((state) => state.fontSize);
  const applyTypography = useUIStore((state) => state.applyTypography);
  const uiFontSize = useUIStore((state) => state.uiFontSize);
  const applyFontScale = useUIStore((state) => state.applyFontScale);
  const padding = useUIStore((state) => state.padding);
  const applyPadding = useUIStore((state) => state.applyPadding);

  React.useLayoutEffect(() => {
    applyTypography();
    applyFontScale();
    applyPadding();
  }, [fontSize, applyTypography, uiFontSize, applyFontScale, padding, applyPadding]);

  React.useEffect(() => {
    const handleZoom = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const action = event.detail;
      if (action !== 'zoom-in' && action !== 'zoom-out' && action !== 'zoom-reset') return;
      if (routeZoomCommand(action)) return;
      const active = document.activeElement;
      if (active?.tagName === 'WEBVIEW' || active?.closest('webview')) return;
      const state = useUIStore.getState();
      const isTerminal = isTerminalEventTarget(active)
        || active?.matches('[data-terminal-hidden-input="true"]') === true;
      // The rendered Markdown preview is sized by the editor font too.
      const isEditor = active?.closest('.cm-editor, .tr-file-preview') != null
        && active?.closest('[data-chat-input="true"]') == null;
      if (action === 'zoom-reset') {
        if (isTerminal || isEditor) state.setCodeFontSize(DEFAULT_CODE_FONT_SIZE);
        else state.setFontSize(100);
      } else if (isTerminal || isEditor) {
        state.setCodeFontSize(state.codeFontSize + (action === 'zoom-in' ? 1 : -1));
      } else {
        state.setFontSize(state.fontSize + (action === 'zoom-in' ? 10 : -10));
      }
    };
    window.addEventListener('pialo:zoom', handleZoom);
    return () => window.removeEventListener('pialo:zoom', handleZoom);
  }, []);

  return <>{children}</>;
};
