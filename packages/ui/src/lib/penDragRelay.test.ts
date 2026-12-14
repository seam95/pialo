import { afterEach, describe, expect, test } from 'bun:test';
import { Window as HappyWindow } from 'happy-dom';
import { installPenDragRelay } from './penDragRelay';

const openDom = (userAgent: string) => {
  const dom = new HappyWindow();
  Object.defineProperty(dom.navigator, 'userAgent', { configurable: true, value: userAgent });
  Object.assign(globalThis, {
    window: dom,
    Element: dom.Element,
    PointerEvent: dom.PointerEvent,
  });
  return dom;
};

let activeDom: HappyWindow | null = null;

afterEach(async () => {
  if (activeDom) {
    await activeDom.happyDOM.close();
    activeDom = null;
  }
});

describe('installPenDragRelay', () => {
  test('relays primary pen pointermove during a mouse drag on desktop Linux to the capturing grip', () => {
    activeDom = openDom('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36');
    const dom = activeDom;
    installPenDragRelay();

    const grip = dom.document.createElement('div');
    dom.document.body.appendChild(grip);
    const captured = new Set<number>();
    grip.setPointerCapture = (id: number) => { captured.add(id); };
    grip.hasPointerCapture = (id: number) => captured.has(id);
    grip.releasePointerCapture = (id: number) => { captured.delete(id); };

    const received: Array<{ pointerId: number; pointerType: string; clientX: number; buttons: number }> = [];
    grip.addEventListener('pointerdown', (event) => {
      if (event instanceof dom.PointerEvent) grip.setPointerCapture(event.pointerId);
    });
    grip.addEventListener('pointermove', (event) => {
      if (!(event instanceof dom.PointerEvent)) return;
      received.push({
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        clientX: event.clientX,
        buttons: event.buttons,
      });
    });

    const mouse = (type: string, clientX: number) => new dom.PointerEvent(type, {
      bubbles: true, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX,
    });
    grip.dispatchEvent(mouse('pointerdown', 360));
    dom.document.body.dispatchEvent(new dom.PointerEvent('pointermove', {
      bubbles: true, pointerId: 7, pointerType: 'pen', isPrimary: true, clientX: 420,
    }));

    expect(received).toEqual([{ pointerId: 1, pointerType: 'mouse', clientX: 420, buttons: 1 }]);

    dom.document.body.dispatchEvent(mouse('pointerup', 420));
    dom.document.body.dispatchEvent(new dom.PointerEvent('pointermove', {
      bubbles: true, pointerId: 7, pointerType: 'pen', isPrimary: true, clientX: 460,
    }));
    expect(received).toHaveLength(1);

    grip.dispatchEvent(mouse('pointerdown', 360));
    dom.document.body.dispatchEvent(new dom.PointerEvent('pointerup', {
      bubbles: true, pointerId: 7, pointerType: 'pen', isPrimary: true, clientX: 460,
    }));
    dom.document.body.dispatchEvent(new dom.PointerEvent('pointermove', {
      bubbles: true, pointerId: 7, pointerType: 'pen', isPrimary: true, clientX: 500,
    }));
    expect(received).toHaveLength(1);
  });

  test('does not activate on non-Linux or Android user agents', async () => {
    for (const ua of [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      'Mozilla/5.0 (Linux; Android 15; Pixel 9)',
    ]) {
      activeDom = openDom(ua);
      const dom = activeDom;
      installPenDragRelay();
      const target = dom.document.createElement('div');
      dom.document.body.appendChild(target);
      const types: string[] = [];
      target.addEventListener('pointermove', (event) => {
        if (event instanceof dom.PointerEvent) types.push(event.pointerType);
      });
      target.dispatchEvent(new dom.PointerEvent('pointerdown', {
        bubbles: true, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true,
      }));
      target.dispatchEvent(new dom.PointerEvent('pointermove', {
        bubbles: true, pointerId: 7, pointerType: 'pen', isPrimary: true, clientX: 20,
      }));
      expect(types).toEqual(['pen']);
      await dom.happyDOM.close();
      activeDom = null;
    }
  });
});
