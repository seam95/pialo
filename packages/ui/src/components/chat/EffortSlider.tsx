import React from 'react';

import { useEffortLevelName, useEffortLevelWord } from '@/hooks/useEffortLevelName';
import { useEffortSliderMotion } from '@/hooks/useEffortSliderMotion';
import { isRightToLeft } from '@/lib/i18n';
import {
    LEVEL_MASK,
    RING_TIMINGS,
    keyTargetIndex,
    type LevelWord,
} from './effortSliderMotion';
import { formatEffortLabel } from './mobileControlsUtils';

type EffortSliderProps = {
    levels: readonly string[];
    value: string | null | undefined;
    onSelect: (level: string | undefined) => void;
    labels: { title: string; default: string };
};

const SLIDER_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End']);

const keepSliderKeysOnTheThumb = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (SLIDER_KEYS.has(event.key)) event.stopPropagation();
};

const sliderIndex = (levels: readonly string[], value: string | null | undefined) => {
    const index = levels.indexOf(value ?? '');
    return index < 0 ? 0 : index + 1;
};

function LevelNameWord({ word, reducedMotion, visible, onExited }: { word: LevelWord; reducedMotion: boolean; visible: boolean; onExited: (key: number) => void }) {
    const nodeRef = useEffortLevelWord({ word, reducedMotion, visible, onExited });
    return (
        <span
            ref={nodeRef}
            className={word.top ? 'effort-slider__word effort-slider__word--top' : 'effort-slider__word'}
        >
            {word.text}
        </span>
    );
}

interface LevelNameProps {
    index: number;
    text: string;
    max: number;
    reducedMotion: boolean;
    visible: boolean;
    ref?: React.Ref<HTMLSpanElement>;
}

function LevelName({ index, text, max, reducedMotion, visible, ref }: LevelNameProps) {
    const { words, removeWord } = useEffortLevelName({ index, text, max, reducedMotion });
    return (
        <span ref={ref} aria-hidden="true" className="effort-slider__name" style={{ maskImage: LEVEL_MASK, WebkitMaskImage: LEVEL_MASK }}>
            {words.map((word) => (
                <LevelNameWord key={word.key} word={word} reducedMotion={reducedMotion} visible={visible} onExited={removeWord} />
            ))}
        </span>
    );
}

export function EffortSlider({ levels, value, onSelect, labels }: EffortSliderProps) {
    const max = levels.length;
    const index = sliderIndex(levels, value);
    const motion = useEffortSliderMotion({ max, index });
    const shownIndex = motion.draft ?? index;
    const dragging = motion.draft !== null;
    const currentLabel = !dragging
        ? (value ? formatEffortLabel(value) : labels.default)
        : (shownIndex === 0 ? labels.default : formatEffortLabel(levels[shownIndex - 1]));

    const commit = (next: number | null) => {
        if (next !== null && next !== index) onSelect(next === 0 ? undefined : levels[next - 1]);
    };

    const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        const input = event.currentTarget;
        const position = input.valueAsNumber;
        if (motion.inputDrag(position)) return;
        input.value = String(index);
        commit(Math.round(position));
    };

    const handleRelease = () => commit(motion.endDrag());

    const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
        keepSliderKeysOnTheThumb(event);
        const next = keyTargetIndex(event.key, index, max, isRightToLeft(event.currentTarget));
        if (next === null) return;
        event.preventDefault();
        commit(next);
    };

    return (
        <div ref={motion.panelRef} className="effort-slider-panel flex flex-col gap-y-0.5">
            <div className="flex h-5 items-center gap-x-1.5 typography-micro">
                <span className="text-muted-foreground">{labels.title}</span>
                <LevelName
                    ref={motion.levelRef}
                    index={shownIndex}
                    text={currentLabel}
                    max={max}
                    reducedMotion={motion.reducedMotion}
                    visible={motion.inView}
                />
            </div>
            <div
                data-dragging={dragging ? 'true' : undefined}
                data-max={motion.lit ? 'true' : undefined}
                className="effort-slider-field relative flex h-7 items-center [@media(pointer:coarse)]:h-9"
            >
                <div ref={motion.trackRef} className="effort-slider__track relative h-full w-full">
                    <canvas ref={motion.dotsRef} aria-hidden="true" className="effort-slider__dots absolute inset-0 block size-full" />
                    <span aria-hidden="true" className="effort-slider__ticks pointer-events-none absolute inset-0">
                        {levels.slice(0, -1).map((level, tick) => (
                            <span
                                key={level}
                                className="effort-slider__tick"
                                style={{ insetInlineStart: `calc(var(--effort-thumb-width) / 2 + (100% - var(--effort-thumb-width)) * ${(tick + 1) / max})` }}
                            />
                        ))}
                    </span>
                    <canvas
                        ref={motion.effectsRef}
                        aria-hidden="true"
                        className="effort-slider__effects pointer-events-none absolute block"
                    />
                    <div
                        ref={motion.thumbRef}
                        className="effort-slider__thumb pointer-events-none absolute top-0 z-raised h-full"
                        style={{ insetInlineStart: `calc((100% - var(--effort-thumb-width)) * ${motion.thumbOrigin})` }}
                    >
                        <div ref={motion.flashRef} className="effort-slider__flash absolute rounded-full opacity-0" />
                        {RING_TIMINGS.map((timing, ringIndex) => (
                            <div
                                key={timing.duration}
                                ref={(node) => { motion.ringRefs.current[ringIndex] = node; }}
                                className="effort-slider__ring absolute inset-0 opacity-0"
                            />
                        ))}
                        <div ref={motion.knobRef} className="effort-slider__knob absolute inset-0 rounded-md" />
                    </div>
                </div>
                <input
                    type="range"
                    min={0}
                    max={max}
                    ref={motion.inputRef}
                    step={dragging ? 'any' : 1}
                    defaultValue={index}
                    aria-label={labels.title}
                    aria-valuetext={currentLabel}
                    onChange={handleChange}
                    onKeyDown={handleKeyDown}
                    onPointerDown={motion.beginDrag}
                    onPointerMove={motion.moveDrag}
                    onPointerUp={handleRelease}
                    onPointerCancel={handleRelease}
                    onLostPointerCapture={handleRelease}
                    className="effort-slider"
                />
            </div>
            <div className="flex items-center justify-between typography-micro text-muted-foreground">
                <span>{labels.default}</span>
                <span className="lowercase">{formatEffortLabel(levels.at(-1))}</span>
            </div>
        </div>
    );
}
