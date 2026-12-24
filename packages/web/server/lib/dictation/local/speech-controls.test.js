import { expect, it } from 'vitest';
import { speechWav } from './speech-controls.js';

const rate = 24000;
const tone = Int16Array.from({ length: rate }, (_, i) => Math.round(12000 * Math.sin((2 * Math.PI * 200 * i) / rate)));
const pcm = Buffer.from(tone.buffer);

it.each([[1, 1], [1.5, 1], [2, 1], [1, 0.7], [1, 1.5], [0.5, 2], [2, 0.5]])(
  'plays at %sx with independent pitch %s and keeps the final sound',
  async (speed, pitch) => {
    const wav = await speechWav(pcm, rate, speed, pitch);
    const samples = new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2);
    expect(samples.length).toBe(Math.round(rate / speed));
    const cycles = samples.filter((value, i) => value > 0 && samples[i - 1] <= 0).length;
    expect(Math.abs(cycles * speed - 200 * pitch)).toBeLessThan(5);
    const tail = new Int16Array(rate);
    tail.set(tone.subarray(-480), rate - 480);
    const ending = await speechWav(Buffer.from(tail.buffer), rate, speed, pitch);
    expect(Math.max(...new Int16Array(ending.buffer, ending.byteOffset + ending.length - 400, 200))).toBeGreaterThan(11000);
  },
);

it('does not leak surrounding bytes from a pooled Buffer when stretch returns the input view', async () => {
  const pool = Buffer.alloc(1024, 0x7f);
  const slice = pool.subarray(128, 128 + 200);
  slice.fill(0);
  const wav = await speechWav(slice, rate, 1.0001, 1);
  expect(wav.length).toBe(44 + slice.length);
  expect(wav.subarray(44).every((byte) => byte === 0)).toBe(true);
});
