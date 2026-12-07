import * as React from 'react';

import { useOptionalThemeSystem } from '@/contexts/useThemeSystem';
import { useFontPreferences } from '@/hooks/useFontPreferences';
import { SEMANTIC_TYPOGRAPHY, UI_FONT_SIZE_BASE } from '@/lib/typography';
import { getDefaultTheme } from '@/lib/theme/themes';
import { useUIStore } from '@/stores/useUIStore';
import { visualizationTheme, type VisualizationMetrics, type VisualizationThemePayload } from '@/components/chat/visualization/visualizationTheme';

const DEFAULT_SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
const DEFAULT_MONO = 'ui-monospace, "SFMono-Regular", Menlo, monospace';

const readRootMetrics = (text: number | null): VisualizationMetrics => {
  const style = getComputedStyle(document.documentElement);
  const rem = Number.parseFloat(style.fontSize) || UI_FONT_SIZE_BASE;
  const fontScale = Number.parseFloat(style.getPropertyValue('--font-scale')) || 1;
  return {
    rem,
    text: text ?? rem * SEMANTIC_TYPOGRAPHY.markdown * fontScale,
    sans: style.getPropertyValue('--font-sans').trim() || DEFAULT_SANS,
    mono: style.getPropertyValue('--font-mono').trim() || DEFAULT_MONO,
  };
};

const readResolvedMarkdownSize = (): number | null => {
  const probe = document.createElement('span');
  probe.style.fontSize = 'var(--text-markdown)';
  probe.style.display = 'none';
  document.body.append(probe);
  const size = Number.parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  return Number.isFinite(size) ? size : null;
};

const sameMetrics = (left: VisualizationMetrics, right: VisualizationMetrics): boolean => (
  left.rem === right.rem && left.text === right.text && left.sans === right.sans && left.mono === right.mono
);

export function useVisualizationTheme(): VisualizationThemePayload {
  const themeSystem = useOptionalThemeSystem();
  const currentTheme = themeSystem?.currentTheme ?? getDefaultTheme(false);
  const interfaceSize = useUIStore((state) => state.fontSize);
  const uiFontSize = useUIStore((state) => state.uiFontSize);
  const { uiFont, monoFont, customUiFont, customMonoFont } = useFontPreferences();
  const [metrics, setMetrics] = React.useState(() => readRootMetrics(null));
  React.useEffect(() => {
    const next = readRootMetrics(readResolvedMarkdownSize());
    setMetrics((current) => (sameMetrics(current, next) ? current : next));
  }, [interfaceSize, uiFontSize, uiFont, monoFont, customUiFont, customMonoFont]);
  return React.useMemo(() => visualizationTheme(currentTheme, metrics), [currentTheme, metrics]);
}
