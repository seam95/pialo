import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';

const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
    window: browser,
    document: browser.document,
    navigator: browser.navigator,
    localStorage: browser.localStorage,
    sessionStorage: browser.sessionStorage,
    Node: browser.Node,
    Element: browser.Element,
    HTMLElement: browser.HTMLElement,
    Event: browser.Event,
    MutationObserver: browser.MutationObserver,
    ResizeObserver: browser.ResizeObserver,
    getComputedStyle: browser.getComputedStyle.bind(browser),
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
    IS_REACT_ACT_ENVIRONMENT: true,
});

const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { EffortSlider } = await import('./EffortSlider');

const levels = ['low', 'medium', 'high', 'max'];
const labels = { title: 'Thinking level', default: 'Default' };
const setValue = Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, 'value')?.set;

type SliderRun = (controls: {
    slider: HTMLInputElement;
    picks: (string | undefined)[];
    text: () => string;
    moveTo: (index: number) => Promise<void>;
    press: (key: string) => Promise<void>;
    bubbledKeys: string[];
}) => Promise<void>;

const renderSlider = async (value: string | null | undefined, run: SliderRun, dir: 'ltr' | 'rtl' = 'ltr') => {
    const picks: (string | undefined)[] = [];
    const bubbledKeys: string[] = [];
    const outer = document.createElement('div');
    const container = document.createElement('div');
    container.dir = dir;
    outer.append(container);
    document.body.append(outer);
    outer.addEventListener('keydown', (event) => bubbledKeys.push(event.key));
    const root = createRoot(container);
    try {
        await act(async () => root.render(
            <EffortSlider levels={levels} value={value} onSelect={(level) => picks.push(level)} labels={labels} />,
        ));
        const slider = container.querySelector<HTMLInputElement>('input[type="range"]');
        if (!slider || !setValue) throw new Error('Slider fixture missing');
        await run({
            slider,
            picks,
            text: () => container.textContent ?? '',
            bubbledKeys,
            moveTo: async (index) => {
                await act(async () => {
                    setValue.call(slider, String(index));
                    slider.dispatchEvent(new window.Event('input', { bubbles: true }));
                });
            },
            press: async (key) => {
                await act(async () => {
                    slider.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
                });
            },
        });
    } finally {
        await act(async () => root.unmount());
        outer.remove();
    }
};

test('the thumb sits one step past Default at the current level', async () => {
    await renderSlider('high', async ({ slider, text }) => {
        expect(slider.value).toBe('3');
        expect(slider.min).toBe('0');
        expect(slider.max).toBe('4');
        expect(slider.getAttribute('aria-valuetext')).toBe('High');
        expect(slider.getAttribute('aria-label')).toBe('Thinking level');
        expect(text()).toContain('Thinking level');
        expect(text()).toContain('Default');
        expect(text()).toContain('Max');
    });
});

test('an inherited or unsupported level leaves the thumb on Default', async () => {
    for (const value of [undefined, null, 'xhigh']) {
        await renderSlider(value, async ({ slider }) => {
            expect(slider.value).toBe('0');
            expect(slider.getAttribute('aria-valuetext')).toBe(value ? 'Xhigh' : 'Default');
        });
    }
});

test('Home, End and the vertical arrows stay on the thumb for the native control', async () => {
    await renderSlider('high', async ({ slider, bubbledKeys }) => {
        for (const key of ['Home', 'End', 'ArrowUp', 'ArrowDown', 'ArrowRight', 'Escape']) {
            await act(async () => {
                slider.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
            });
        }
        expect(bubbledKeys).toEqual(['ArrowRight', 'Escape']);
    });
});

test('arrow keys step one level at a time, and Home and End jump to the ends', async () => {
    await renderSlider('medium', async ({ press, picks }) => {
        await press('ArrowRight');
        await press('ArrowLeft');
        await press('End');
        await press('Home');
        expect(picks).toEqual(['high', 'low', 'max', undefined]);
    });
});

test('in right-to-left the arrow keys step toward the mirrored side', async () => {
    await renderSlider('medium', async ({ press, picks }) => {
        await press('ArrowRight');
        await press('ArrowLeft');
        expect(picks).toEqual(['low', 'high']);
    }, 'rtl');
});

test('moving the thumb reports the level under it, and Default at the start', async () => {
    await renderSlider('high', async ({ moveTo, picks, slider }) => {
        expect(slider.value).toBe('3');
        await moveTo(1);
        await moveTo(4);
        await moveTo(0);
        expect(picks).toEqual(['low', 'max', undefined]);
    });
});

test('a drag tracks small movements between stops and submits only the nearest level on release', async () => {
    await renderSlider('medium', async ({ slider, picks, moveTo }) => {
        const field = slider.closest<HTMLElement>('.effort-slider-field');
        expect(field).not.toBeNull();
        await act(async () => {
            slider.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
        });
        expect(field?.getAttribute('data-dragging')).toBe('true');
        for (const position of [2.01, 2.02, 2.49, 2.51]) {
            await moveTo(position);
            expect(slider.validity.stepMismatch).toBe(false);
            expect(slider.valueAsNumber).toBeCloseTo(position);
            expect(slider.getAttribute('aria-valuetext')).toBe(position < 2.5 ? 'Medium' : 'High');
        }
        expect(picks).toEqual([]);
        await act(async () => {
            slider.dispatchEvent(new window.Event('pointerup', { bubbles: true }));
        });
        expect(picks).toEqual(['high']);
        expect(field?.getAttribute('data-dragging')).toBeNull();
        expect(slider.valueAsNumber).toBe(2);
        expect(slider.getAttribute('aria-valuetext')).toBe('Medium');
    });
});

const fieldState = () => {
    const field = document.querySelector<HTMLElement>('.effort-slider-field');
    return { max: field?.getAttribute('data-max') ?? null };
};

test('the top level lights the track, and leaving it unlights the track', async () => {
    await renderSlider('high', async () => {
        expect(fieldState()).toEqual({ max: null });
    });
    await renderSlider(undefined, async () => {
        expect(fieldState()).toEqual({ max: null });
    });
    await renderSlider('max', async () => {
        expect(fieldState()).toEqual({ max: 'true' });
    });
});
