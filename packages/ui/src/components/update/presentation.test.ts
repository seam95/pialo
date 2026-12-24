import { describe, expect, test } from 'bun:test';
import { readPresentation } from './presentation';

const validPayload = {
  icons: ['terminal', 'git-branch'],
  viewBox: { width: 220, height: 112 },
  paths: [
    {
      d: 'M10 20 L100 80',
      stroke: 'accent',
      fill: 'tint',
      width: 2,
      opacity: 0.8,
      dashed: true,
      transform: 'translate(4, 2) scale(1)',
    },
  ],
};

describe('readPresentation', () => {
  test('accepts valid JSON strings', () => {
    expect(readPresentation(JSON.stringify(validPayload))).toEqual(validPayload);
    expect(readPresentation(JSON.stringify({
      icons: ['sparkling'],
      paths: [{ d: 'M0 0 H10 V10 Z' }],
    }))).toEqual({
      icons: ['sparkling'],
      paths: [{ d: 'M0 0 H10 V10 Z' }],
    });
  });

  test('drops payloads exceeding 12 KiB including multibyte strings', () => {
    const oversized = JSON.stringify({
      icons: ['sparkling'],
      paths: Array.from({ length: 30 }, () => ({ d: `M0 0 ${'L10 10 '.repeat(60)}` })),
    });
    expect(readPresentation(oversized)).toBeUndefined();
    expect(readPresentation('x'.repeat(12_289))).toBeUndefined();
  });

  test('rejects invalid viewBox, palette tokens, icons, paths, transforms, extra keys, and malformed JSON', () => {
    const cases: string[] = [
      '',
      '{not json',
      '{"icons":["sparkling"],"paths":[{"d":"M0 0"}]}\n',
      JSON.stringify({ ...validPayload, viewBox: { width: 0, height: 112 } }),
      JSON.stringify({ ...validPayload, viewBox: { width: -10, height: 112 } }),
      JSON.stringify({ ...validPayload, viewBox: { width: 100.5, height: 112 } }),
      JSON.stringify({ ...validPayload, viewBox: { width: 2048, height: 112 } }),
      JSON.stringify({ ...validPayload, viewBox: { width: '220', height: 112 } }),
      JSON.stringify({ ...validPayload, icons: ['group'] }),
      JSON.stringify({ ...validPayload, icons: [] }),
      JSON.stringify({ ...validPayload, icons: ['team', 'terminal', 'mic', 'edit'] }),
      JSON.stringify({ ...validPayload, paths: [{ d: 'M0 0', stroke: '#ff0000' }] }),
      JSON.stringify({ ...validPayload, paths: [{ d: 'M0 0', fill: 'url(#evil)' }] }),
      JSON.stringify({ ...validPayload, paths: [{ d: 'alert(1)' }] }),
      JSON.stringify({ ...validPayload, paths: [{ d: `M0 0 ${'L1 1'.repeat(140)}` }] }),
      JSON.stringify({ ...validPayload, paths: [{ d: 'M0 0', transform: 'matrix(1,0,0,1,0,0)' }] }),
      JSON.stringify({ ...validPayload, paths: [{ d: 'M0 0', onclick: 'alert(1)' }] }),
      JSON.stringify({ ...validPayload, extra: true }),
    ];
    for (const input of cases) {
      expect(readPresentation(input)).toBeUndefined();
    }
  });
});
