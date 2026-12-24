import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { I18nProvider } from '@/lib/i18n';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { SessionPendingMarks } from './SessionPendingMarks';

const GLOBAL_NAMES = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'IS_REACT_ACT_ENVIRONMENT'];

describe('SessionPendingMarks', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root;
  let initialAnimated: boolean;
  let globalDescriptors: Map<string, PropertyDescriptor | undefined>;
  let reducedMotion = false;
  let matchMediaDescriptor: PropertyDescriptor | undefined;

  const render = async (props: React.ComponentProps<typeof SessionPendingMarks>) => {
    await act(async () => root.render(<I18nProvider><SessionPendingMarks {...props} /></I18nProvider>));
  };

  const marks = () => Array.from(host.querySelectorAll<HTMLElement>('[data-session-pending-mark]'));

  beforeEach(() => {
    windowInstance = new Window();
    globalDescriptors = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    initialAnimated = useSessionDisplayStore.getState().animatedActivityIndicators;
    useSessionDisplayStore.setState({ animatedActivityIndicators: false });
    reducedMotion = false;
    matchMediaDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
    Object.defineProperty(globalThis, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({
        matches: query.includes('prefers-reduced-motion') && reducedMotion,
        media: query,
        onchange: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      useSessionDisplayStore.setState({ animatedActivityIndicators: initialAnimated });
      if (matchMediaDescriptor) Object.defineProperty(globalThis, 'matchMedia', matchMediaDescriptor);
      else Reflect.deleteProperty(globalThis, 'matchMedia');
      await windowInstance.happyDOM.close();
      for (const [name, descriptor] of globalDescriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });

  test('renders native titles and labels for permission shield and pending question', async () => {
    await render({ hasPermission: true, hasForm: true });
    expect(marks().map((mark) => mark.dataset.sessionPendingMark)).toEqual(['permission', 'form']);
    expect(marks().map((mark) => mark.getAttribute('aria-label'))).toEqual(['Permission required', 'Pending question']);
    expect(marks().map((mark) => mark.getAttribute('title'))).toEqual(['Permission required', 'Pending question']);
  });

  test('renders shield and question icons as peer marks without chip chrome', async () => {
    await render({ hasPermission: true, hasForm: true });
    for (const mark of marks()) {
      expect(mark.className).toContain('shrink-0');
      expect(mark.className).not.toContain('border');
      expect(mark.className).not.toContain('bg-');
      expect(mark.className).not.toContain('rounded');
      const glyph = mark.querySelector('svg');
      expect(glyph?.getAttribute('class')).toContain('size-3');
    }
    expect(marks()[0].querySelector('use')?.getAttribute('href')).toBe('#tr-shield');
    expect(marks()[1].querySelector('use')?.getAttribute('href')).toBe('#tr-question');
  });

  test('draws only waiting marks and renders nothing when idle', async () => {
    await render({ hasPermission: true, hasForm: false });
    expect(marks().map((mark) => mark.dataset.sessionPendingMark)).toEqual(['permission']);

    await render({ hasPermission: false, hasForm: true });
    expect(marks().map((mark) => mark.dataset.sessionPendingMark)).toEqual(['form']);

    await render({ hasPermission: false, hasForm: false });
    expect(marks()).toEqual([]);
  });

  test('renders animated glyphs when enabled and falls back to static icons under reduced motion', async () => {
    useSessionDisplayStore.setState({ animatedActivityIndicators: true });
    await render({ hasPermission: true, hasForm: true });
    expect(marks()[0].querySelector('[data-progress-glyph="permission"]')).not.toBeNull();
    expect(marks()[1].querySelector('[data-progress-glyph="question"]')).not.toBeNull();

    reducedMotion = true;
    await render({ hasPermission: true, hasForm: false });
    expect(marks()[0].querySelector('use')?.getAttribute('href')).toBe('#tr-shield');
    expect(marks()[0].querySelector('[data-progress-glyph]')).toBeNull();
  });
});
