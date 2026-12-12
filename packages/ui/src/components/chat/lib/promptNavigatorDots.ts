export const PROMPT_NAVIGATOR_MAX_DOTS = 12;

export const buildPromptDotIndexes = (
    total: number,
    maxDots: number = PROMPT_NAVIGATOR_MAX_DOTS,
): number[] => {
    if (total <= 0) {
        return [];
    }
    if (total <= maxDots) {
        return Array.from({ length: total }, (_, index) => index);
    }
    const indexes = new Set<number>();
    for (let dot = 0; dot < maxDots; dot += 1) {
        indexes.add(Math.round((dot * (total - 1)) / (maxDots - 1)));
    }
    return [...indexes];
};

export const nearestPromptDotIndex = (dots: number[], index: number): number => {
    let nearest = dots[0] ?? 0;
    for (const dot of dots) {
        if (Math.abs(dot - index) < Math.abs(nearest - index)) {
            nearest = dot;
        }
    }
    return nearest;
};
