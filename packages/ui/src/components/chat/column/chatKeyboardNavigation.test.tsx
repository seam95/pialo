import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useUIStore } from '@/stores/useUIStore';
import { useChatKeyboardNavigation } from './chatKeyboardNavigation';

const GLOBAL_NAMES = [
  'window',
  'document',
  'HTMLElement',
  'Element',
  'Node',
  'Event',
  'KeyboardEvent',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

describe('useChatKeyboardNavigation', () => {
  let dom: Window;
  let host: HTMLDivElement;
  let root: Root;
  let saved: Map<string, PropertyDescriptor | undefined>;
  let calls: Array<{ offset: number; resumePastEnd: boolean | undefined }>;

  const Harness: React.FC = () => {
    const scrollRef = React.useRef<HTMLDivElement | null>(null);
    const navigation = React.useMemo(() => ({
      scrollByTurnOffset: async (offset: number, options?: { resumePastEnd?: boolean }) => {
        calls.push({ offset, resumePastEnd: options?.resumePastEnd });
        return true;
      },
    }), []);
    useChatKeyboardNavigation({
      currentSessionId: 'ses_1',
      isDesktopExpandedInput: false,
      navigation,
      scrollRef,
    });
    return (
      <div ref={scrollRef} data-scroll="true">
        <div data-transcript="true" tabIndex={0}>Transcript</div>
        <input data-input="true" />
      </div>
    );
  };

  beforeEach(async () => {
    dom = new Window({ url: 'http://chat-nav.test' });
    saved = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: dom,
      document: dom.document,
      HTMLElement: dom.HTMLElement,
      Element: dom.Element,
      Node: dom.Node,
      Event: dom.Event,
      KeyboardEvent: dom.KeyboardEvent,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    calls = [];
    useUIStore.setState({
      isAboutDialogOpen: false,
      isCommandPaletteOpen: false,
      isHelpDialogOpen: false,
      isProjectActionsDialogOpen: false,
      isImagePreviewOpen: false,
      isSessionSwitcherOpen: false,
      isSettingsDialogOpen: false,
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(<Harness />);
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await dom.happyDOM.close();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  test('leaves plain arrows to native scrolling and jumps turns on Alt+ArrowUp/Down before window listeners', () => {
    const transcript = host.querySelector<HTMLDivElement>('[data-transcript="true"]')!;
    const input = host.querySelector<HTMLInputElement>('[data-input="true"]')!;
    let windowSawEvent = false;
    const onWindowKeyDown = () => { windowSawEvent = true; };
    window.addEventListener('keydown', onWindowKeyDown);

    try {
      transcript.focus();
      const plainUp = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true });
      transcript.dispatchEvent(plainUp);
      expect(plainUp.defaultPrevented).toBe(false);
      expect(calls).toEqual([]);
      expect(windowSawEvent).toBe(true);

      windowSawEvent = false;
      const altUp = new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true });
      transcript.dispatchEvent(altUp);
      expect(altUp.defaultPrevented).toBe(true);
      expect(windowSawEvent).toBe(false);
      expect(calls).toEqual([{ offset: -1, resumePastEnd: false }]);

      const altDown = new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true });
      transcript.dispatchEvent(altDown);
      expect(altDown.defaultPrevented).toBe(true);
      expect(calls).toEqual([
        { offset: -1, resumePastEnd: false },
        { offset: 1, resumePastEnd: false },
      ]);

      input.focus();
      const inputAltDown = new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true });
      input.dispatchEvent(inputAltDown);
      expect(inputAltDown.defaultPrevented).toBe(false);
      expect(calls).toHaveLength(2);
    } finally {
      window.removeEventListener('keydown', onWindowKeyDown);
    }
  });
});
