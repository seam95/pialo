export type RGB = readonly [number, number, number];

export interface Dot {
    x: number;
    y: number;
    density: number;
    jitter: number;
    phase: number;
    speed: number;
}

export interface Spark {
    x: number;
    y: number;
    vx: number;
    vy: number;
    age: number;
    life: number;
    size: number;
    mix: number;
}

export interface TrackLayout {
    width: number;
    height: number;
    dots: Dot[];
    thumbWidth: number;
    fxLeft: number;
    fxTop: number;
}

export interface SliderMotion {
    position: number;
    velocity: number;
    target: number;
    trail: number;
    trailLive: boolean;
    growing: boolean;
    burstStart: number;
    dragging: boolean;
    grabGlide: boolean;
    lit: boolean;
    sparks: Spark[];
    fxDirty: boolean;
}

export interface TrailColors {
    dot: RGB;
    accent: RGB;
    glint: RGB;
}

export interface WordMotion {
    direction: number;
    animate: boolean;
}

export interface LevelWord {
    key: number;
    text: string;
    top: boolean;
    enter: WordMotion;
    exit: WordMotion | null;
}

export const DEFAULT_THUMB_WIDTH = 16;
export const DEFAULT_FX_LEFT = -32;
export const DEFAULT_FX_TOP = -40;
export const DOT_PITCH = 3.5;
export const DOT_SIZE = 1.5;
export const TRAIL_LENGTH = 0.75;
export const GROW_SECONDS = 0.6;
export const RETRACT_SECONDS = 0.35;

export const STILL: WordMotion = { direction: 1, animate: false };
export const ROLL_TIMING = { duration: 380, easing: 'cubic-bezier(.3,1.3,.5,1)' } as const;
export const LEVEL_MASK = 'linear-gradient(to bottom, transparent 0, #000 6px, #000 calc(100% - 6px), transparent 100%)';

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const TAU = Math.PI * 2;

export const smoothstep = (edge0: number, edge1: number, x: number) => {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
};

export const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

export const hash = (n: number) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
};

export const mixRgb = (a: RGB, b: RGB, t: number): RGB => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
];

export const rgba = (color: RGB, alpha: number) =>
    `rgba(${Math.round(clamp(color[0], 0, 255))},${Math.round(clamp(color[1], 0, 255))},${Math.round(clamp(color[2], 0, 255))},${alpha})`;

export const springStep = (
    state: { position: number; velocity: number },
    target: number,
    delta: number,
    stiffness = 520,
    damping = 0.72,
) => {
    const c = 2 * Math.sqrt(stiffness) * damping;
    for (let i = 0; i < 2; i += 1) {
        const acceleration = stiffness * (target - state.position) - c * state.velocity;
        state.velocity += (acceleration * delta) / 2;
        state.position += (state.velocity * delta) / 2;
    }
};

export const parseColor = (value: string): RGB => {
    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!probe) return [128, 128, 128];
    probe.fillStyle = '#808080';
    probe.fillStyle = value.trim();
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    return [r, g, b];
};

export const readToken = (element: Element, token: string, fallback: string): RGB =>
    parseColor(getComputedStyle(element).getPropertyValue(token).trim() || fallback);

export const buildLattice = (width: number, height: number): Dot[] => {
    const columns = Math.floor((width - 4) / DOT_PITCH);
    const rows = Math.floor((height - 4) / DOT_PITCH);
    const left = (width - (columns - 1) * DOT_PITCH) / 2;
    const top = (height - (rows - 1) * DOT_PITCH) / 2;
    const dots: Dot[] = [];
    for (let column = 0; column < columns; column += 1) {
        for (let row = 0; row < rows; row += 1) {
            const seed = column * 31 + row * 7 + 1;
            dots.push({
                x: left + column * DOT_PITCH,
                y: top + row * DOT_PITCH,
                density: hash(seed),
                jitter: hash(seed + 1.13),
                phase: hash(seed + 0.37) * TAU,
                speed: 2 + hash(seed + 0.71) * 5,
            });
        }
    }
    return dots;
};

export const arrivalSparks = (x: number, y: number, trailSign: number): Spark[] =>
    Array.from({ length: 110 }, (_, i) => {
        const alongTrail = i < 78;
        const angle = alongTrail
            ? (trailSign < 0 ? 0 : Math.PI) + (Math.random() - 0.5) * 1.3
            : Math.random() * TAU;
        const speed = alongTrail ? 160 + Math.random() * 520 : 70 + Math.random() * 230;
        return {
            x: x + (Math.random() - 0.5) * 6,
            y: y + (Math.random() - 0.5) * 14,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed * (alongTrail ? 0.75 : 1),
            age: 0,
            life: 0.45 + Math.random() * 0.75,
            size: Math.random() < 0.25 ? 2.5 : 1.5,
            mix: Math.random(),
        };
    });

export const drawTrail = (
    context: CanvasRenderingContext2D,
    track: TrackLayout,
    colors: TrailColors,
    state: SliderMotion,
    thumbX: number,
    now: number,
    reduced: boolean,
    trailSign: number,
) => {
    const { width, height } = track;
    context.clearRect(0, 0, width, height);
    if (!width || state.trail <= 0) return;
    const growth = state.growing ? easeOutCubic(state.trail) : state.trail;
    const { dot, accent, glint } = colors;
    const t = now / 1000;
    const start = thumbX - trailSign * track.thumbWidth / 2;
    const length = width * TRAIL_LENGTH;

    const bloom = context.createLinearGradient(start, 0, start - trailSign * length, 0);
    bloom.addColorStop(0, rgba(accent, 0.26 * smoothstep(0, 0.35, growth)));
    bloom.addColorStop(1, rgba(accent, 0));
    context.fillStyle = bloom;
    context.fillRect(
        trailSign > 0 ? Math.max(0, start - length) : start,
        0,
        trailSign > 0 ? Math.min(length, start) : Math.min(length, width - start),
        height,
    );

    const pulses = reduced ? [] : [(t * 0.48) % 1.3, (t * 0.48 + 0.62) % 1.3];
    const pulseStrength = reduced ? 0 : smoothstep(0.55, 1, growth);
    const flashWindow = state.growing && !reduced ? 1 - smoothstep(0.9, 1, growth) : 0;
    const since = now - state.burstStart;
    const burstGlow = state.burstStart > 0 && since < 1500 && !reduced ? Math.exp(-since / 280) : 0;

    for (const d of track.dots) {
        const n = ((start - d.x) * trailSign) / length;
        if (n < 0 || n > 1) continue;

        const threshold = n * 0.82 + d.jitter * 0.18;
        const appear = clamp((growth - threshold) / 0.07, 0, 1);
        if (appear <= 0) continue;

        let pulse = 0;
        for (const p of pulses) {
            const distance = n - p;
            pulse += Math.exp(-(distance * distance) / (2 * 0.045 * 0.045));
        }
        pulse = Math.min(1, pulse) * pulseStrength * (1 - n * 0.35);

        const density = 0.9 - 0.8 * Math.pow(n, 0.85) + pulse * 0.25 + burstGlow * 0.75;
        if (d.density > density) continue;

        let alpha = 0.95 - 0.68 * n;
        const tint = clamp(1 - smoothstep(0.2, 1, n) * 0.85, 0, 1);
        let white = 0;

        if (flashWindow > 0) {
            const flash = Math.exp(-(growth - threshold) / 0.05) * flashWindow;
            alpha += flash * 0.5;
            white += flash * 0.7;
        }
        if (!reduced) alpha *= 0.66 + 0.34 * Math.sin(t * d.speed + d.phase);
        alpha += pulse * 0.6 + burstGlow * 0.7;
        white += pulse * 0.55 + burstGlow * 0.55;
        alpha *= appear * (1 - smoothstep(0.82, 1, n) * 0.6);

        alpha = clamp(alpha, 0, 1);
        if (alpha < 0.02) continue;
        white = clamp(white, 0, 1);
        const red = (dot[0] + (accent[0] - dot[0]) * tint) * (1 - white) + glint[0] * white;
        const green = (dot[1] + (accent[1] - dot[1]) * tint) * (1 - white) + glint[1] * white;
        const blue = (dot[2] + (accent[2] - dot[2]) * tint) * (1 - white) + glint[2] * white;
        context.globalAlpha = alpha;
        context.fillStyle = `rgb(${red | 0},${green | 0},${blue | 0})`;
        context.fillRect(d.x - DOT_SIZE / 2, d.y - DOT_SIZE / 2, DOT_SIZE, DOT_SIZE);
    }
    context.globalAlpha = 1;
};

export const drawEffects = (
    surface: { context: CanvasRenderingContext2D; width: number; height: number },
    track: TrackLayout,
    colors: TrailColors,
    state: SliderMotion,
    thumbX: number,
    now: number,
    delta: number,
    trailSign: number,
) => {
    const { context, width, height } = surface;
    const since = now - state.burstStart;
    const shock = state.burstStart > 0 && since < 420;
    if (!state.sparks.length && !shock) {
        if (state.fxDirty) {
            context.clearRect(0, 0, width, height);
            state.fxDirty = false;
        }
        return false;
    }
    state.fxDirty = true;
    const { accent, glint } = colors;
    context.clearRect(0, 0, width, height);
    const cx = thumbX - track.fxLeft;
    const cy = track.height / 2 - track.fxTop;

    if (shock) {
        const k = since / 420;
        const reach = easeOutCubic(k * 1.6) * track.width * 0.9;
        const alpha = 0.55 * (1 - k);
        const beam = context.createLinearGradient(cx, 0, cx - trailSign * reach, 0);
        beam.addColorStop(0, rgba(glint, alpha));
        beam.addColorStop(0.25, rgba(accent, alpha * 0.8));
        beam.addColorStop(1, rgba(accent, 0));
        context.fillStyle = beam;
        const thickness = 3 + 8 * (1 - k);
        const beamX = trailSign > 0 ? cx - reach : cx;
        context.fillRect(beamX, cy - thickness / 2, reach, thickness);
    }

    const drag = Math.exp(-delta * 3.4);
    const alive: Spark[] = [];
    for (const spark of state.sparks) {
        spark.age += delta;
        if (spark.age >= spark.life) continue;
        spark.vx *= drag;
        spark.vy *= drag;
        spark.x += spark.vx * delta;
        spark.y += spark.vy * delta;
        const life = 1 - spark.age / spark.life;
        const hot = Math.max(0, 1 - spark.age / 0.12);
        const color = mixRgb(accent, glint, Math.min(1, spark.mix * 0.6 + hot));
        context.globalAlpha = Math.pow(life, 1.3);
        context.fillStyle = `rgb(${color[0] | 0},${color[1] | 0},${color[2] | 0})`;
        context.fillRect(Math.round(spark.x * 2) / 2, Math.round(spark.y * 2) / 2, spark.size, spark.size);
        alive.push(spark);
    }
    context.globalAlpha = 1;
    state.sparks = alive;
    return alive.length > 0 || shock;
};

export const GLOW_KEYFRAMES: Keyframe[] = [
    { boxShadow: 'var(--effort-knob-glow-soft)', easing: 'ease-in-out' },
    { boxShadow: 'var(--effort-knob-glow-strong)', easing: 'ease-in-out', offset: 0.5 },
    { boxShadow: 'var(--effort-knob-glow-soft)' },
];

const POP_EASING = 'cubic-bezier(.2,1.5,.4,1)';

export const POP_KEYFRAMES: Keyframe[] = [
    { transform: 'scale(.82)', easing: POP_EASING },
    { transform: 'scale(1.28, 1.16)', easing: POP_EASING, offset: 0.4 },
    { transform: 'scale(1)' },
];

export const RING_KEYFRAMES: Keyframe[] = [
    { opacity: 1, transform: 'scale(1)' },
    { opacity: 0, transform: 'scale(4.2, 2.8)' },
];

export const RING_TIMINGS = [
    { duration: 900, delay: 80 },
    { duration: 1050, delay: 180 },
    { duration: 750, delay: 0 },
];

export const FLASH_KEYFRAMES: Keyframe[] = [
    { opacity: 1, transform: 'scale(.3)' },
    { opacity: 0, transform: 'scale(1.9)' },
];

export const TOP_ENTER_KEYFRAMES: Keyframe[] = [
    { opacity: 0, transform: 'scale(.8)', filter: 'blur(3px)' },
    { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' },
];

export const TOP_EXIT_KEYFRAMES: Keyframe[] = [
    { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' },
    { opacity: 0, transform: 'scale(.85)', filter: 'blur(3px)' },
];

export const SHIMMER_KEYFRAMES: Keyframe[] = [
    { backgroundPosition: '100% 0', easing: 'cubic-bezier(.45,0,.25,1)' },
    { backgroundPosition: '0% 0', offset: 0.7 },
    { backgroundPosition: '0% 0' },
];

export const TOP_LEVEL_POP_KEYFRAMES: Keyframe[] = [
    { transform: 'scale(.75)', opacity: 0, filter: 'blur(3px)' },
    { transform: 'scale(1.16)', opacity: 1, filter: 'blur(0) brightness(1.7)', offset: 0.45 },
    { transform: 'scale(1)', opacity: 1, filter: 'blur(0) brightness(1)' },
];

export const rollInKeyframes = (direction: number): Keyframe[] => [
    { opacity: 0, transform: `rotateX(${-direction * 88}deg)`, filter: 'blur(1.2px)', offset: 0 },
    { opacity: 1, filter: 'blur(0)', offset: 0.55 },
    { opacity: 1, transform: 'rotateX(0deg)', filter: 'blur(0)', offset: 1 },
];

export const rollOutKeyframes = (direction: number): Keyframe[] => [
    { opacity: 1, transform: 'rotateX(0deg)', filter: 'blur(0)', offset: 0 },
    { opacity: 0.35, offset: 0.45 },
    { opacity: 0, transform: `rotateX(${direction * 88}deg)`, filter: 'blur(1.2px)', offset: 1 },
];

export const createMotion = (index: number, max: number): SliderMotion => {
    const atTop = max > 0 && index === max;
    return {
        position: index,
        velocity: 0,
        target: index,
        trail: atTop ? 1 : 0,
        trailLive: atTop,
        growing: atTop,
        burstStart: -1,
        dragging: false,
        grabGlide: false,
        lit: atTop,
        sparks: [],
        fxDirty: false,
    };
};

export const keyTargetIndex = (key: string, index: number, max: number, rtl: boolean): number | null => {
    if (key === 'ArrowRight') return clamp(index + (rtl ? -1 : 1), 0, max);
    if (key === 'ArrowLeft') return clamp(index + (rtl ? 1 : -1), 0, max);
    if (key === 'ArrowUp') return clamp(index + 1, 0, max);
    if (key === 'ArrowDown') return clamp(index - 1, 0, max);
    if (key === 'Home' || key === 'PageDown') return 0;
    if (key === 'End' || key === 'PageUp') return max;
    return null;
};
