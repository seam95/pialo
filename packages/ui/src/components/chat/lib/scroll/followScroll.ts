
import { TIMELINE_FOLLOW_REARM_THRESHOLD_PX } from './timelineScrollAnchoring';

export const resolveFollowGlideTarget = (end: number, scroll: number): number | null => (
    end - scroll <= 1 ? null : Math.max(0, end)
);

export const resolveFollowStop = (
    target: number,
    stop: { readonly limit: number; readonly bottom: number },
    visibleLength: number,
): { target: number; hold: boolean } => (
    target > stop.limit + 1 && stop.bottom - stop.limit > visibleLength
        ? { target: stop.limit, hold: true }
        : { target, hold: false }
);

export const resolvePageRevealTarget = (
    page: { readonly top: number; readonly bottom: number },
    scroll: number,
    visibleLength: number,
    topGap: number,
    tallShows: 'start' | 'end' = 'start',
): number | null => {
    const fits = page.bottom - page.top <= visibleLength - topGap;
    const showEnd = fits ? page.bottom > scroll + visibleLength : tallShows === 'end';
    const target = showEnd
        ? page.bottom - visibleLength
        : !fits || page.top < scroll + topGap ? page.top - topGap : null;
    if (target === null) return null;
    const clamped = Math.max(0, target);
    return Math.abs(clamped - scroll) <= 1 ? null : clamped;
};

export const aimWaitingPageReveal = (
    node: HTMLElement,
    block: HTMLElement,
    footerSize: number,
    topGap: number,
): { target: number; reachesEnd: boolean } | null => {
    const offset = node.scrollTop - node.getBoundingClientRect().top;
    const rect = block.getBoundingClientRect();
    const page = { top: rect.top + offset, bottom: rect.bottom + offset };
    const composerBand = block.closest('[data-list-row="footer"]')?.querySelector('[data-tail-reserve]') ?? null;
    const visibleLength = node.clientHeight - (composerBand ? composerBand.getBoundingClientRect().height : footerSize);
    const target = resolvePageRevealTarget(page, node.scrollTop, visibleLength, topGap, composerBand ? 'end' : 'start');
    if (target === null) return null;
    const end = node.scrollHeight - node.clientHeight;
    const shownAtEnd = composerBand !== null || page.top - topGap >= end;
    return { target, reachesEnd: end - target <= TIMELINE_FOLLOW_REARM_THRESHOLD_PX && shownAtEnd };
};
