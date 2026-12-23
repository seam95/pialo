import React, { act } from 'react';
import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { ThemeProvider } from './ThemeProvider';
import { claimZoomCommands, type ZoomCommand } from '@/lib/zoomCommands';
import { useUIStore } from '@/stores/useUIStore';

test('zoom works without App menu listeners and routes by focused content', async () => {
  const dom = new Window({ url: 'http://localhost' });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: dom, document: dom.document, navigator: dom.navigator,
    Element: dom.Element, HTMLElement: dom.HTMLElement, Node: dom.Node,
    Event: dom.Event, CustomEvent: dom.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const { createRoot } = await import('react-dom/client');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const mountedRoots: ReturnType<typeof createRoot>[] = [];
  useUIStore.setState({ fontSize: 100, uiFontSize: 16, codeFontSize: 14 });
  const zoom = (action: string) => window.dispatchEvent(new CustomEvent('pialo:zoom', { detail: action }));
  try {
    await act(async () => root.render(<ThemeProvider><input aria-label="composer" /></ThemeProvider>));
    expect(document.documentElement.style.getPropertyValue('--font-scale')).toBe('');
    await act(async () => useUIStore.getState().setUiFontSize(20));
    expect(document.documentElement.style.getPropertyValue('--font-scale')).toBe('1.25');
    expect(document.documentElement.style.fontSize).toBe('');
    await act(async () => useUIStore.getState().setUiFontSize(16));
    expect(document.documentElement.style.getPropertyValue('--font-scale')).toBe('');
    await act(async () => root.unmount());
    // A size persisted before this mount is applied by the provider itself, before any action runs.
    useUIStore.setState({ uiFontSize: 20 });
    const secondContainer = document.createElement('div');
    document.body.append(secondContainer);
    const secondRoot = createRoot(secondContainer);
    await act(async () => secondRoot.render(<ThemeProvider><input aria-label="composer" /></ThemeProvider>));
    expect(document.documentElement.style.getPropertyValue('--font-scale')).toBe('1.25');
    await act(async () => secondRoot.unmount());
    await act(async () => useUIStore.getState().setUiFontSize(16));
    const thirdRoot = createRoot(container);
    mountedRoots.push(thirdRoot);
    await act(async () => thirdRoot.render(<ThemeProvider><input aria-label="composer" /></ThemeProvider>));
    await act(async () => { zoom('zoom-in'); zoom('zoom-in'); });
    expect(useUIStore.getState().fontSize).toBe(120);
    expect(document.documentElement.style.fontSize).toBe('120%');

    const terminal = document.createElement('input');
    terminal.dataset.terminalOwner = 'test-terminal';
    container.append(terminal);
    terminal.focus();
    await act(async () => zoom('zoom-in'));
    expect(useUIStore.getState().codeFontSize).toBe(15);
    expect(useUIStore.getState().fontSize).toBe(120);
    await act(async () => zoom('zoom-reset'));
    expect(useUIStore.getState().codeFontSize).toBe(14);

    const editor = document.createElement('div');
    editor.className = 'cm-editor';
    const editorInput = document.createElement('textarea');
    editor.append(editorInput);
    container.append(editor);
    editorInput.focus();
    await act(async () => zoom('zoom-out'));
    expect(useUIStore.getState().codeFontSize).toBe(13);
    expect(useUIStore.getState().fontSize).toBe(120);

    const browser = document.createElement('webview');
    browser.tabIndex = 0;
    container.append(browser);
    browser.focus();
    expect(document.activeElement).toBe(browser);
    await act(async () => zoom('zoom-in'));
    expect(useUIStore.getState().fontSize).toBe(120);

    browser.blur();
    await act(async () => zoom('zoom-reset'));
    expect(useUIStore.getState().fontSize).toBe(100);
    expect(document.documentElement.style.fontSize).toBe('');
    const composer = document.createElement('div');
    composer.dataset.chatInput = 'true';
    composer.className = 'cm-editor';
    const composerInput = document.createElement('textarea');
    composer.append(composerInput);
    container.append(composer);
    composerInput.focus();
    await act(async () => zoom('zoom-in'));
    expect(useUIStore.getState().fontSize).toBe(110);
    expect(useUIStore.getState().codeFontSize).toBe(13);
    await act(async () => zoom('zoom-reset'));
    const claimed: ZoomCommand[] = [];
    const releaseZoom = claimZoomCommands((command) => claimed.push(command));
    await act(async () => zoom('zoom-in'));
    expect(claimed).toEqual(['zoom-in']);
    expect(useUIStore.getState().fontSize).toBe(100);
    releaseZoom();
    await act(async () => zoom('zoom-in'));
    expect(useUIStore.getState().fontSize).toBe(110);
    await act(async () => zoom('zoom-reset'));
    await act(async () => thirdRoot.unmount());
    mountedRoots.pop();
    zoom('zoom-in');
    expect(useUIStore.getState().fontSize).toBe(100);
  } finally {
    await act(async () => root.unmount());
    for (const mounted of mountedRoots) await act(async () => mounted.unmount());
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    await dom.happyDOM.close();
  }
});
