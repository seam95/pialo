import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const windowInstance = new Window({ url: 'http://localhost/' });
const observers = new Set<{ observer: ResizeObserver; callback: ResizeObserverCallback }>();
const frames = new Map<number, FrameRequestCallback>();
let nextFrameId = 0;

class MockResizeObserver implements ResizeObserver {
    private readonly entry: { observer: ResizeObserver; callback: ResizeObserverCallback };
    constructor(callback: ResizeObserverCallback) {
        this.entry = { observer: this, callback };
        observers.add(this.entry);
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {
        observers.delete(this.entry);
    }
}

const testGlobals = {
    window: windowInstance,
    document: windowInstance.document,
    localStorage: windowInstance.localStorage,
    HTMLElement: windowInstance.HTMLElement,
    Element: windowInstance.Element,
    Node: windowInstance.Node,
    Event: windowInstance.Event,
    CustomEvent: windowInstance.CustomEvent,
    WheelEvent: windowInstance.WheelEvent,
    ResizeObserver: MockResizeObserver,
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    getComputedStyle: windowInstance.getComputedStyle.bind(windowInstance),
    requestAnimationFrame: (callback: FrameRequestCallback) => {
        const id = ++nextFrameId;
        frames.set(id, callback);
        return id;
    },
    cancelAnimationFrame: (id: number) => {
        frames.delete(id);
    },
    IS_REACT_ACT_ENVIRONMENT: true,
};
const previousGlobals = new Map(
    Object.keys(testGlobals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
);
Object.assign(globalThis, testGlobals);

const { I18nProvider } = await import('@/lib/i18n');
const { dispatchRowExpand } = await import('../lib/scroll/timelineScrollIntent');
const { ActivityScrollBox } = await import('./ActivityScrollBox');

const setScrollMetrics = (element: HTMLElement, metrics: { scrollHeight: number; clientHeight: number; scrollTop?: number }) => {
    Object.defineProperty(element, 'scrollHeight', { value: metrics.scrollHeight, configurable: true });
    Object.defineProperty(element, 'clientHeight', { value: metrics.clientHeight, configurable: true });
    if (metrics.scrollTop !== undefined) {
        element.scrollTop = metrics.scrollTop;
    }
};

const triggerResize = () => {
    for (const { observer, callback } of observers) {
        callback([], observer);
    }
};

const dispatchTouch = (element: HTMLElement, type: 'touchstart' | 'touchmove' | 'touchend', clientY?: number) => {
    const event = new Event(type, { bubbles: true });
    Object.defineProperty(event, 'touches', {
        value: clientY === undefined ? [] : [{ clientY }],
        configurable: true,
    });
    element.dispatchEvent(event);
};

describe('ActivityScrollBox', () => {
    let host: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        observers.clear();
        frames.clear();
        host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        host.remove();
    });

    afterAll(() => {
        for (const [key, descriptor] of previousGlobals) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
        windowInstance.close();
    });

    test('places height cap on the scroll element, pins to bottom on mount, and follows resize growth', async () => {
        await act(async () => {
            root.render(
                <I18nProvider>
                    <ActivityScrollBox autoFollow stepCount={12} headerSummary={<span>12 steps</span>}>
                        <div data-item="1">Row 1</div>
                    </ActivityScrollBox>
                </I18nProvider>,
            );
        });
        const scroller = host.querySelector<HTMLElement>('[data-activity-scroll-box="true"]');
        if (!scroller) throw new Error('Missing scroll box');
        expect(scroller.className).toContain('max-h-[min(540px,62vh)]');

        setScrollMetrics(scroller, { scrollHeight: 600, clientHeight: 240, scrollTop: 0 });
        await act(async () => {
            triggerResize();
        });
        expect(scroller.scrollTop).toBe(360);

        const pill = host.querySelector<HTMLButtonElement>('button[aria-label="Scroll to bottom"]');
        expect(pill?.getAttribute('tabindex')).toBe('-1');
        expect(pill?.getAttribute('aria-hidden')).toBe('true');
    });

    test('pauses on wheel up, counts unread steps, re-aims smooth scroll on growth, and resumes', async () => {
        const renderWithCount = async (stepCount: number) => {
            await act(async () => {
                root.render(
                    <I18nProvider>
                        <ActivityScrollBox autoFollow stepCount={stepCount} headerSummary={<span>{stepCount} steps</span>}>
                            <div>Content</div>
                        </ActivityScrollBox>
                    </I18nProvider>,
                );
            });
        };

        await renderWithCount(10);
        const scroller = host.querySelector<HTMLElement>('[data-activity-scroll-box="true"]')!;
        setScrollMetrics(scroller, { scrollHeight: 600, clientHeight: 240, scrollTop: 360 });
        await act(async () => {
            triggerResize();
        });

        await act(async () => {
            scroller.scrollTop = 120;
            scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }));
            scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
        });

        const pill = host.querySelector<HTMLButtonElement>('button[aria-label="Scroll to bottom"]');
        expect(pill?.getAttribute('tabindex')).toBe('0');

        await renderWithCount(12);
        setScrollMetrics(scroller, { scrollHeight: 680, clientHeight: 240 });
        await act(async () => {
            triggerResize();
        });
        expect(scroller.scrollTop).toBe(120);
        expect(pill?.textContent).toContain('2');

        const scrollCalls: ScrollToOptions[] = [];
        Object.defineProperty(scroller, 'scrollTo', {
            configurable: true,
            value: (options?: ScrollToOptions) => {
                if (options) scrollCalls.push(options);
            },
        });

        await act(async () => {
            pill?.click();
        });
        expect(scrollCalls).toEqual([{ top: 680, behavior: 'smooth' }]);
        expect(pill?.getAttribute('tabindex')).toBe('-1');

        setScrollMetrics(scroller, { scrollHeight: 740, clientHeight: 240 });
        await act(async () => {
            triggerResize();
        });
        expect(scroller.scrollTop).toBe(120);
        expect(scrollCalls).toEqual([
            { top: 680, behavior: 'smooth' },
            { top: 740, behavior: 'smooth' },
        ]);

        await act(async () => {
            scroller.scrollTop = 500;
            scroller.dispatchEvent(new Event('scrollend', { bubbles: true }));
            scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
        });
    });

    test('touch pull at scrollTop === 0 does not pause follow, while pulling with scrollTop > 0 pauses', async () => {
        await act(async () => {
            root.render(
                <I18nProvider>
                    <ActivityScrollBox autoFollow stepCount={5} headerSummary={<span>5 steps</span>}>
                        <div>Content</div>
                    </ActivityScrollBox>
                </I18nProvider>,
            );
        });
        const scroller = host.querySelector<HTMLElement>('[data-activity-scroll-box="true"]')!;
        setScrollMetrics(scroller, { scrollHeight: 300, clientHeight: 240, scrollTop: 0 });
        await act(async () => {
            dispatchTouch(scroller, 'touchstart', 100);
            dispatchTouch(scroller, 'touchmove', 140);
            dispatchTouch(scroller, 'touchend');
        });
        const pill = host.querySelector<HTMLButtonElement>('button[aria-label="Scroll to bottom"]');
        expect(pill?.getAttribute('tabindex')).toBe('-1');

        setScrollMetrics(scroller, { scrollHeight: 600, clientHeight: 240, scrollTop: 200 });
        await act(async () => {
            dispatchTouch(scroller, 'touchstart', 100);
            dispatchTouch(scroller, 'touchmove', 140);
            dispatchTouch(scroller, 'touchend');
            scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
        });
        expect(pill?.getAttribute('tabindex')).toBe('0');
    });

    test('autoFollow=false starts at top and renders no scroll-to-bottom button', async () => {
        await act(async () => {
            root.render(
                <I18nProvider>
                    <ActivityScrollBox scrollId="history-box" autoFollow={false}>
                        <div>Historical item</div>
                    </ActivityScrollBox>
                </I18nProvider>,
            );
        });
        const scroller = host.querySelector<HTMLElement>('#history-box');
        expect(scroller).not.toBeNull();
        expect(scroller?.getAttribute('data-scrollable')).toBe('true');
        expect(scroller?.className).toContain('max-h-[min(540px,62vh)]');
        expect(scroller?.scrollTop).toBe(0);
        expect(host.querySelector('button[aria-label="Scroll to bottom"]')).toBeNull();
    });

    test('stops row-expand propagation when overflowed and bubbles when not overflowed', async () => {
        let outerCount = 0;
        host.addEventListener('pialo:row-expand', () => {
            outerCount += 1;
        });

        await act(async () => {
            root.render(
                <I18nProvider>
                    <ActivityScrollBox autoFollow stepCount={10} headerSummary={<span>10 steps</span>}>
                        <div data-inner-item="true">Item</div>
                    </ActivityScrollBox>
                </I18nProvider>,
            );
        });

        const scroller = host.querySelector<HTMLElement>('[data-activity-scroll-box="true"]')!;
        const inner = host.querySelector<HTMLElement>('[data-inner-item="true"]')!;

        setScrollMetrics(scroller, { scrollHeight: 200, clientHeight: 200, scrollTop: 0 });
        await act(async () => {
            dispatchRowExpand(inner);
        });
        expect(outerCount).toBe(1);

        setScrollMetrics(scroller, { scrollHeight: 500, clientHeight: 240, scrollTop: 260 });
        await act(async () => {
            dispatchRowExpand(inner);
        });
        expect(outerCount).toBe(1);
    });

    test('wheel up inside scrolled inner data-scrollable does not pause outer box, and non-overflow expand keeps autoFollow', async () => {
        await act(async () => {
            root.render(
                <I18nProvider>
                    <ActivityScrollBox autoFollow stepCount={10} headerSummary={<span>10 steps</span>}>
                        <div data-inner-item="true">
                            <div data-scrollable="true" data-nested="true">Nested</div>
                        </div>
                    </ActivityScrollBox>
                </I18nProvider>,
            );
        });
        const scroller = host.querySelector<HTMLElement>('[data-activity-scroll-box="true"]')!;
        const inner = host.querySelector<HTMLElement>('[data-inner-item="true"]')!;
        const nested = host.querySelector<HTMLElement>('[data-nested="true"]')!;
        const pill = host.querySelector<HTMLButtonElement>('button[aria-label="Scroll to bottom"]');

        setScrollMetrics(scroller, { scrollHeight: 200, clientHeight: 240, scrollTop: 0 });
        await act(async () => {
            dispatchRowExpand(inner);
            triggerResize();
        });
        setScrollMetrics(scroller, { scrollHeight: 600, clientHeight: 240, scrollTop: 0 });
        await act(async () => {
            triggerResize();
        });
        expect(scroller.scrollTop).toBe(360);

        nested.scrollTop = 25;
        await act(async () => {
            nested.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }));
        });
        expect(pill?.getAttribute('tabindex')).toBe('-1');
    });
});
