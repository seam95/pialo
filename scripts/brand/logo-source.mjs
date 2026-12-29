import sharp from 'sharp';

import { PIALO_BRAND_PALETTE, pialoLayerSvg, pialoTileSvg, pialoTrayMarkSvg } from './mark.mjs';

export const MASTER_SIZE = 1024;

const hexToSrgb = (hex) => {
  const clean = hex.replace('#', '');
  const r = (parseInt(clean.slice(0, 2), 16) / 255).toFixed(5);
  const g = (parseInt(clean.slice(2, 4), 16) / 255).toFixed(5);
  const b = (parseInt(clean.slice(4, 6), 16) / 255).toFixed(5);
  return `srgb:${r},${g},${b},1.00000`;
};

const masterPromises = new Map();

export const logoMaster = (variant = 'light') => {
  let pending = masterPromises.get(variant);
  if (!pending) {
    pending = sharp(Buffer.from(pialoTileSvg({ size: MASTER_SIZE, variant })))
      .resize(MASTER_SIZE, MASTER_SIZE, { fit: 'fill' })
      .png()
      .toBuffer();
    masterPromises.set(variant, pending);
  }
  return pending;
};

export const logoPng = async (size, variant = 'light') => sharp(await logoMaster(variant))
  .resize(size, size, { fit: 'fill' })
  .png()
  .toBuffer();

export const trayLogoPng = async (size) => sharp(Buffer.from(pialoTrayMarkSvg(size)))
  .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png()
  .toBuffer();

export const appIconDocument = () => ({
  'fill-specializations': [
    {
      value: {
        'linear-gradient': [
          hexToSrgb(PIALO_BRAND_PALETTE.light.tileTop),
          hexToSrgb(PIALO_BRAND_PALETTE.light.tileBottom),
        ],
        orientation: {
          start: { x: 0.5, y: 0 },
          stop: { x: 0.5, y: 1 },
        },
      },
    },
    {
      appearance: 'dark',
      value: {
        'linear-gradient': [
          hexToSrgb(PIALO_BRAND_PALETTE.dark.tileTop),
          hexToSrgb(PIALO_BRAND_PALETTE.dark.tileBottom),
        ],
        orientation: {
          start: { x: 0.5, y: 0 },
          stop: { x: 0.5, y: 1 },
        },
      },
    },
  ],
  groups: [
    {
      layers: [
        {
          'image-name': 'mark-d.png',
          name: 'mark-d',
          'fill-specializations': [
            { value: { solid: hexToSrgb(PIALO_BRAND_PALETTE.light.mark) } },
            { appearance: 'dark', value: { solid: hexToSrgb(PIALO_BRAND_PALETTE.dark.mark) } },
          ],
        },
        {
          'image-name': 'mark-chevron.png',
          name: 'mark-chevron',
          'fill-specializations': [
            { value: { solid: hexToSrgb(PIALO_BRAND_PALETTE.light.accent) } },
            { appearance: 'dark', value: { solid: hexToSrgb(PIALO_BRAND_PALETTE.dark.accent) } },
          ],
        },
      ],
    },
  ],
  'supported-platforms': { circles: ['watchOS'], squares: 'shared' },
});

export const appIconLayers = async () => ({
  'mark-d.png': await sharp(Buffer.from(pialoLayerSvg({ part: 'd', size: MASTER_SIZE }))).png().toBuffer(),
  'mark-chevron.png': await sharp(Buffer.from(pialoLayerSvg({ part: 'chevron', size: MASTER_SIZE }))).png().toBuffer(),
});
