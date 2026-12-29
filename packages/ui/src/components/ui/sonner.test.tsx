import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { toast } from 'sonner';

import { Toaster } from './sonner';

describe('Toaster', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root;

  const settle = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  };

  beforeEach(() => {
    windowInstance = new Window();
    windowInstance.happyDOM.setViewport({ width: 1440, height: 900 });
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      navigator: windowInstance.navigator,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      MutationObserver: windowInstance.MutationObserver,
      ResizeObserver: windowInstance.ResizeObserver,
      getComputedStyle: windowInstance.getComputedStyle.bind(windowInstance),
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    toast.dismiss();
    windowInstance.close();
  });

  test('pins toast elevation without querying the document on unrelated DOM changes', async () => {
    await act(async () => root.render(<Toaster />));

    const documentQueries = spyOn(document, 'querySelectorAll');

    await act(async () => {
      toast('Saved');
    });
    // The observer pins the toast on its own schedule, which a loaded machine
    // pushes past any fixed wait.
    for (let tries = 0; tries < 100; tries += 1) {
      await settle();
      if (document.querySelector<HTMLElement>('[data-sonner-toast]')?.style.getPropertyPriority('box-shadow')) break;
    }

    const toastElement = document.querySelector<HTMLElement>('[data-sonner-toast]');
    expect(toastElement).not.toBeNull();
    expect(toastElement?.style.getPropertyPriority('box-shadow')).toBe('important');
    expect(toastElement?.style.getPropertyPriority('outline')).toBe('important');
    expect(toastElement?.getAttribute('tabindex')).toBe('-1');

    // What streaming does to the rest of the app: DOM writes outside the toaster.
    // Sonner itself may query while it shows a toast; only what follows counts.
    const queriesBefore = documentQueries.mock.calls.length;
    const transcript = document.createElement('div');
    document.body.append(transcript);
    for (let index = 0; index < 20; index += 1) {
      const token = document.createElement('span');
      token.textContent = `token ${index}`;
      transcript.append(token);
      transcript.setAttribute('style', `height: ${index}px`);
    }
    await settle();

    expect(documentQueries.mock.calls.length).toBe(queriesBefore);
  });

  test('draws a loading toast with the app spinner in place of sonner\'s own', async () => {
    await act(async () => root.render(<Toaster />));

    await act(async () => {
      toast.loading('Saving images');
    });
    await settle();

    const icon = document.querySelector('[data-sonner-toast] [data-icon]');
    expect(icon?.querySelector('[data-spinner]')).not.toBeNull();
    expect(icon?.querySelector('.sonner-loading-bar')).toBeNull();
  });

  test('centers a top-center toast on the anchored chat column', async () => {
    const anchor = document.createElement('div');
    anchor.setAttribute('data-chat-area', '');
    // happy-dom has no layout: the chat column starts after the sidebar.
    anchor.getBoundingClientRect = () => new windowInstance.DOMRect(280, 49, 1116, 851);
    document.body.append(anchor);

    await act(async () => root.render(<Toaster position="top-center" centerOn="[data-chat-area]" />));
    await act(async () => {
      toast('Saved');
    });

    let list: HTMLElement | null = null;
    for (let tries = 0; tries < 100; tries += 1) {
      await settle();
      list = document.querySelector<HTMLElement>('[data-sonner-toaster]');
      if (list?.style.left) break;
    }

    expect(list?.style.left).toBe('838px');
  });

  test('clamps a top-center toast away from the left viewport edge', async () => {
    const anchor = document.createElement('div');
    anchor.setAttribute('data-chat-area', '');
    anchor.getBoundingClientRect = () => new windowInstance.DOMRect(0, 49, 340, 719);
    document.body.append(anchor);

    await act(async () => root.render(<Toaster position="top-center" centerOn="[data-chat-area]" />));
    await act(async () => {
      toast('Install Pialo');
    });

    let list: HTMLElement | null = null;
    for (let tries = 0; tries < 100; tries += 1) {
      await settle();
      list = document.querySelector<HTMLElement>('[data-sonner-toaster]');
      if (list?.style.left) break;
    }

    expect(Number.parseInt(list?.style.left ?? '0', 10)).toBeGreaterThanOrEqual(198);
  });

  test('clamps a top-center toast away from the right edge even on subpixel overflow', async () => {
    const anchor = document.createElement('div');
    anchor.setAttribute('data-chat-area', '');
    anchor.getBoundingClientRect = () => new windowInstance.DOMRect(1000.4, 49, 440, 719);
    document.body.append(anchor);

    await act(async () => root.render(<Toaster position="top-center" centerOn="[data-chat-area]" />));
    await act(async () => {
      toast('Saved');
    });

    let list: HTMLElement | null = null;
    for (let tries = 0; tries < 100; tries += 1) {
      await settle();
      list = document.querySelector<HTMLElement>('[data-sonner-toaster]');
      if (list?.style.left) break;
    }

    expect(Number.parseInt(list?.style.left ?? '0', 10)).toBeLessThanOrEqual(1242);
  });

  test('uses the rendered toast width when clamping zoomed toasts near the edge', async () => {
    const anchor = document.createElement('div');
    anchor.setAttribute('data-chat-area', '');
    anchor.getBoundingClientRect = () => new windowInstance.DOMRect(0, 49, 340, 719);
    document.body.append(anchor);

    await act(async () => root.render(<Toaster position="top-center" centerOn="[data-chat-area]" />));
    await act(async () => {
      toast('Zoomed toast');
    });
    await settle();

    const list = document.querySelector<HTMLElement>('[data-sonner-toaster]');
    if (!list) throw new Error('Missing toaster element');
    list.getBoundingClientRect = () => new windowInstance.DOMRect(0, 0, 444, 60);
    await act(async () => {
      windowInstance.dispatchEvent(new windowInstance.Event('resize'));
    });

    expect(list.style.left).toBe('242px');
  });
});
