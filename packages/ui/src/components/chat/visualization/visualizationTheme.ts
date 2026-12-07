import { chartSeriesColors, kitVariables } from '@/components/chat/lib/visualKit';
import { getReadableThemeColors } from '@/lib/theme/readableColors';
import type { Theme } from '@/types/theme';

export interface VisualizationThemePayload {
  appearance: 'light' | 'dark';
  variables: Record<string, string>;
}

export interface VisualizationMetrics {
  rem: number;
  text: number;
  sans: string;
  mono: string;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Oklch {
  l: number;
  c: number;
  h: number;
}

const MIN_SERIES_CHROMA = 0.09;

const linearize = (channel: number): number => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
const delinearize = (channel: number): number => (channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055);
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const parseHex = (value: string): Rgb | null => {
  const match = /^#([0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return null;
  const hex = match[1] ?? '';
  return {
    r: Number.parseInt(hex.slice(0, 2), 16) / 255,
    g: Number.parseInt(hex.slice(2, 4), 16) / 255,
    b: Number.parseInt(hex.slice(4, 6), 16) / 255,
  };
};

const toOklch = ({ r, g, b }: Rgb): Oklch => {
  const lr = linearize(r);
  const lg = linearize(g);
  const lb = linearize(b);
  const long = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const medium = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const short = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const lightness = 0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short;
  const a = 1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short;
  const bAxis = 0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short;
  return { l: lightness, c: Math.hypot(a, bAxis), h: Math.atan2(bAxis, a) };
};

const toRgb = ({ l, c, h }: Oklch): Rgb => {
  const a = c * Math.cos(h);
  const bAxis = c * Math.sin(h);
  const long = (l + 0.3963377774 * a + 0.2158037573 * bAxis) ** 3;
  const medium = (l - 0.1055613458 * a - 0.0638541728 * bAxis) ** 3;
  const short = (l - 0.0894841775 * a - 1.291485548 * bAxis) ** 3;
  return {
    r: delinearize(4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short),
    g: delinearize(-1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short),
    b: delinearize(-0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short),
  };
};

const hexOf = ({ r, g, b }: Rgb): string => `#${[r, g, b].map((channel) => (
  Math.round(clamp(channel, 0, 1) * 255).toString(16).padStart(2, '0')
)).join('')}`;

const visualizationSeries = (theme: Theme): string[] => {
  const dark = theme.metadata.variant === 'dark';
  const lightnessMin = dark ? 0.66 : 0.46;
  const lightnessMax = dark ? 0.82 : 0.64;
  return chartSeriesColors(theme).map((color) => {
    const source = parseHex(color);
    if (!source) return color;
    const oklch = toOklch(source);
    return hexOf(toRgb({
      l: clamp(oklch.l, lightnessMin, lightnessMax),
      c: Math.max(oklch.c, MIN_SERIES_CHROMA),
      h: oklch.h,
    }));
  });
};

const darkLift = (foreground: string): string => `inset 0 0.5px 0 0 color-mix(in srgb,${foreground} 8%,transparent), 0 1px 2px 0 rgb(0 0 0 / 0.4)`;

export function visualizationTheme(theme: Theme, metrics: VisualizationMetrics): VisualizationThemePayload {
  const { surface, interactive, primary, status, syntax } = theme.colors;
  const dark = theme.metadata.variant === 'dark';
  const tint = (amount: number, base: string): string => `color-mix(in srgb,${primary.base} ${amount}%,${base})`;
  const errorTint = (amount: number, base: string): string => `color-mix(in srgb,${status.error} ${amount}%,${base})`;
  const readable = getReadableThemeColors(theme);
  return {
    appearance: theme.metadata.variant,
    variables: {
      '--background': surface.background,
      '--foreground': surface.foreground,
      '--muted': surface.muted,
      '--muted-foreground': surface.mutedForeground,
      '--card': surface.elevated,
      '--card-foreground': surface.elevatedForeground,
      '--border': interactive.border,
      '--primary': primary.base,
      '--primary-foreground': primary.foreground ?? surface.background,
      '--destructive': status.error,
      '--warning': status.warning,
      '--success': status.success,
      '--info': status.info,
      '--code-background': syntax.base.background,
      '--code-foreground': syntax.base.foreground,
      ...Object.fromEntries(chartSeriesColors(theme).map((color, index) => [`--chart-${index + 1}`, color])),
      ...Object.fromEntries(visualizationSeries(theme).map((color, index) => [`--viz-series-${index + 1}`, color])),
      ...kitVariables(theme),
      '--tr-tone-success': 'var(--success)',
      '--tr-tone-warning': 'var(--warning)',
      '--tr-tone-error': 'var(--destructive)',
      '--tr-tone-info': 'var(--info)',
      '--tr-button-text': readable.tinted.primary,
      '--tr-button-bg': dark ? tint(16, 'transparent') : tint(10, surface.background),
      '--tr-button-hover': dark ? tint(22, 'transparent') : tint(16, surface.background),
      '--tr-button-active': dark ? tint(30, 'transparent') : tint(22, surface.background),
      '--tr-button-border': tint(dark ? 20 : 12, 'transparent'),
      '--tr-button-shadow': dark
        ? `inset 0 1px 0 0 color-mix(in srgb,${surface.foreground} 6%,transparent), 0 1px 1px 0 rgb(0 0 0 / 0.31), 0 2px 5px -2px rgb(0 0 0 / 0.4)`
        : 'inset 0 1px 0 0 rgb(255 255 255 / 0.2), 0 1px 1.5px 0 rgb(0 0 0 / 0.1)',
      '--tr-button-sheen': dark ? `linear-gradient(180deg,color-mix(in srgb,${surface.foreground} 1%,transparent),transparent 50%)` : 'none',
      '--tr-destructive-text': readable.tinted.error,
      '--tr-destructive-bg': dark ? errorTint(11, 'transparent') : errorTint(7, surface.background),
      '--tr-destructive-hover': dark ? errorTint(16, 'transparent') : errorTint(11, surface.background),
      '--tr-destructive-active': dark ? errorTint(22, 'transparent') : errorTint(16, surface.background),
      '--tr-destructive-border': errorTint(dark ? 15 : 9, 'transparent'),
      '--tr-selection': interactive.selection,
      '--tr-selection-foreground': readable.selectionForeground,
      '--tr-edge': `color-mix(in srgb,${surface.foreground} ${dark ? 14 : 16}%,transparent)`,
      '--tr-edge-width': '0.5px',
      '--tr-field-bg': dark ? `color-mix(in srgb,${surface.background} 50%,${surface.elevated})` : surface.elevated,
      '--tr-field-lift': dark ? darkLift(surface.foreground) : 'inset 0 1px 2px 0 rgb(0 0 0 / 0.04)',
      '--tr-raised-bg': dark ? surface.elevated : surface.background,
      '--tr-raised-lift': dark ? darkLift(surface.foreground) : '0 1px 1.5px 0 rgb(0 0 0 / 0.08)',
      '--tr-recessed': `inset 0 1px 2px 0 rgb(0 0 0 / ${dark ? 0.4 : 0.05})`,
      '--tr-hover': interactive.hover,
      '--tr-active': interactive.active,
      '--tr-rem': `${metrics.rem}px`,
      '--tr-text': `${metrics.text}px`,
      '--radius': `${metrics.rem * 0.5625}px`,
      '--font-sans': metrics.sans,
      '--font-mono': metrics.mono,
      '--tr-quote-mark': interactive.selection,
    },
  };
}
