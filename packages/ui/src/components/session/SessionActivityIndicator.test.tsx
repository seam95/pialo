import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { I18nProvider } from '@/lib/i18n';
import { SessionActivityIndicator } from './SessionActivityIndicator';


describe('SessionActivityIndicator', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root;
  let globalDescriptors: Map<string, PropertyDescriptor | undefined>;

  const globalNames = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'IS_REACT_ACT_ENVIRONMENT'];

  const renderIndicator = async (props: React.ComponentProps<typeof SessionActivityIndicator>) => {
    await act(async () => root.render(<I18nProvider><SessionActivityIndicator {...props} /></I18nProvider>));
    return host.innerHTML;
  };

  beforeEach(() => {
    windowInstance = new Window();
    globalDescriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      windowInstance.close();
      for (const [name, descriptor] of globalDescriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });

  const iconHref = (state: string): string | null | undefined => host
    .querySelector(`[data-session-activity-indicator="${state}"] use`)
    ?.getAttribute('href');

  let reducedMotion = false;
  const installMatchMedia = () => {
    Object.defineProperty(globalThis, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({
        matches: query.includes('prefers-reduced-motion') && reducedMotion, media: query, onchange: () => undefined,
        addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false,
      }),
    });
  };

  test('gives each state its own static icon when the OS asks for reduced motion', async () => {
    reducedMotion = true;
    installMatchMedia();

    await renderIndicator({ state: 'running' });
    expect(iconHref('running')).toBe('#tr-circle');
    await renderIndicator({ state: 'subagent' });
    expect(iconHref('subagent')).toBe('#tr-robot-2');
    await renderIndicator({ state: 'subsession' });
    expect(iconHref('subsession')).toBe('#tr-team');
    await renderIndicator({ state: 'shell' });
    expect(iconHref('shell')).toBe('#tr-terminal');
    await renderIndicator({ state: 'unread' });
    expect(iconHref('unread')).toBe('#tr-checkbox-circle');
    expect(host.querySelector('[data-session-activity-indicator]')?.classList).toContain('shrink-0');
    expect(host.querySelector('[data-activity-wave]')).toBeNull();
  });

  test('a session waiting on its pull request shows the running circle under its own label', async () => {
    reducedMotion = true;
    installMatchMedia();
    await renderIndicator({ state: 'running' });
    const runningLabel = host.querySelector('[data-session-activity-indicator]')?.getAttribute('aria-label');
    await renderIndicator({ state: 'pullRequest' });
    expect(iconHref('pullRequest')).toBe('#tr-circle');
    expect(host.querySelector('[data-session-activity-indicator]')?.getAttribute('aria-label')).not.toBe(runningLabel);
  });

  test('labels the state for assistive technology and hover', async () => {
    reducedMotion = true;
    installMatchMedia();
    await renderIndicator({ state: 'shell' });
    const indicator = host.querySelector('[data-session-activity-indicator="shell"]');
    expect(indicator?.getAttribute('aria-label')).toBe('Command running in the background');
    expect(indicator?.getAttribute('title')).toBe('Command running in the background');
  });

  test('a running subsession and a running hidden subagent carry different icons and labels', async () => {
    reducedMotion = true;
    installMatchMedia();
    await renderIndicator({ state: 'subagent' });
    const subagentLabel = host.querySelector('[data-session-activity-indicator="subagent"]')?.getAttribute('aria-label');
    await renderIndicator({ state: 'subsession' });
    expect(iconHref('subsession')).toBe('#tr-team');
    expect(host.querySelector('[data-session-activity-indicator="subsession"]')?.getAttribute('aria-label'))
      .not.toBe(subagentLabel);
  });

  test('applies running-only classes to running kinds, never to unread', async () => {
    reducedMotion = true;
    installMatchMedia();
    await renderIndicator({ state: 'subagent', runningClassName: 'pulse' });
    expect(host.querySelector('svg')?.classList).toContain('pulse');
    await renderIndicator({ state: 'unread', runningClassName: 'pulse' });
    expect(host.querySelector('svg')?.classList).not.toContain('pulse');
  });

  test('a wave replaces the running kinds when motion is allowed, a running subagent blinks its robot instead, and the unread icon stays', async () => {
    reducedMotion = false;
    installMatchMedia();
    const setInterval = spyOn(window, 'setInterval');

    for (const state of ['running', 'shell'] as const) {
      await renderIndicator({ state });
      expect(host.querySelector(`[data-session-activity-indicator="${state}"] [data-activity-wave]`)).not.toBeNull();
    }
    await renderIndicator({ state: 'subagent' });
    expect(host.querySelector('[data-activity-wave]')).toBeNull();
    expect(iconHref('subagent')).toBe('#tr-robot-2');
    expect(host.querySelector('svg')?.classList).not.toContain('waiting-dim');
    const tick = setInterval.mock.calls.at(-1)?.[0] as () => void;
    await act(async () => tick());
    expect(host.querySelector('svg')?.classList).toContain('waiting-dim');
    setInterval.mockRestore();

    await renderIndicator({ state: 'unread' });
    expect(iconHref('unread')).toBe('#tr-checkbox-circle');
    expect(host.querySelector('[data-activity-wave]')).toBeNull();
  });
});
