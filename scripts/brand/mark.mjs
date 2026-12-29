export const PIALO_MARK_TRANSFORM = 'translate(-3.017 -3.01) scale(0.014665)';

export const PIALO_D_PATH =
  'M309 358 L1202.5 358 A537.5 537.5 0 0 1 1202.5 1433 L1076 1433 L1253 1228 L1166 1126 A231 231 0 1 0 1191 665 L575 665 Z';

export const PIALO_CHEVRON_PATH =
  'M308 767 L710 767 L1113 1230 L710 1689 L308 1689 L709 1226 Z';

export const PIALO_BRAND_PALETTE = {
  light: {
    tileTop: '#ffffff',
    tileBottom: '#f0f3f2',
    stroke: 'rgba(22,22,22,0.09)',
    mark: '#161616',
    accent: '#1b6669',
  },
  dark: {
    tileTop: '#232627',
    tileBottom: '#141617',
    stroke: 'rgba(255,255,255,0.12)',
    mark: '#f2f2f2',
    accent: '#5db6b8',
  },
};

export const pialoMarkInner = ({
  color = 'currentColor',
  chevronColor = color,
  chevronOpacity = 0.55,
} = {}) => {
  const opacityAttr = chevronOpacity === 1 ? '' : ` fill-opacity="${chevronOpacity}"`;
  if (chevronColor === color) {
    return (
      `<g transform="${PIALO_MARK_TRANSFORM}" fill="${color}">`
      + `<path d="${PIALO_D_PATH}"/>`
      + `<path d="${PIALO_CHEVRON_PATH}"${opacityAttr}/>`
      + '</g>'
    );
  }
  return (
    `<g transform="${PIALO_MARK_TRANSFORM}">`
    + `<path d="${PIALO_D_PATH}" fill="${color}"/>`
    + `<path d="${PIALO_CHEVRON_PATH}" fill="${chevronColor}"${opacityAttr}/>`
    + '</g>'
  );
};

export const pialoInlineSplashMarkup = () => (
  '<g transform="translate(-50 -50) scale(4.166667)">'
  + pialoMarkInner({
    color: 'currentColor',
    chevronColor: 'var(--splash-accent, #1b6669)',
    chevronOpacity: 1,
  })
  + '</g>'
);

export const pialoTileSvg = ({ size = 1024, variant = 'light' } = {}) => {
  const palette = PIALO_BRAND_PALETTE[variant] ?? PIALO_BRAND_PALETTE.light;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none">`
    + '<defs>'
    + '<linearGradient id="pialo-tile-bg" x1="0" y1="0" x2="0" y2="1">'
    + `<stop offset="0%" stop-color="${palette.tileTop}"/>`
    + `<stop offset="100%" stop-color="${palette.tileBottom}"/>`
    + '</linearGradient>'
    + '</defs>'
    + '<rect x="0" y="0" width="24" height="24" rx="5.4" fill="url(#pialo-tile-bg)"/>'
    + `<rect x="0.08" y="0.08" width="23.84" height="23.84" rx="5.32" stroke="${palette.stroke}" stroke-width="0.16"/>`
    + '<g transform="translate(3 3) scale(0.75)">'
    + pialoMarkInner({ color: palette.mark, chevronColor: palette.accent, chevronOpacity: 1 })
    + '</g>'
    + '</svg>\n'
  );
};

export const pialoFaviconSvg = () => (
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 24 24" fill="none">'
  + '<style>'
  + `.tile{fill:#f6f8f7;stroke:${PIALO_BRAND_PALETTE.light.stroke}}`
  + `.body{fill:${PIALO_BRAND_PALETTE.light.mark}}`
  + `.accent{fill:${PIALO_BRAND_PALETTE.light.accent}}`
  + '@media (prefers-color-scheme:dark){'
  + `.tile{fill:#1b1e1f;stroke:${PIALO_BRAND_PALETTE.dark.stroke}}`
  + `.body{fill:${PIALO_BRAND_PALETTE.dark.mark}}`
  + `.accent{fill:${PIALO_BRAND_PALETTE.dark.accent}}`
  + '}'
  + '</style>'
  + '<rect class="tile" x="0.4" y="0.4" width="23.2" height="23.2" rx="5.4" stroke-width="0.8"/>'
  + '<g transform="translate(3 3) scale(0.75)">'
  + `<g transform="${PIALO_MARK_TRANSFORM}">`
  + `<path class="body" d="${PIALO_D_PATH}"/>`
  + `<path class="accent" d="${PIALO_CHEVRON_PATH}"/>`
  + '</g>'
  + '</g>'
  + '</svg>\n'
);

export const pialoLayerSvg = ({ part, size = 1024 } = {}) => {
  const path = part === 'chevron' ? PIALO_CHEVRON_PATH : PIALO_D_PATH;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none">`
    + '<g transform="translate(3 3) scale(0.75)">'
    + `<g transform="${PIALO_MARK_TRANSFORM}">`
    + `<path d="${path}" fill="#ffffff"/>`
    + '</g>'
    + '</g>'
    + '</svg>\n'
  );
};

export const pialoTrayMarkSvg = (size) => (
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="270 288 1508 1472" fill="none">`
  + `<path d="${PIALO_D_PATH}" fill="#000000"/>`
  + `<path d="${PIALO_CHEVRON_PATH}" fill="#000000"/>`
  + '</svg>\n'
);

export const pialoUiMarkModule = () => (
  `export const PIALO_MARK_TRANSFORM = '${PIALO_MARK_TRANSFORM}';\n`
  + `export const PIALO_D_PATH =\n  '${PIALO_D_PATH}';\n`
  + `export const PIALO_CHEVRON_PATH =\n  '${PIALO_CHEVRON_PATH}';\n`
);
