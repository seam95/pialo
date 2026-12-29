import React from 'react';

import {
    ROLL_TIMING,
    SHIMMER_KEYFRAMES,
    STILL,
    TOP_ENTER_KEYFRAMES,
    TOP_EXIT_KEYFRAMES,
    rollInKeyframes,
    rollOutKeyframes,
    type LevelWord,
    type WordMotion,
} from '@/components/chat/effortSliderMotion';

interface LevelNameState {
    index: number;
    text: string;
    top: boolean;
    words: LevelWord[];
}

export function useEffortLevelName({ index, text, max, reducedMotion }: { index: number; text: string; max: number; reducedMotion: boolean }) {
    const top = index === max;
    const [state, setState] = React.useState<LevelNameState>(() => ({
        index,
        text,
        top,
        words: [{ key: 0, text, top, enter: STILL, exit: null }],
    }));

    if (state.text !== text || state.top !== top) {
        const current = state.words[state.words.length - 1];
        const levelChanged = index !== state.index;
        const change: WordMotion = { direction: index > state.index ? 1 : -1, animate: levelChanged && !reducedMotion };
        const next: LevelWord = { key: current.key + 1, text, top, enter: change, exit: null };
        const words = change.animate ? [...state.words.slice(-2, -1), { ...current, exit: change }, next] : [next];
        setState({ index, text, top, words });
    }

    const removeWord = React.useCallback((key: number) => {
        setState((value) => ({ ...value, words: value.words.filter((word) => word.key !== key) }));
    }, []);

    return { words: state.words, removeWord };
}

export function useEffortLevelWord({ word, reducedMotion, visible, onExited }: { word: LevelWord; reducedMotion: boolean; visible: boolean; onExited: (key: number) => void }) {
    const nodeRef = React.useRef<HTMLSpanElement>(null);
    const { key, top, enter, exit } = word;

    React.useLayoutEffect(() => {
        const element = nodeRef.current;
        if (!element || !enter.animate) return;
        const animation = top
            ? element.animate(TOP_ENTER_KEYFRAMES, { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' })
            : element.animate(rollInKeyframes(enter.direction), ROLL_TIMING);
        return () => animation.cancel();
    }, [enter, top]);

    React.useLayoutEffect(() => {
        if (!exit) return;
        const element = nodeRef.current;
        if (!element) {
            onExited(key);
            return;
        }
        const animation = top
            ? element.animate(TOP_EXIT_KEYFRAMES, { duration: 200, easing: 'ease-out', fill: 'forwards' })
            : element.animate(rollOutKeyframes(exit.direction), { ...ROLL_TIMING, fill: 'forwards' });
        animation.onfinish = () => onExited(key);
        return () => {
            animation.onfinish = null;
            animation.cancel();
        };
    }, [exit, top, key, onExited]);

    React.useEffect(() => {
        const element = nodeRef.current;
        if (!top || reducedMotion || !visible || !element) return;
        const animation = element.animate(SHIMMER_KEYFRAMES, { duration: 2600, iterations: Infinity });
        return () => animation.cancel();
    }, [top, reducedMotion, visible]);

    return nodeRef;
}
