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
