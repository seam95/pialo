import { describe, expect, test } from 'bun:test';

import {
  actualSizeView,
  clampOffset,
  clampScale,
  classifyDrag,
  dismissProgress,
  doubleTapView,
  fitScale,
  fitView,
  frameCenterPoint,
  isAtFit,
  normalizeView,
  reanchorView,
  releaseDrag,
  resistScale,
  resizeView,
  stepIndex,
  stepScale,
  zoomAround,
  zoomRange,
} from './imageViewerMath';

describe('imageViewerMath', () => {
  test('fitScale never enlarges small images and shrinks large ones to fit', () => {
    expect(fitScale({ width: 100, height: 80 }, { width: 400, height: 300 })).toBe(1);
    expect(fitScale({ width: 2000, height: 1000 }, { width: 500, height: 500 })).toBe(0.25);
    expect(fitScale({ width: 0, height: 100 }, { width: 500, height: 500 })).toBe(1);
  });

  test('zoomRange, clampScale, resistScale, and isAtFit keep zoom bounds consistent', () => {
    const range = zoomRange(0.25);
    expect(range).toEqual({ min: 0.25, max: 2 });
    expect(clampScale(0.1, range)).toBe(0.25);
    expect(clampScale(5, range)).toBe(2);
    expect(resistScale(0.125, range)).toBeGreaterThan(0.125);
    expect(resistScale(0.125, range)).toBeLessThan(0.25);
    expect(isAtFit(0.252, 0.25)).toBe(true);
    expect(isAtFit(0.3, 0.25)).toBe(false);
  });

  test('fitView and clampOffset respect chrome insets', () => {
    const insets = { top: 56, right: 0, bottom: 64, left: 0 };
    const fitted = fitView({ width: 1000, height: 1000 }, { width: 400, height: 600 }, insets);
    expect(fitted.scale).toBeCloseTo(0.4, 5);
    expect(fitted.y).toBe(-4);

    const clamped = clampOffset({ scale: 1, x: 999, y: -999 }, { width: 1000, height: 1000 }, { width: 400, height: 600 }, insets);
    expect(clamped.x).toBe(300);
    expect(clamped.y).toBe(-264);
  });

  test('zoomAround, frameCenterPoint, and reanchorView keep the focal point anchored', () => {
    const focal = frameCenterPoint({ x: 250, y: 150 }, { left: 100, top: 50, width: 200, height: 200 });
    expect(focal).toEqual({ x: 50, y: 0 });
    const zoomed = zoomAround({ scale: 1, x: 0, y: 0 }, 2, focal);
    expect(zoomed).toEqual({ scale: 2, x: -50, y: 0 });
    const reanchored = reanchorView(zoomed, { left: 100, top: 50, width: 200, height: 200 }, { left: 50, top: 50, width: 300, height: 200 });
    expect(reanchored).toEqual({ scale: 2, x: -50, y: 0 });
  });

  test('doubleTapView zooms in from fit and resets when zoomed', () => {
    const natural = { width: 1000, height: 800 };
    const frame = { width: 500, height: 400 };
    const zoomed = doubleTapView({ scale: 0.5, x: 0, y: 0 }, natural, frame, { x: 0, y: 0 });
    expect(zoomed.scale).toBeCloseTo(1.5, 5);
    const reset = doubleTapView(zoomed, natural, frame, { x: 0, y: 0 });
    expect(reset.scale).toBeCloseTo(0.5, 5);
  });

  test('actualSizeView starts at top-left edge when larger than frame', () => {
    const view = actualSizeView({ width: 1000, height: 800 }, { width: 400, height: 300 });
    expect(view).toEqual({ scale: 1, x: 300, y: 250 });
  });

  test('stepScale, resizeView, and normalizeView handle zoom stops and frame changes', () => {
    const range = zoomRange(0.5);
    expect(stepScale(0.5, 1, range)).toBe(0.75);
    expect(stepScale(1, -1, range)).toBe(0.75);

    const natural = { width: 1000, height: 1000 };
    expect(resizeView({ scale: 0.5, x: 0, y: 0 }, natural, { width: 500, height: 500 }, { width: 400, height: 400 })).toEqual({ scale: 0.4, x: 0, y: 0 });
    expect(normalizeView({ scale: 0.5, x: 0, y: 0 }, natural, { width: 500, height: 500 })).toBeNull();
    expect(normalizeView({ scale: 2, x: 999, y: 0 }, natural, { width: 500, height: 500 })?.x).toBe(750);
  });

  test('drag classification, release rules, dismiss progress, and stepIndex behave as expected', () => {
    expect(classifyDrag(2, 2, true)).toBeNull();
    expect(classifyDrag(20, 5, true)).toBe('page');
    expect(classifyDrag(5, 20, true)).toBe('dismiss');
    expect(classifyDrag(5, 20, false)).toBe('pan');

    expect(releaseDrag('page', { x: -120, y: 0 }, { x: 0, y: 0 }, { width: 400, height: 600 }, { previous: false, next: true })).toBe('next');
    expect(releaseDrag('page', { x: 40, y: 0 }, { x: 0.8, y: 0 }, { width: 400, height: 600 }, { previous: true, next: false })).toBe('previous');
    expect(releaseDrag('page', { x: -120, y: 0 }, { x: 0, y: 0 }, { width: 400, height: 600 }, { previous: false, next: false })).toBe('return');
    expect(releaseDrag('dismiss', { x: 0, y: 150 }, { x: 0, y: 0 }, { width: 400, height: 600 }, { previous: false, next: false })).toBe('dismiss');

    expect(dismissProgress(150, 600)).toBe(0.5);
    expect(stepIndex(0, -1, 3)).toBeNull();
    expect(stepIndex(0, 1, 3)).toBe(1);
    expect(stepIndex(2, 1, 3)).toBeNull();
  });
});
