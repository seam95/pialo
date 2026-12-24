import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const uint32 = (...values) => {
  const bytes = Buffer.alloc(4 * values.length);
  values.forEach((value, i) => bytes.writeUInt32BE(value, i * 4));
  return bytes;
};

const chunk = (type, ...parts) => {
  const data = Buffer.concat([Buffer.from(type), ...parts]);
  return Buffer.concat([uint32(data.length - 4), data, uint32(crc32(data))]);
};

function mask(name, width, height, frames, delay, alpha) {
  const size = uint32(width, height);
  const timeline = [];
  for (let frame = 0; frame < frames; frame++) {
    const stride = 1 + 2 * width;
    const pixels = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        pixels[y * stride + 2 * x + 2] = alpha(x, y, frame);
      }
    }
    const last = timeline.at(-1);
    if (last && pixels.every((value, i) => Math.abs(value - last.pixels[i]) <= 7)) {
      last.duration += delay;
    } else {
      timeline.push({ pixels, duration: delay });
    }
  }
  const chunks = [
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', size, Buffer.from([8, 4, 0, 0, 0])),
    chunk('acTL', uint32(timeline.length, 0)),
  ];
  let sequence = 0;
  for (const { pixels, duration } of timeline) {
    chunks.push(chunk('fcTL', uint32(sequence++), size, uint32(0, 0), Buffer.from([0, duration, 0, 100, 0, 0])));
    const data = deflateSync(pixels);
    chunks.push(sequence === 1 ? chunk('IDAT', data) : chunk('fdAT', uint32(sequence++), data));
  }
  chunks.push(chunk('IEND'));
  writeFileSync(new URL(`../packages/ui/src/assets/${name}.png`, import.meta.url), Buffer.concat(chunks));
}

for (const rtl of [false, true]) {
  mask(rtl ? 'sweep-rtl' : 'sweep', 128, 1, 50, 5, (x, _, frame) => {
    const position = ((rtl ? 127 - x : x) + 0.5) / 128;
    const distance = Math.abs(position - (2 * frame / 50 - 0.5));
    return Math.round(160 + 95 * Math.max(0, 1 - distance / 0.39));
  });
}
