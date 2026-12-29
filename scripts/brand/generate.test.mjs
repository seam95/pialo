import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';

import sharp from 'sharp';

import { textOutputs } from './generate.mjs';
import { logoMaster, trayLogoPng } from './logo-source.mjs';
import { PIXEL_CUBES, encodeIco, pixelCube } from './raster.mjs';

test('every generated text file matches scripts/brand', () => {
  const stale = [...textOutputs()]
    .filter(([path, text]) => !existsSync(path) || readFileSync(path, 'utf8') !== text)
    .map(([path]) => relative(process.cwd(), path));
  expect(stale).toEqual([]);
});

test('the pixel cube has no anti-aliasing: every pixel is opaque or empty', () => {
  for (const size of Object.keys(PIXEL_CUBES).map(Number)) {
    const pixels = pixelCube(size);
    const alphas = new Set();
    for (let i = 3; i < pixels.length; i += 4) alphas.add(pixels[i]);
    expect([...alphas].sort((a, b) => a - b)).toEqual([0, 255]);
  }
});

test('the pixel cube is outlined: no cube pixel touches an empty one', () => {
  const size = 16;
  const pixels = pixelCube(size);
  const at = (x, y) => (x < 0 || y < 0 || x >= size || y >= size ? null : pixels.subarray((y * size + x) * 4, (y * size + x) * 4 + 4));
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const pixel = at(x, y);
      const isOutline = pixel[3] === 255 && pixel[0] === 0 && pixel[1] === 0 && pixel[2] === 0;
      if (pixel[3] === 0 || isOutline) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const next = at(x + dx, y + dy);
        expect(next !== null && next[3] === 255).toBe(true);
      }
    }
  }
});

test('the app tile is solid up to its rounded edge in both light and dark variants', async () => {
  const light = await sharp(await logoMaster('light')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const dark = await sharp(await logoMaster('dark')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (const { data, info } of [light, dark]) {
    const alphaAt = (x, y) => data[(y * info.width + x) * info.channels + 3];
    expect([alphaAt(0, 0), alphaAt(info.width - 1, 0), alphaAt(0, info.height - 1), alphaAt(info.width - 1, info.height - 1)]).toEqual([0, 0, 0, 0]);
    const inset = Math.round(info.width * 0.08);
    let holes = 0;
    for (let y = inset; y < info.height - inset; y += 1) {
      for (let x = inset; x < info.width - inset; x += 1) {
        if (alphaAt(x, y) !== 255) holes += 1;
      }
    }
    expect(holes).toBe(0);
  }
  const sampleAt = (buf, x, y) => buf.data[(y * buf.info.width + x) * buf.info.channels];
  expect(sampleAt(light, 512, 60)).toBeGreaterThan(220);
  expect(sampleAt(dark, 512, 60)).toBeLessThan(60);
});

test('the menu bar mark is one flat colour without the app tile', async () => {
  const { data, info } = await sharp(await trayLogoPng(36)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const alphaAt = (x, y) => data[(y * info.width + x) * info.channels + 3];
  let minY = info.height;
  let maxY = -1;
  let coloured = 0;
  let clear = 0;
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const at = (y * info.width + x) * info.channels;
      if (data[at + 3] <= 8) {
        clear += 1;
        continue;
      }
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (data[at] !== data[at + 1] || data[at] !== data[at + 2]) coloured += 1;
    }
  }
  // macOS draws the menu bar icon as a template image, so the mark keeps one
  // grey; the app tile's blue would mean the wrong source reached the menu bar.
  expect(coloured).toBe(0);
  // A mark, not a filled square: the corners are clear and a fifth of the
  // square is empty. The app tile would cover about 91 percent of it.
  expect([alphaAt(0, 0), alphaAt(info.width - 1, 0), alphaAt(0, info.height - 1), alphaAt(info.width - 1, info.height - 1)]).toEqual([0, 0, 0, 0]);
  expect(clear / (info.width * info.height)).toBeGreaterThan(0.15);
  expect(maxY - minY + 1).toBeGreaterThanOrEqual(32);
});

test('an .ico directory points at each PNG with its size', () => {
  const pngs = [{ size: 16, png: Buffer.from('a') }, { size: 256, png: Buffer.from('bcd') }];
  const ico = encodeIco(pngs);
  expect(ico.readUInt16LE(2)).toBe(1);
  expect(ico.readUInt16LE(4)).toBe(2);
  expect(ico.readUInt8(6)).toBe(16);
  // 256 px is written as 0.
  expect(ico.readUInt8(6 + 16)).toBe(0);
  const offset = ico.readUInt32LE(6 + 16 + 12);
  expect(ico.subarray(offset, offset + 3).toString()).toBe('bcd');
});
