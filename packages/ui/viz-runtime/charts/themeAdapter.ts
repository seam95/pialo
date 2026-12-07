import { readVizTheme } from "../theme.js";

export interface ResolvedChartPalette {
  series: string[];
  foreground: string;
  mutedForeground: string;
  border: string;
  card: string;
  fontFamily: string;
  reducedMotion: boolean;
}

export const resolveChartPalette = (element: Element): ResolvedChartPalette => {
  const theme = readVizTheme(element);
  return {
    series: theme.series,
    foreground: theme.foreground,
    mutedForeground: theme.mutedForeground,
    border: theme.border,
    card: theme.card,
    fontFamily: theme.fontFamily,
    reducedMotion: theme.reducedMotion,
  };
};
