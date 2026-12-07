export interface VizThemeTokens {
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

export const readVizTheme = (element: Element): VizThemeTokens => {
  const style = getComputedStyle(element);
  const series = FALLBACK_SERIES.map((fallback, index) => (
    readVariable(style, `--viz-series-${index + 1}`, fallback)
  ));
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

export const watchVizTheme = (onChange: () => void): (() => void) => {
  const handleGlobals = (): void => onChange();
  window.addEventListener("pialo:set_globals", handleGlobals);

  const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const handleMotion = (): void => onChange();
  media?.addEventListener("change", handleMotion);

  const themeStyle = document.getElementById("pialo-viz-theme");
  const observer = themeStyle === null ? null : new MutationObserver(() => onChange());
  if (observer !== null && themeStyle !== null) {
    observer.observe(themeStyle, { childList: true, characterData: true, subtree: true });
  }

  return () => {
    window.removeEventListener("pialo:set_globals", handleGlobals);
    media?.removeEventListener("change", handleMotion);
    observer?.disconnect();
  };
};
