import { readVizTheme } from "../theme.js";

export interface ResolvedChartPalette {
  series: string[];
  foreground: string;
  mutedForeground: string;
  border: string;
  card: string;
  fontFamily: string;
  reducedMotion: boolean;
  resolveColor?: (color: string) => string;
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
    resolveColor: (color: string): string => {
      const match = /^var\((--[a-z0-9-]+)\)$/.exec(color);
      if (match === null) return color;
      const value = getComputedStyle(element).getPropertyValue(match[1] ?? "").trim();
      return value === "" ? theme.series[0] ?? "#2563eb" : value;
    },
  };
};
