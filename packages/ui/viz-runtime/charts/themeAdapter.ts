interface VizThemeTokens {
  series: string[];
  foreground: string;
  mutedForeground: string;
  border: string;
  card: string;
  fontFamily: string;
  reducedMotion: boolean;
}

const FALLBACK_SERIES = ["#2563eb", "#0d9488", "#d97706", "#9333ea", "#dc2626", "#65a30d"];

const readVariable = (style: CSSStyleDeclaration, name: string, fallback: string): string => {
  const value = style.getPropertyValue(name).trim();
  return value === "" ? fallback : value;
};

const readVizTheme = (element: Element): VizThemeTokens => {
  const style = getComputedStyle(element);
  const series = FALLBACK_SERIES.map((fallback, index) => readVariable(style, `--viz-series-${index + 1}`, fallback));
  const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  return {
    series,
    foreground: readVariable(style, "--foreground", "#111827"),
    mutedForeground: readVariable(style, "--muted-foreground", "#6b7280"),
    border: readVariable(style, "--border", "#d1d5db"),
    card: readVariable(style, "--card", "#ffffff"),
    fontFamily: readVariable(style, "--font-sans", "system-ui"),
    reducedMotion: media?.matches === true,
  };
};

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
