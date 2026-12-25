// The Pialo mark as one-colour vector geometry, traced from the app artwork:
// the heavy D-shaped sweep and the chevron it wraps around. The mark sits on
// a 24-unit grid like the sprite glyphs, with the chevron dimmed so the two
// parts keep their dark and grey contrast in `currentColor`.

/** Inner markup on a 24 grid; the outer `<svg>` owns the viewBox. */
export const pialoMarkInner = ({ color = 'currentColor', chevronOpacity = 0.55 } = {}) => (
  `<g transform="translate(-3.017 -3.01) scale(0.014665)" fill="${color}">`
  + '<path d="M309 358 L1202.5 358 A537.5 537.5 0 0 1 1202.5 1433 L1076 1433 L1253 1228 L1166 1126 A231 231 0 1 0 1191 665 L575 665 Z"/>'
  + `<path d="M308 767 L710 767 L1113 1230 L710 1689 L308 1689 L709 1226 Z" fill-opacity="${chevronOpacity}"/>`
  + '</g>'
);
