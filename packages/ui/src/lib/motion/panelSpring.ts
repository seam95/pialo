import { beginLayoutAnimation, prefersReducedMotion } from '@/lib/layoutAnimation';
import { scheduleAnimationFrame } from '@/lib/timing/nextFrame';
import { MOTION_SPRINGS, springEase } from './springs';

const BASE_WIDTH_PX = 480;
const BASE_DURATION_MS = 180;
const MIN_DURATION_MS = 130;
const MAX_DURATION_MS = 230;
const FADE_WINDOW = 0.15;

const evaluateLayoutSpring = springEase({
  duration: MOTION_SPRINGS.layout.duration,
  bounce: 0,
});

export function computePanelSpringDurationMs(widthPx: number): number {
  const safeWidth = Number.isFinite(widthPx) && widthPx > 0 ? widthPx : 0;
  const scaled = Math.round(BASE_DURATION_MS * Math.sqrt(safeWidth / BASE_WIDTH_PX));
  return Math.min(MAX_DURATION_MS, Math.max(MIN_DURATION_MS, scaled));
}

export function samplePanelSpring(progress: number): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  return evaluateLayoutSpring(progress);
}

export function panelFadeOpacity(progress: number, opening: boolean): number {
  const clamped = Math.min(1, Math.max(0, progress));
  if (opening) {
    if (clamped >= FADE_WINDOW) return 1;
    return clamped / FADE_WINDOW;
  }
  const fadeStart = 1 - FADE_WINDOW;
  if (clamped <= fadeStart) return 1;
  return Math.max(0, (1 - clamped) / FADE_WINDOW);
}

export type PanelSpringFrame = {
  size: number;
  opacity: number;
  progress: number;
  opening: boolean;
  settled: boolean;
};

export type PanelSpringRunnerOptions = {
  initialSize: number;
  initialOpen: boolean;
  onFrame: (frame: PanelSpringFrame) => void;
  onSettle?: (open: boolean) => void;
  requestFrame?: (callback: FrameRequestCallback) => number;
  cancelFrame?: (handle: number) => void;
  now?: () => number;
  isReducedMotion?: () => boolean;
};

export type PanelSpringRunner = {
  start: (targetSize: number, opening: boolean) => void;
  snap: (targetSize: number, open: boolean) => void;
  syncSize: (size: number) => void;
  cancel: () => void;
};

export function createPanelSpringRunner(options: PanelSpringRunnerOptions): PanelSpringRunner {
  const now = options.now ?? (() => performance.now());
  const isReducedMotion = options.isReducedMotion ?? prefersReducedMotion;

  let currentSize = options.initialSize;
  let startSize = options.initialSize;
  let targetSize = options.initialSize;
  let opening = options.initialOpen;
  let startTime = 0;
  let durationMs = MIN_DURATION_MS;
  let cancelPendingFrame: (() => void) | null = null;

  const stopFrame = () => {
    cancelPendingFrame?.();
    cancelPendingFrame = null;
  };

  const enqueueFrame = (callback: FrameRequestCallback) => {
    if (options.requestFrame) {
      const handle = options.requestFrame(callback);
      cancelPendingFrame = () => {
        options.cancelFrame?.(handle);
      };
      return;
    }
    cancelPendingFrame = scheduleAnimationFrame(callback);
  };

  const settleAt = (size: number, open: boolean) => {
    stopFrame();
    currentSize = size;
    startSize = size;
    targetSize = size;
    opening = open;
    options.onFrame({
      size,
      opacity: open ? 1 : 0,
      progress: 1,
      opening: open,
      settled: true,
    });
    options.onSettle?.(open);
  };

  const tick: FrameRequestCallback = (timestamp) => {
    cancelPendingFrame = null;
    const elapsed = Math.max(0, timestamp - startTime);
    const progress = durationMs <= 0 ? 1 : Math.min(1, elapsed / durationMs);
    if (progress >= 1) {
      settleAt(targetSize, opening);
      return;
    }
    const eased = samplePanelSpring(progress);
    currentSize = startSize + (targetSize - startSize) * eased;
    options.onFrame({
      size: currentSize,
      opacity: panelFadeOpacity(progress, opening),
      progress,
      opening,
      settled: false,
    });
    enqueueFrame(tick);
  };

  return {
    start(nextTargetSize, nextOpening) {
      stopFrame();
      const travel = Math.abs(nextTargetSize - currentSize);
      if (isReducedMotion() || travel < 0.5) {
        settleAt(nextTargetSize, nextOpening);
        return;
      }
      startSize = currentSize;
      targetSize = nextTargetSize;
      opening = nextOpening;
      durationMs = computePanelSpringDurationMs(travel);
      startTime = now();
      beginLayoutAnimation(durationMs);
      options.onFrame({
        size: startSize,
        opacity: panelFadeOpacity(0, opening),
        progress: 0,
        opening,
        settled: false,
      });
      enqueueFrame(tick);
    },
    snap(nextTargetSize, open) {
      settleAt(nextTargetSize, open);
    },
    syncSize(size) {
      stopFrame();
      currentSize = size;
      startSize = size;
      targetSize = size;
    },
    cancel() {
      stopFrame();
    },
  };
}
