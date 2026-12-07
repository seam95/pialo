import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { dispatchFrameSelection, frameRectInApp, onFrameSelection, type FrameSelection } from './frameSelection';

const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
    window: browser, document: browser.document, Event: browser.Event, CustomEvent: browser.CustomEvent,
    DOMRect: browser.DOMRect, HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
});

const host = () => {
    const container = document.createElement('div');
    const frame = document.createElement('iframe');
    container.append(frame);
    return { container, frame };
};

const selection = {
    text: 'quoted words',
    rect: { top: 10, left: 20, width: 100, height: 16 },
    anchor: { text: 'quoted words', prefix: '', suffix: '', start: 0 },
} satisfies FrameSelection;

describe('frame selection', () => {
    test('a dispatched selection reaches the listener with its frame', () => {
        const { container, frame } = host();
        const seen: Array<{ text: string; frame: HTMLElement }> = [];
        const stop = onFrameSelection(container, (received, source) => seen.push({ text: received.text, frame: source }));
        try {
            dispatchFrameSelection(frame, selection);
            expect(seen).toEqual([{ text: 'quoted words', frame }]);
        } finally {
            stop();
        }
        dispatchFrameSelection(frame, selection);
        expect(seen).toHaveLength(1);
    });

    test('a rect inside a frame is reported in the app coordinate space', () => {
        const { frame } = host();
        Object.defineProperty(frame, 'getBoundingClientRect', {
            value: () => ({ top: 100, left: 50, width: 400, height: 300 }),
        });
        expect(frameRectInApp(frame, selection.rect)).toMatchObject({ x: 70, y: 110, width: 100, height: 16 });
    });
});
