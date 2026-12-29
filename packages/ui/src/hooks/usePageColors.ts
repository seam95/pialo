import React from 'react';
import { useThemeSystem } from '@/contexts/useThemeSystem';
import type { Theme } from '@/types/theme';

export const DockedPanelSurfaceContext = React.createContext(false);

type PageColors = {
  background: string;
  mutedSurface: string;
};

const pageColorsFor = (theme: Theme): PageColors => {
  const { surface } = theme.colors;
  return { background: surface.background, mutedSurface: surface.muted };
};

export const usePageColors = (): PageColors => {
  React.useContext(DockedPanelSurfaceContext);
  const { currentTheme } = useThemeSystem();
  return React.useMemo(() => pageColorsFor(currentTheme), [currentTheme]);
};
