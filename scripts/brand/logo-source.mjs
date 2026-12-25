// The Pialo app icon comes from one picture (`pialo-icon-source.png`):
// a rounded light tile with the dark D-shaped sweep and grey chevron mark, on
// transparency. This module cuts the empty margin away and hands the result to
// every output in generate.mjs, so macOS, Windows and the web all show the
// same artwork. The macOS menu bar takes its mark from `tray-icon-source.png`
// instead: the mark without the light tile, which a template image drops anyway.

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

const SOURCE = join(dirname(fileURLToPath(import.meta.url)), 'pialo-icon-source.png');
const TRAY_SOURCE = join(dirname(fileURLToPath(import.meta.url)), 'tray-icon-source.png');

/** The square every icon is produced from, in px. */
export const MASTER_SIZE = 1024;

/** Bounding box of every pixel with any opacity. */
const markBounds = ({ data, width, height, channels }) => {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * channels + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX < minX ? null : { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
};

const cropMaster = async () => {
  // The source picture is the finished tile on transparency; its alpha is the
  // shape, so the module only cuts the empty margin away.
  const { data, info } = await sharp(SOURCE).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const bounds = markBounds({ data, width: info.width, height: info.height, channels: info.channels });
  if (!bounds) throw new Error(`No icon tile found in ${SOURCE}`);
  // macOS and Windows expect a square; a tile a few pixels taller than wide
  // would otherwise leave a transparent sliver on one edge.
  return sharp(SOURCE).extract(bounds).resize(MASTER_SIZE, MASTER_SIZE, { fit: 'fill' }).png().toBuffer();
};

let masterPromise;

/** The 1024 px tile with transparent corners, PNG. */
export const logoMaster = () => {
  masterPromise ??= cropMaster();
  return masterPromise;
};

/** The tile at `size` px, PNG. */
export const logoPng = async (size) => sharp(await logoMaster())
  .resize(size, size, { fit: 'fill' })
  .png()
  .toBuffer();

let trayMarkPromise;

/** The single-colour menu-bar mark, cut out of its transparent canvas. */
const trayMark = () => {
  trayMarkPromise ??= (async () => {
    const { data, info } = await sharp(TRAY_SOURCE).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const bounds = markBounds({ data, channels: info.channels, width: info.width, height: info.height });
    if (!bounds) throw new Error(`No menu-bar mark found in ${TRAY_SOURCE}`);
    return sharp(TRAY_SOURCE).extract(bounds).png().toBuffer();
  })();
  return trayMarkPromise;
};

/** The menu-bar mark fits inside a transparent square, centred on both axes.
 * macOS draws it as a template image, so only its alpha shows. */
export const trayLogoPng = async (size) => {
  const mark = await sharp(await trayMark()).resize({ width: size, height: size, fit: 'inside' }).png().toBuffer();
  const { width, height } = await sharp(mark).metadata();
  return sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: mark, left: Math.round((size - width) / 2), top: Math.round((size - height) / 2) }])
    .png()
    .toBuffer();
};

/** The Icon Composer document: one picture layer, so every macOS appearance
 *  shows the artwork unchanged. */
export const appIconDocument = () => ({
  'supported-platforms': { circles: ['watchOS'], squares: 'shared' },
  groups: [
    {
      layers: [{ 'image-name': 'icon.png', name: 'icon' }],
    },
  ],
});

/** Files for the Icon Composer document's Assets folder. */
export const appIconLayers = async () => ({ 'icon.png': await logoMaster() });
