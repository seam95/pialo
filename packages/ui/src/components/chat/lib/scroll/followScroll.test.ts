import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import {
    aimWaitingPageReveal,
    resolveFollowGlideTarget,
    resolveFollowStop,
    resolvePageRevealTarget,
} from './followScroll';

describe('resolveFollowGlideTarget', () => {
    test('glides to the true end whenever any of it is hidden', () => {
        expect(resolveFollowGlideTarget(5000, 5000)).toBeNull();
        expect(resolveFollowGlideTarget(5001, 5000)).toBeNull();
        expect(resolveFollowGlideTarget(5010, 5000)).toBe(5010);
    });
});

describe('resolveFollowStop', () => {
    const tallReply = { limit: 900, bottom: 1700 };

    test('follows to the end while the reply start stays on screen', () => {
        expect(resolveFollowStop(800, tallReply, 600)).toEqual({ target: 800, hold: false });
        expect(resolveFollowStop(901, tallReply, 600)).toEqual({ target: 901, hold: false });
    });

    test('stops at the reply start once the end would carry it off screen', () => {
        expect(resolveFollowStop(1500, tallReply, 600)).toEqual({ target: 900, hold: true });
    });

    test('follows to the end when only growth below a reply that fits carries its start off', () => {
        expect(resolveFollowStop(1500, { limit: 900, bottom: 1400 }, 600)).toEqual({ target: 1500, hold: false });
    });
});

describe('resolvePageRevealTarget', () => {
    test('ends a page that fits at the visible bottom', () => {
        expect(resolvePageRevealTarget({ top: 2600, bottom: 2800 }, 300, 600, 50)).toBe(2200);
    });

    test('starts a page taller than the screen at the top', () => {
        expect(resolvePageRevealTarget({ top: 2600, bottom: 3600 }, 300, 600, 50)).toBe(2550);
        expect(resolvePageRevealTarget({ top: 2600, bottom: 3600 }, 2550, 600, 50)).toBeNull();
    });

    test('leaves a page already in view where it is', () => {
        expect(resolvePageRevealTarget({ top: 2600, bottom: 2800 }, 2300, 600, 50)).toBeNull();
    });

    test('shows the end of a tall page when tallShows is end so form actions stay visible', () => {
        expect(resolvePageRevealTarget({ top: 2600, bottom: 3600 }, 2550, 600, 50, 'end')).toBe(3000);
    });
});

describe('aimWaitingPageReveal', () => {
    test('subtracts composer tail reserve and aims at the bottom of a tall footer form', () => {
        const win = new Window();
        const scroller = win.document.createElement('div');
        const footer = win.document.createElement('div');
        footer.setAttribute('data-list-row', 'footer');
        const formBlock = win.document.createElement('div');
        const tailReserve = win.document.createElement('div');
        tailReserve.setAttribute('data-tail-reserve', '');
        footer.appendChild(formBlock);
        footer.appendChild(tailReserve);
        scroller.appendChild(footer);

        Object.defineProperty(scroller, 'clientHeight', { value: 600 });
        Object.defineProperty(scroller, 'scrollHeight', { value: 1800 });
        scroller.scrollTop = 200;

        scroller.getBoundingClientRect = () => new win.DOMRect(0, 0, 800, 600);
        formBlock.getBoundingClientRect = () => new win.DOMRect(0, 300, 800, 700);
        tailReserve.getBoundingClientRect = () => new win.DOMRect(0, 500, 800, 150);

        // SAFETY: happy-dom elements implement the DOM geometry methods read by aimWaitingPageReveal.
        const aim = aimWaitingPageReveal(
            scroller as never,
            formBlock as never,
            40,
            24,
        );

        expect(aim).toEqual({ target: 750, reachesEnd: false });
    });

    test('falls back to footerSize and start alignment for blocks outside the footer row', () => {
        const win = new Window();
        const scroller = win.document.createElement('div');
        const block = win.document.createElement('div');
        scroller.appendChild(block);

        Object.defineProperty(scroller, 'clientHeight', { value: 600 });
        Object.defineProperty(scroller, 'scrollHeight', { value: 1800 });
        scroller.scrollTop = 100;

        scroller.getBoundingClientRect = () => new win.DOMRect(0, 0, 800, 600);
        block.getBoundingClientRect = () => new win.DOMRect(0, 200, 800, 700);

        // SAFETY: happy-dom elements implement the DOM geometry methods read by aimWaitingPageReveal.
        const aim = aimWaitingPageReveal(
            scroller as never,
            block as never,
            50,
            24,
        );

        expect(aim).toEqual({ target: 276, reachesEnd: false });
    });
});
