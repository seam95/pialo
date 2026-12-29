import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

const browser = new Window({ url: 'http://localhost' });
const descriptors = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  Node: browser.Node,
  Event: browser.Event,
  CustomEvent: browser.CustomEvent,
  MouseEvent: browser.MouseEvent,
  KeyboardEvent: browser.KeyboardEvent,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: (_callback: FrameRequestCallback): number => 0,
  cancelAnimationFrame: () => {},
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true });
}

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { TooltipProvider } = await import('@/components/ui/tooltip');
const { UsageStatsPage } = await import('./UsageStatsPage');
const { useUIStore } = await import('@/stores/useUIStore');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { useUsageStatsStore } = await import('@/stores/useUsageStatsStore');
const { switchRuntimeEndpoint } = await import('@/lib/runtime-switch');

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  useUIStore.setState({ isUsageStatsPageOpen: false });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  host.remove();
});

afterAll(async () => {
  await browser.happyDOM.close();
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe('the usage stats page wrapper', () => {
  test('renders nothing while the page is closed', async () => {
    await act(async () => {
      root.render(<I18nProvider><TooltipProvider><UsageStatsPage /></TooltipProvider></I18nProvider>);
    });
    expect(host.innerHTML).toBe('');
  });

  test('covers the chat area while the page is open', async () => {
    useUIStore.setState({ isUsageStatsPageOpen: true });
    await act(async () => {
      root.render(<I18nProvider><TooltipProvider><UsageStatsPage /></TooltipProvider></I18nProvider>);
    });
    const overlay = host.firstElementChild;
    expect(overlay?.className).toContain('absolute');
    expect(overlay?.className).toContain('inset-0');
    expect(overlay?.textContent).toContain('Today');
  });

  test('closes the stats page and opens a new session draft when starting from the empty state', async () => {
    const originalFetch = globalThis.fetch;
    useUsageStatsStore.getState().reset();
    switchRuntimeEndpoint({ apiBaseUrl: 'https://stats-page-empty.example', runtimeKey: 'stats-page-empty' });
    globalThis.fetch = async (input: RequestInfo | URL) => {
      if (!String(input).includes('/api/pialo/usage-stats')) return new Response(null, { status: 404 });
      return Response.json({
        range: { from: 0, to: 1 },
        sessions: 0,
        subagents: 0,
        prompts: 0,
        steps: 0,
        tokens: { input: 0, output: 0, reasoning: 0, reasoningReportedOutput: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        cost: 0,
        tools: { mode: 'none' },
        activeDays: 0,
        streak: 0,
        activity: [],
        models: [],
      });
    };
    try {
      useUIStore.setState({ isUsageStatsPageOpen: true });
      useSessionUIStore.getState().closeNewSessionDraft();
      await act(async () => {
        root.render(<I18nProvider><TooltipProvider><UsageStatsPage /></TooltipProvider></I18nProvider>);
      });
      await act(async () => {
        for (let i = 0; i < 30; i += 1) await Promise.resolve();
      });
      const startButton = [...host.querySelectorAll('button')].find((btn) => btn.textContent?.includes('New session'));
      expect(startButton).toBeDefined();
      await act(async () => { startButton?.click(); });
      expect(useUIStore.getState().isUsageStatsPageOpen).toBe(false);
      expect(useSessionUIStore.getState().newSessionDraft.open).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
      useUsageStatsStore.getState().reset();
    }
  });
});
