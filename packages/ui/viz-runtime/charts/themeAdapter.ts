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

const UNRESOLVED_COLOR = "#010203";

interface ColorProbe {
  resolve: (value: string) => string | null;
}

const hexChannel = (value: number): string => value.toString(16).padStart(2, "0");

const createColorProbe = (doc: Document): ColorProbe => {
  const canvas = doc.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d");
  return {
    resolve: (value: string): string | null => {
      if (context === null) return value;
      if (value === "") return null;
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = UNRESOLVED_COLOR;
      context.fillStyle = value;
      if (context.fillStyle === UNRESOLVED_COLOR && value.toLowerCase() !== UNRESOLVED_COLOR) return null;
      context.fillRect(0, 0, 1, 1);
      const [red = 0, green = 0, blue = 0, alpha = 255] = context.getImageData(0, 0, 1, 1).data;
      if (alpha === 255) return `#${hexChannel(red)}${hexChannel(green)}${hexChannel(blue)}`;
      return `rgba(${red}, ${green}, ${blue}, ${Number((alpha / 255).toFixed(3))})`;
    },
  };
};

const readVariable = (style: CSSStyleDeclaration, name: string, fallback: string): string => {
  const value = style.getPropertyValue(name).trim();
  return value === "" ? fallback : value;
};

const readVizTheme = (element: Element, probe: ColorProbe): VizThemeTokens => {
  const style = getComputedStyle(element);
  const color = (name: string, fallback: string): string => probe.resolve(readVariable(style, name, fallback)) ?? fallback;
  const series = FALLBACK_SERIES.map((fallback, index) => color(`--viz-series-${index + 1}`, fallback));
  const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  return {
    series,
    foreground: color("--foreground", "#111827"),
    mutedForeground: color("--muted-foreground", "#6b7280"),
    border: color("--border", "#d1d5db"),
    card: color("--card", "#ffffff"),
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
  const probe = createColorProbe(element.ownerDocument ?? document);
  const theme = readVizTheme(element, probe);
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
      if (value === "") return theme.series[0] ?? "#2563eb";
      return probe.resolve(value) ?? theme.series[0] ?? "#2563eb";
    },
  };
};
