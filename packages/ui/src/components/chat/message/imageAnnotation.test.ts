import { describe, expect, test } from 'bun:test';

import {
  arrowHead,
  bounds,
  emptyHistory,
  enoughExtent,
  handles,
  history,
  penPath,
  placeText,
  textPlacement,
  transformMark,
  type Mark,
} from './imageAnnotation';
import { annotatedName, canExportPicture, exportSize } from './imageAnnotationExport';

describe('imageAnnotation', () => {
  test('history records snapshots and supports undo, redo, and reset', () => {
    const first: Mark = { id: 1, kind: 'pen', color: '#EF4444', width: 4, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] };
    const second: Mark = { id: 2, kind: 'rectangle', color: '#3B82F6', width: 4, points: [{ x: 5, y: 5 }, { x: 25, y: 20 }] };
    const s1 = history(emptyHistory, [first]);
    const s2 = history(s1, [first, second]);
    const undone = history(s2, 'undo');
    expect(undone.marks).toEqual([first]);
    expect(history(undone, 'redo').marks).toEqual([first, second]);
    expect(history(s2, 'reset')).toEqual(emptyHistory);
  });

  test('bounds, enoughExtent, handles, penPath, and arrowHead compute geometry accurately', () => {
    const rect: Mark = { id: 1, kind: 'rectangle', color: '#EF4444', width: 4, points: [{ x: 20, y: 30 }, { x: 10, y: 10 }] };
    expect(bounds(rect.points)).toEqual({ x: 10, y: 10, width: 10, height: 20 });
    expect(enoughExtent(rect)).toBe(true);
    expect(enoughExtent({ ...rect, points: [{ x: 10, y: 10 }, { x: 12, y: 12 }] })).toBe(false);
    expect(handles(rect)).toEqual([
      { x: 10, y: 10 },
      { x: 20, y: 10 },
      { x: 20, y: 30 },
      { x: 10, y: 30 },
    ]);

    const arrow: Mark = { id: 2, kind: 'arrow', color: '#10B981', width: 4, points: [{ x: 0, y: 0 }, { x: 40, y: 0 }] };
    expect(handles(arrow)).toEqual([{ x: 0, y: 0 }, { x: 40, y: 0 }]);
    expect(arrowHead(arrow.points, 4)).toContain('40,0');
    expect(penPath([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }])).toBe('M0 0 Q10 10 15 5 L20 0');
  });

  test('transformMark moves shapes and scales corners', () => {
    const rect: Mark = { id: 1, kind: 'rectangle', color: '#EF4444', width: 4, points: [{ x: 10, y: 10 }, { x: 30, y: 30 }] };
    expect(transformMark(rect, { x: 0, y: 0 }, { x: 5, y: -5 }, -1).points).toEqual([
      { x: 15, y: 5 },
      { x: 35, y: 25 },
    ]);
    const resized = transformMark(rect, { x: 30, y: 30 }, { x: 50, y: 40 }, 2);
    expect(bounds(resized.points)).toEqual({ x: 10, y: 10, width: 40, height: 30 });
  });

  test('textPlacement detects LTR and RTL direction and placeText wraps within image bounds', () => {
    expect(textPlacement('Hello', { x: 10, width: 100 })).toEqual({ direction: 'ltr', x: 10 });
    expect(textPlacement('مرحبا', { x: 10, width: 100 })).toEqual({ direction: 'rtl', x: 110 });

    const placed = placeText(
      { id: 3, kind: 'text', color: '#FFFFFF', width: 2, font: 20, points: [{ x: 190, y: 180 }, { x: 190, y: 180 }] },
      'One two three four five six seven eight',
      { width: 200, height: 200 },
      (line) => line.length * 10,
    );
    expect((placed.lines ?? []).length).toBeGreaterThan(1);
    expect(bounds(placed.points).x + bounds(placed.points).width).toBeLessThanOrEqual(200);
  });

  test('export helpers cap pixel budget, sanitize names, and check origin eligibility', () => {
    expect(exportSize({ width: 8000, height: 8000 }).width).toBeLessThanOrEqual(4000);
    expect(annotatedName('shot-annotated.png', false)).toBe('shot-annotated.png');
    expect(annotatedName('shot.webp', true)).toBe('shot-annotated.jpg');
    expect(canExportPicture({ url: 'data:image/png;base64,a' }, undefined)).toBe(true);
    expect(canExportPicture({ url: '/api/pi/images/s1/abc', protected: true }, undefined)).toBe(false);
    expect(canExportPicture({ url: '/api/pi/images/s1/abc', protected: true }, new Blob(['x']))).toBe(true);
  });
});
