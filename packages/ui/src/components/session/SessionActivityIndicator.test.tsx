import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { I18nProvider } from '@/lib/i18n';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { SessionActivityIndicator } from './SessionActivityIndicator';

describe('SessionActivityIndicator', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root;
  let initialAnimated: boolean;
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
    initialAnimated = useSessionDisplayStore.getState().animatedActivityIndicators;
    useSessionDisplayStore.setState({ animatedActivityIndicators: false });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      useSessionDisplayStore.setState({ animatedActivityIndicators: initialAnimated });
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

  test('draws running as a still spinner and every other state as its own static icon when animation is off', async () => {
    await renderIndicator({ state: 'running' });
    const runningGlyph = host.querySelector('[data-session-activity-indicator="running"] [data-progress-glyph="running"]');
    expect(runningGlyph).not.toBeNull();
    expect(runningGlyph?.querySelectorAll('path').length).toBe(2);
    expect(runningGlyph?.querySelector('.tr-glyph-turn')).toBeNull();
    await renderIndicator({ state: 'subagent' });
    expect(iconHref('subagent')).toBe('#tr-robot-2');
    await renderIndicator({ state: 'subsession' });
    expect(iconHref('subsession')).toBe('#tr-team');
    await renderIndicator({ state: 'shell' });
    expect(iconHref('shell')).toBe('#tr-terminal');
    await renderIndicator({ state: 'unread' });
    expect(iconHref('unread')).toBe('#tr-checkbox-circle');
    expect(host.querySelector('[data-session-activity-indicator]')?.classList).toContain('shrink-0');
    expect(host.querySelector('[data-progress-glyph]')).toBeNull();
  });

  test('a session waiting on its pull request shows the circle under its own label', async () => {
    await renderIndicator({ state: 'running' });
    const runningLabel = host.querySelector('[data-session-activity-indicator]')?.getAttribute('aria-label');
    await renderIndicator({ state: 'pullRequest' });
    expect(iconHref('pullRequest')).toBe('#tr-circle');
    expect(host.querySelector('[data-session-activity-indicator]')?.getAttribute('aria-label')).not.toBe(runningLabel);
  });

  test('labels the state for assistive technology and hover', async () => {
    await renderIndicator({ state: 'shell' });
    const indicator = host.querySelector('[data-session-activity-indicator="shell"]');
    expect(indicator?.getAttribute('aria-label')).toBe('Command running in the background');
    expect(indicator?.getAttribute('title')).toBe('Command running in the background');
  });

  test('a running subsession and a running hidden subagent carry different icons and labels', async () => {
    await renderIndicator({ state: 'subagent' });
    const subagentLabel = host.querySelector('[data-session-activity-indicator="subagent"]')?.getAttribute('aria-label');
    await renderIndicator({ state: 'subsession' });
    expect(iconHref('subsession')).toBe('#tr-team');
    expect(host.querySelector('[data-session-activity-indicator="subsession"]')?.getAttribute('aria-label'))
      .not.toBe(subagentLabel);
  });

  test('applies running-only classes to running kinds, never to unread', async () => {
    await renderIndicator({ state: 'subagent', runningClassName: 'pulse' });
    expect(host.querySelector('svg')?.classList).toContain('pulse');
    await renderIndicator({ state: 'running', runningClassName: 'size-2' });
    expect(host.querySelector('svg')?.classList).toContain('size-2');
    await act(async () => useSessionDisplayStore.setState({ animatedActivityIndicators: true }));
    await renderIndicator({ state: 'running', runningClassName: 'size-2' });
    expect(host.querySelector('svg')?.classList).toContain('size-2');
    await renderIndicator({ state: 'unread', runningClassName: 'pulse' });
    expect(host.querySelector('svg')?.classList).not.toContain('pulse');
  });

  test('renders compositor progress glyphs for every active state when enabled, leaving unread static', async () => {
    useSessionDisplayStore.setState({ animatedActivityIndicators: true });
    for (const state of ['running', 'workflow', 'subagent', 'subsession', 'shell', 'image', 'pullRequest', 'extensionWait'] as const) {
      await renderIndicator({ state });
      expect(host.querySelector(`[data-session-activity-indicator="${state}"] [data-progress-glyph="${state}"]`)).not.toBeNull();
    }
    await renderIndicator({ state: 'running' });
    expect(host.querySelector('[data-session-activity-indicator="running"] .tr-glyph-turn')).not.toBeNull();
    await renderIndicator({ state: 'unread' });
    expect(iconHref('unread')).toBe('#tr-checkbox-circle');
    expect(host.querySelector('[data-progress-glyph]')).toBeNull();
  });
});
