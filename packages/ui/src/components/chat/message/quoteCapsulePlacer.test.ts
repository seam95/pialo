import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { createQuoteCapsulePlacer, type QuoteCapsuleAnchor, type QuoteCapsuleBox } from './quoteCapsulePlacer';

const box = (left: number, top: number, right: number, bottom: number): QuoteCapsuleBox => ({ left, top, right, bottom });

describe('quoteCapsulePlacer', () => {
    let dom: Window;
    let root: HTMLDivElement;
    let restoreGlobals: () => void;

    beforeEach(() => {
        dom = new Window({ url: 'https://app.test' });
        const globals = {
            window: dom,
            document: dom.document,
            DOMRect: dom.DOMRect,
        };
        const descriptors = Object.getOwnPropertyDescriptors(globalThis);
        Object.assign(globalThis, globals);
        restoreGlobals = () => {
            for (const key of Object.keys(globals)) {
                const descriptor = descriptors[key];
                if (descriptor) Object.defineProperty(globalThis, key, descriptor);
                else Reflect.deleteProperty(globalThis, key);
            }
        };
        root = document.createElement('div');
        document.body.append(root);
    });

    afterEach(async () => {
        await dom.happyDOM.close();
        restoreGlobals();
    });

    const addTextNode = (parent: Element, text: string, rect: QuoteCapsuleBox): void => {
        const node = document.createTextNode(text);
        parent.append(node);
        const originalCreateRange = document.createRange.bind(document);
        const domRect = new DOMRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
        const rectList = Object.assign([domRect], {
            item: (index: number) => (index === 0 ? domRect : null),
        });
        document.createRange = () => {
            const range = originalCreateRange();
            Object.defineProperty(range, 'getClientRects', {
                value: () => rectList,
            });
            return range;
        };
    };

    test('sizes single-digit and multi-digit capsules consistently', () => {
        const placer = createQuoteCapsulePlacer();
        expect(placer.widthOf(1)).toBe(18);
        expect(placer.widthOf(9)).toBe(18);
        expect(placer.widthOf(10)).toBe(24);
        expect(placer.widthOf(100)).toBe(30);
    });

    test('places a capsule above the quoted line when space is clear', () => {
        const placer = createQuoteCapsulePlacer();
        const anchor: QuoteCapsuleAnchor = {
            id: 'm1',
            number: 1,
            line: box(40, 80, 120, 100),
            rtl: false,
            text: { left: 20, right: 320 },
            column: { left: 0, right: 400 },
            limits: { top: 0, bottom: 200 },
        };
        const [placed] = placer.place(root, [anchor]);
        expect(placed).toEqual({ id: 'm1', number: 1, width: 18, left: 40, top: 58 });
    });

    test('groups co-located anchors side by side and reverses order in RTL', () => {
        const placer = createQuoteCapsulePlacer();
        const base = {
            line: box(100, 80, 180, 100),
            text: { left: 0, right: 360 },
            column: { left: 0, right: 400 },
            limits: { top: 0, bottom: 200 },
        };
        const ltr = placer.place(root, [
            { ...base, id: 'a', number: 1, rtl: false },
            { ...base, id: 'b', number: 2, rtl: false },
        ]);
        expect(ltr.map((item) => [item.id, item.left, item.top])).toEqual([
            ['a', 100, 58],
            ['b', 122, 58],
        ]);

        const rtl = placer.place(root, [
            { ...base, id: 'a', number: 1, rtl: true },
            { ...base, id: 'b', number: 2, rtl: true },
        ]);
        expect(rtl.map((item) => [item.id, item.left, item.top])).toEqual([
            ['b', 140, 58],
            ['a', 162, 58],
        ]);
    });

    test('avoids text rectangles occupying the preferred slot above the line', () => {
        addTextNode(root, 'above text', box(20, 50, 200, 74));
        const placer = createQuoteCapsulePlacer();
        const [placed] = placer.place(root, [{
            id: 'm1',
            number: 1,
            line: box(40, 80, 120, 100),
            rtl: false,
            text: { left: 20, right: 320 },
            column: { left: 0, right: 400 },
            limits: { top: 0, bottom: 200 },
        }]);
        expect(placed).toEqual({ id: 'm1', number: 1, width: 18, left: 20, top: 81 });
    });
});
