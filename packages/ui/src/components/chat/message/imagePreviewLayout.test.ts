import { describe, expect, test } from 'bun:test';

import { cardFrameBudget, getCardLayout, stripHeight, thumbnailSide, titleRowFitsScaleControls } from './imagePreviewLayout';

const desktop = { width: 1400, height: 900 };
const chrome = { header: 32, strip: 0, safeTop: 0, safeBottom: 0 };

describe('imagePreviewLayout', () => {
  test('stripHeight adds padding on both sides of the thumbnail', () => {
    expect(thumbnailSide('card')).toBe(56);
    expect(thumbnailSide('phone')).toBe(48);
    expect(stripHeight('card')).toBe(72);
    expect(stripHeight('phone')).toBe(64);
  });

  test('cardFrameBudget reserves strip and safe-area height with a minimum floor', () => {
    expect(cardFrameBudget(900, 88, 20)).toBe(792);
    expect(cardFrameBudget(200, 120, 20)).toBe(160);
  });

  test('getCardLayout keeps a small picture at natural size and expands the frame when zoomed', () => {
    const fitted = getCardLayout({ width: 88, height: 24 }, desktop, chrome, false);
    expect(fitted.picture).toEqual({ width: 88, height: 24 });
    expect(fitted.frame).toEqual({ width: 88, height: 24 });
    expect(fitted.columnWidth).toBe(1050);

    const zoomed = getCardLayout({ width: 88, height: 24 }, desktop, chrome, true);
    expect(zoomed.frame.width).toBe(1050);
    expect(zoomed.frame.height).toBeGreaterThan(24);
  });

  test('getCardLayout shrinks large pictures to fit and uses the max box before load', () => {
    const fitted = getCardLayout({ width: 2000, height: 1000 }, desktop, chrome, false);
    expect(fitted.picture).toEqual({ width: 1050, height: 525 });

    const pending = getCardLayout(null, desktop, chrome, false);
    expect(pending.picture).toEqual({ width: 1050, height: 675 });
  });

  test('titleRowFitsScaleControls drops scale controls when the column gets narrow', () => {
    expect(titleRowFitsScaleControls(480, 1)).toBe(true);
    expect(titleRowFitsScaleControls(240, 2)).toBe(false);
  });
});
