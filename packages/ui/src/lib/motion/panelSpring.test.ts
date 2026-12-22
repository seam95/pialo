import { describe, expect, test } from 'bun:test';
import {
  computePanelSpringDurationMs,
  createPanelSpringRunner,
  panelFadeOpacity,
  samplePanelSpring,
  type PanelSpringFrame,
} from './panelSpring';

describe('panelSpring', () => {
  test('scales duration by sqrt(width / 480) and clamps between 130ms and 230ms', () => {
    expect(computePanelSpringDurationMs(0)).toBe(130);
    expect(computePanelSpringDurationMs(120)).toBe(130);
    expect(computePanelSpringDurationMs(480)).toBe(180);
    expect(computePanelSpringDurationMs(320)).toBe(147);
    expect(computePanelSpringDurationMs(1200)).toBe(230);
  });

  test('is critically damped with no overshoot and settles monotonically', () => {
    let previous = 0;
    for (let step = 0; step <= 20; step += 1) {
      const value = samplePanelSpring(step / 20);
      expect(value).toBeGreaterThanOrEqual(previous);
      expect(value).toBeLessThanOrEqual(1);
      previous = value;
    }
    expect(previous).toBe(1);
  });

  test('fades closing opacity over the final 15% and opening opacity over the first 15%', () => {
    expect(panelFadeOpacity(0, false)).toBe(1);
    expect(panelFadeOpacity(0.85, false)).toBe(1);
    expect(panelFadeOpacity(0.925, false)).toBeCloseTo(0.5, 4);
    expect(panelFadeOpacity(1, false)).toBe(0);

    expect(panelFadeOpacity(0, true)).toBe(0);
    expect(panelFadeOpacity(0.075, true)).toBeCloseTo(0.5, 4);
    expect(panelFadeOpacity(0.15, true)).toBe(1);
    expect(panelFadeOpacity(1, true)).toBe(1);
  });

  test('runs zero-frame snap under reduced motion and animates smoothly otherwise', () => {
    let clock = 0;
    const queued: FrameRequestCallback[] = [];
    const frames: PanelSpringFrame[] = [];
    const settled: boolean[] = [];

    const reduced = createPanelSpringRunner({
      initialSize: 0,
      initialOpen: false,
      onFrame: (frame) => frames.push(frame),
      onSettle: (open) => settled.push(open),
      requestFrame: (cb) => queued.push(cb),
      cancelFrame: () => { queued.length = 0; },
      now: () => clock,
      isReducedMotion: () => true,
    });
    reduced.start(300, true);
    expect(queued).toHaveLength(0);
    expect(frames).toEqual([{ size: 300, opacity: 1, progress: 1, opening: true, settled: true }]);
    expect(settled).toEqual([true]);

    frames.length = 0;
    settled.length = 0;
    const runner = createPanelSpringRunner({
      initialSize: 480,
      initialOpen: true,
      onFrame: (frame) => frames.push(frame),
      onSettle: (open) => settled.push(open),
      requestFrame: (cb) => queued.push(cb),
      cancelFrame: () => { queued.length = 0; },
      now: () => clock,
      isReducedMotion: () => false,
    });
    runner.start(0, false);
    expect(queued).toHaveLength(1);
    clock = 90;
    queued.shift()?.(clock);
    const midFrame = frames.at(-1);
    expect(midFrame?.settled).toBe(false);
    expect(midFrame?.opacity).toBe(1);
    expect(midFrame!.size).toBeGreaterThan(0);
    expect(midFrame!.size).toBeLessThan(480);

    clock = 180;
    queued.shift()?.(clock);
    expect(frames.at(-1)).toEqual({ size: 0, opacity: 0, progress: 1, opening: false, settled: true });
    expect(settled).toEqual([false]);
  });
});
