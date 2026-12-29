import sharp from 'sharp';

import { pialoLayerSvg, pialoTileSvg, pialoTrayMarkSvg } from './mark.mjs';

export const MASTER_SIZE = 1024;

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
          'srgb:1.00000,1.00000,1.00000,1.00000',
          'srgb:0.94118,0.95294,0.94902,1.00000',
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
          'srgb:0.13725,0.14902,0.15294,1.00000',
          'srgb:0.07843,0.08627,0.09020,1.00000',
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
            { value: { solid: 'srgb:0.08627,0.08627,0.08627,1.00000' } },
            { appearance: 'dark', value: { solid: 'srgb:0.94902,0.94902,0.94902,1.00000' } },
          ],
        },
        {
          'image-name': 'mark-chevron.png',
          name: 'mark-chevron',
          'fill-specializations': [
            { value: { solid: 'srgb:0.10588,0.40000,0.41176,1.00000' } },
            { appearance: 'dark', value: { solid: 'srgb:0.36471,0.71373,0.72157,1.00000' } },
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
