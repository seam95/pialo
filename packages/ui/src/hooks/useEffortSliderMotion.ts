import React from 'react';

import { isRightToLeft } from '@/lib/i18n';
import { prefersReducedMotion } from '@/lib/layoutAnimation';
import { scheduleAnimationFrame } from '@/lib/timing/nextFrame';
import {
    DEFAULT_FX_LEFT,
    DEFAULT_FX_TOP,
    DEFAULT_THUMB_WIDTH,
    FLASH_KEYFRAMES,
    GLOW_KEYFRAMES,
    GROW_SECONDS,
    POP_KEYFRAMES,
    RETRACT_SECONDS,
    RING_KEYFRAMES,
    RING_TIMINGS,
    TOP_LEVEL_POP_KEYFRAMES,
    arrivalSparks,
    buildLattice,
    clamp,
    createMotion,
    drawEffects,
    drawTrail,
    mixRgb,
    readToken,
    springStep,
    type SliderMotion,
    type TrackLayout,
    type TrailColors,
} from '@/components/chat/effortSliderMotion';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';

export interface EffortSliderMotionOptions {
    max: number;
    index: number;
}

export interface EffortSliderMotionApi {
    panelRef: React.RefObject<HTMLDivElement | null>;
    inputRef: React.RefObject<HTMLInputElement | null>;
    trackRef: React.RefObject<HTMLDivElement | null>;
    dotsRef: React.RefObject<HTMLCanvasElement | null>;
    effectsRef: React.RefObject<HTMLCanvasElement | null>;
    thumbRef: React.RefObject<HTMLDivElement | null>;
    knobRef: React.RefObject<HTMLDivElement | null>;
    flashRef: React.RefObject<HTMLDivElement | null>;
    ringRefs: React.RefObject<(HTMLDivElement | null)[]>;
    levelRef: React.RefObject<HTMLSpanElement | null>;
    lit: boolean;
    reducedMotion: boolean;
    inView: boolean;
    thumbOrigin: number;
    draft: number | null;
    beginDrag: () => void;
    moveDrag: () => void;
    inputDrag: (position: number) => boolean;
    endDrag: () => number | null;
}

export function useEffortSliderMotion({ max, index }: EffortSliderMotionOptions): EffortSliderMotionApi {
    const reducedMotion = usePrefersReducedMotion();
    const [lit, setLit] = React.useState(max > 0 && index === max);
    const [draft, setDraft] = React.useState<number | null>(null);
    const [inView, setInView] = React.useState(false);
    const [thumbOrigin] = React.useState(() => (max === 0 ? 0 : clamp(index, 0, max) / max));

    const dragging = draft !== null;
    const inputRef = React.useRef<HTMLInputElement>(null);
    const panelRef = React.useRef<HTMLDivElement>(null);
    const trackRef = React.useRef<HTMLDivElement>(null);
    const dotsRef = React.useRef<HTMLCanvasElement>(null);
    const effectsRef = React.useRef<HTMLCanvasElement>(null);
    const thumbRef = React.useRef<HTMLDivElement>(null);
    const knobRef = React.useRef<HTMLDivElement>(null);
    const flashRef = React.useRef<HTMLDivElement>(null);
    const ringRefs = React.useRef<(HTMLDivElement | null)[]>([]);
    const levelRef = React.useRef<HTMLSpanElement>(null);

    const indexRef = React.useRef(index);
    const motion = React.useRef<SliderMotion>(createMotion(index, max));
    const track = React.useRef<TrackLayout>({
        width: 0,
        height: 0,
        dots: [],
        thumbWidth: DEFAULT_THUMB_WIDTH,
        fxLeft: DEFAULT_FX_LEFT,
        fxTop: DEFAULT_FX_TOP,
    });
    const colors = React.useRef<TrailColors | null>(null);
    const trailSign = React.useRef(1);
    const arrival = React.useRef<Animation[]>([]);
    const glow = React.useRef<Animation | null>(null);
    const cancelFrame = React.useRef<(() => void) | null>(null);
    const lastFrame = React.useRef(0);
    const visible = React.useRef(false);

    const readColors = React.useCallback(() => {
        const element = trackRef.current;
        if (!element) return;
        const accent = readToken(element, '--effort-energy', '#384199');
        const muted = readToken(element, '--muted-foreground', '#71717b');
        const surface = readToken(element, '--surface-elevated', '#ffffff');
        colors.current = { dot: mixRgb(muted, surface, 1 / 3), accent, glint: mixRgb(accent, [255, 255, 255], 0.45) };
    }, []);

    const sizeCanvas = React.useCallback((canvas: HTMLCanvasElement | null) => {
        if (!canvas) return;
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (!width || !height) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        const pixelWidth = Math.round(width * dpr);
        const pixelHeight = Math.round(height * dpr);
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
            canvas.width = pixelWidth;
            canvas.height = pixelHeight;
        }
        canvas.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
    }, []);

    const stopGlow = React.useCallback(() => {
        glow.current?.cancel();
        glow.current = null;
    }, []);

    const startGlow = React.useCallback((delay: number) => {
        glow.current?.cancel();
        glow.current = knobRef.current?.animate(GLOW_KEYFRAMES, { duration: 2600, iterations: Infinity, delay }) ?? null;
    }, []);

    const fireArrival = React.useCallback((now: number, thumbX: number) => {
        const state = motion.current;
        state.trailLive = true;
        if (prefersReducedMotion()) return;
        state.burstStart = now;
        for (const animation of arrival.current) animation.cancel();
        const played: Animation[] = [];
        const play = (element: Element | null | undefined, keyframes: Keyframe[], options: KeyframeEffectOptions) => {
            const animation = element?.animate(keyframes, options);
            if (animation) played.push(animation);
        };
        play(flashRef.current, FLASH_KEYFRAMES, { duration: 550, easing: 'cubic-bezier(.1,.8,.3,1)' });
        RING_TIMINGS.forEach((timing, i) => play(ringRefs.current[i], RING_KEYFRAMES, { ...timing, easing: 'cubic-bezier(.1,.75,.3,1)' }));
        play(knobRef.current, POP_KEYFRAMES, { duration: 550 });
        play(levelRef.current?.lastElementChild, TOP_LEVEL_POP_KEYFRAMES, { duration: 560, easing: 'cubic-bezier(.2,.8,.2,1)' });
        arrival.current = played;
        startGlow(550);
        state.sparks.push(...arrivalSparks(
            thumbX - track.current.fxLeft,
            track.current.height / 2 - track.current.fxTop,
            trailSign.current,
        ));
    }, [startGlow]);

    const step = React.useCallback((time: number, delta: number): boolean => {
        const state = motion.current;
        const { width } = track.current;
        const now = time * 1000;
        const reduced = prefersReducedMotion();
        const sign = trailSign.current;

        if (state.dragging && !state.grabGlide) {
            state.position = state.target;
            state.velocity = 0;
        } else if (reduced) {
            state.position = state.target;
            state.velocity = 0;
        } else {
            springStep(state, state.target, delta);
            state.position = clamp(state.position, -0.15, max + 0.15);
        }

        const thumbWidth = track.current.thumbWidth;
        const ratio = max === 0 ? 0 : clamp(state.position, 0, max) / max;
        const inset = max === 0 ? thumbWidth / 2 : thumbWidth / 2 + ratio * (width - thumbWidth);
        const thumbX = sign > 0 ? inset : width - inset;

        const topOn = Math.round(clamp(state.position, 0, max)) === max && max > 0;
        if (!topOn) state.trailLive = false;
        else if (!state.trailLive && state.position >= max - 0.12) fireArrival(now, thumbX);
        const goal = topOn && state.trailLive ? 1 : 0;
        if (reduced) state.trail = goal;
        else if (state.trail < goal) state.trail = Math.min(goal, state.trail + delta / GROW_SECONDS);
        else if (state.trail > goal) state.trail = Math.max(goal, state.trail - delta / RETRACT_SECONDS);
        state.growing = topOn;

        if (state.lit !== (goal === 1)) {
            state.lit = goal === 1;
            if (!state.lit) stopGlow();
            setLit(state.lit);
        }

        const thumb = thumbRef.current;
        if (thumb && width) {
            const offset = sign * (ratio - thumbOrigin) * (width - thumbWidth);
            thumb.style.transform = `translate3d(${offset.toFixed(2)}px,0,0)`;
        }

        const palette = colors.current;
        const dotsCanvas = dotsRef.current;
        if (palette && dotsCanvas) {
            const context = dotsCanvas.getContext('2d');
            if (context) drawTrail(context, track.current, palette, state, thumbX, now, reduced, sign);
        }
        const effectsCanvas = effectsRef.current;
        let sparksLive = false;
        if (palette && effectsCanvas) {
            const context = effectsCanvas.getContext('2d');
            if (context) {
                sparksLive = drawEffects(
                    { context, width: effectsCanvas.clientWidth, height: effectsCanvas.clientHeight },
                    track.current, palette, state, thumbX, now, delta, sign,
                );
            }
        }

        const bursting = sparksLive || (state.burstStart > 0 && now - state.burstStart < 1300);
        const settled = Math.abs(state.position - state.target) < 0.0005
            && Math.abs(state.velocity) < 0.001
            && state.trail === goal;
        const ambient = !reduced && state.trail > 0;
        return !settled || ambient || bursting;
    }, [fireArrival, max, stopGlow, thumbOrigin]);

    const tick = React.useCallback((now: number) => {
        cancelFrame.current = null;
        const delta = Math.min(0.05, Math.max(0, (now - lastFrame.current) / 1000));
        lastFrame.current = now;
        if (step(now / 1000, delta) && visible.current) {
            cancelFrame.current = scheduleAnimationFrame(tick);
        }
    }, [step]);

    const kick = React.useCallback(() => {
        if (cancelFrame.current || !visible.current) return;
        lastFrame.current = performance.now();
        cancelFrame.current = scheduleAnimationFrame(tick);
    }, [tick]);

    React.useEffect(() => {
        cancelFrame.current?.();
        cancelFrame.current = null;
        kick();
    }, [kick]);

    React.useEffect(() => {
        const element = panelRef.current;
        const Observer = globalThis.IntersectionObserver;
        if (!element || !Observer) {
            visible.current = true;
            setInView(true);
            kick();
            return;
        }
        const observer = new Observer((entries) => {
            const intersecting = entries[entries.length - 1]?.isIntersecting ?? false;
            visible.current = intersecting;
            setInView(intersecting);
            if (intersecting) kick();
        });
        observer.observe(element);
        return () => {
            observer.disconnect();
            visible.current = false;
        };
    }, [kick]);

    React.useLayoutEffect(() => {
        if (dragging && indexRef.current === index) return;
        indexRef.current = index;
        if (dragging) setDraft(index);
        if (inputRef.current) inputRef.current.value = String(index);
        motion.current.target = index;
        kick();
    }, [dragging, index, kick]);

    React.useEffect(() => {
        const state = motion.current;
        const current = clamp(indexRef.current, 0, max);
        const atTop = max > 0 && current === max;
        state.position = current;
        state.velocity = 0;
        state.target = current;
        state.trail = atTop ? 1 : 0;
        state.trailLive = atTop;
        state.growing = atTop;
        state.burstStart = -1;
        state.sparks = [];
        state.dragging = false;
        state.grabGlide = false;
        state.lit = atTop;
        for (const animation of arrival.current) animation.cancel();
        arrival.current = [];
        if (!atTop) stopGlow();
        setDraft(null);
        setLit(atTop);
        const thumb = thumbRef.current;
        const width = track.current.width;
        if (thumb && width) {
            const ratio = max === 0 ? 0 : current / max;
            const offset = trailSign.current * (ratio - thumbOrigin) * (width - track.current.thumbWidth);
            thumb.style.transform = `translate3d(${offset.toFixed(2)}px,0,0)`;
        }
        kick();
    }, [max, kick, stopGlow, thumbOrigin]);

    React.useEffect(() => {
        if (!lit || reducedMotion || !inView) return;
        if (!glow.current) startGlow(0);
        return stopGlow;
    }, [inView, lit, reducedMotion, startGlow, stopGlow]);

    React.useEffect(() => {
        const state = motion.current;
        if (reducedMotion) {
            for (const animation of arrival.current) animation.cancel();
            arrival.current = [];
            state.sparks = [];
            state.burstStart = -1;
            stopGlow();
        }
        kick();
    }, [reducedMotion, kick, stopGlow]);

    React.useEffect(() => {
        const trackElement = trackRef.current;
        if (!trackElement) return;
        const update = () => {
            const width = trackElement.clientWidth;
            const height = trackElement.clientHeight;
            trailSign.current = isRightToLeft(trackElement) ? -1 : 1;
            const thumbWidth = thumbRef.current?.offsetWidth || DEFAULT_THUMB_WIDTH;
            const trackRect = trackElement.getBoundingClientRect();
            const effectsRect = effectsRef.current?.getBoundingClientRect();
            const fxLeft = effectsRect ? effectsRect.left - trackRect.left : DEFAULT_FX_LEFT;
            const fxTop = effectsRect ? effectsRect.top - trackRect.top : DEFAULT_FX_TOP;
            if (width && height) track.current = { width, height, dots: buildLattice(width, height), thumbWidth, fxLeft, fxTop };
            sizeCanvas(dotsRef.current);
            sizeCanvas(effectsRef.current);
            readColors();
            kick();
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(trackElement);
        return () => observer.disconnect();
    }, [kick, readColors, sizeCanvas]);

    React.useEffect(() => {
        const notify = () => {
            readColors();
            kick();
        };
        const observer = new MutationObserver(notify);
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
        return () => observer.disconnect();
    }, [kick, readColors]);

    React.useEffect(() => () => {
        cancelFrame.current?.();
        cancelFrame.current = null;
        for (const animation of arrival.current) animation.cancel();
        stopGlow();
    }, [stopGlow]);

    const beginDrag = React.useCallback(() => {
        const state = motion.current;
        state.dragging = true;
        state.grabGlide = true;
        setDraft(index);
    }, [index]);

    const moveDrag = React.useCallback(() => {
        const state = motion.current;
        if (state.dragging) state.grabGlide = false;
    }, []);

    const inputDrag = React.useCallback((position: number) => {
        const state = motion.current;
        if (!state.dragging) return false;
        const nearest = Math.round(position);
        if (nearest !== Math.round(state.target)) setDraft(nearest);
        state.target = position;
        kick();
        return true;
    }, [kick]);

    const endDrag = React.useCallback(() => {
        const state = motion.current;
        if (!state.dragging) return null;
        state.dragging = false;
        state.grabGlide = false;
        setDraft(null);
        return Math.round(state.target);
    }, []);

    return {
        inputRef,
        panelRef,
        trackRef,
        dotsRef,
        effectsRef,
        thumbRef,
        knobRef,
        flashRef,
        ringRefs,
        levelRef,
        lit,
        reducedMotion,
        inView,
        thumbOrigin,
        draft,
        beginDrag,
        moveDrag,
        inputDrag,
        endDrag,
    };
}
