import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { UsageStats } from '@pialo/contracts';
import { z } from 'zod';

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
  MutationObserver: browser.MutationObserver,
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
const { UsageStatsView } = await import('./UsageStatsView');
const { useUsageStatsStore } = await import('@/stores/useUsageStatsStore');
const { useProjectsStore } = await import('@/stores/useProjectsStore');
const { useConfigStore } = await import('@/stores/useConfigStore');
const { switchRuntimeEndpoint } = await import('@/lib/runtime-switch');

let host: HTMLDivElement;
let root: Root;
let responses: UsageStats[] = [];
let previousResponses: UsageStats[] = [];
let toolResponses: UsageStats[] = [];
let failRefresh = false;
let calls = 0;
let toolCalls = 0;
const originalFetch = globalThis.fetch;
const originalNow = Date.now;

const tokens = (overrides: Partial<UsageStats['tokens']> = {}): UsageStats['tokens'] => ({
  input: 100,
  output: 50,
  reasoning: 10,
  reasoningReportedOutput: 50,
  cacheRead: 25,
  cacheWrite: 25,
  total: 200,
  ...overrides,
});

const buildStats = (overrides: Partial<UsageStats> = {}): UsageStats => ({
  range: { from: new Date(2026, 0, 1).getTime(), to: new Date(2026, 0, 5).getTime() },
  sessions: 4,
  subagents: 2,
  prompts: 12,
  steps: 30,
  tokens: tokens(),
  cost: 1.5,
  tools: { mode: 'none' },
  activeDays: 3,
  streak: 2,
  activity: [
    { date: '2026-01-01', steps: 1, tokens: 10 },
    { date: '2026-01-03', steps: 2, tokens: 20 },
  ],
  models: [
    { providerID: 'fixture', modelID: 'fixture-large', variant: 'high', steps: 20, tokens: tokens(), cost: 1 },
    { providerID: 'other', modelID: 'other-small', variant: null, steps: 10, tokens: tokens({ total: 100 }), cost: 0.5 },
  ],
  ...overrides,
});

const toolStats = (): UsageStats => buildStats({
  tools: {
    mode: 'detail',
    totals: { calls: 9, succeeded: 7, failed: 1, unfinished: 1 },
    usage: Array.from({ length: 10 }, (_, index) => ({
      name: `tool-${index}`,
      calls: 10 - index,
      succeeded: Math.max(0, 8 - index),
      failed: 1,
      unfinished: 1,
      durationP50: index === 0 ? 12 : null,
    })),
  },
});

const render = (node: React.ReactNode) => act(async () => {
  root.render(<I18nProvider><TooltipProvider>{node}</TooltipProvider></I18nProvider>);
});

const flush = async (): Promise<void> => {
  for (let index = 0; index < 40; index += 1) await Promise.resolve();
};

const buttonByText = (text: string): HTMLButtonElement | undefined =>
  [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === text);

beforeEach(() => {
  useUsageStatsStore.getState().reset();
  useProjectsStore.setState({ projects: [] });
  useConfigStore.setState({ providers: [], directoryScoped: {}, settingsOnlyProviders: {} });
  responses = [buildStats()];
  previousResponses = [];
  toolResponses = [toolStats()];
  failRefresh = false;
  calls = 0;
  toolCalls = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).includes('/api/pialo/usage-stats')) return new Response(null, { status: 404 });
    const body = z.object({ from: z.number().optional(), to: z.number().optional(), tools: z.string().optional() }).safeParse(JSON.parse(String(init?.body ?? '{}')));
    if (failRefresh) return new Response(JSON.stringify({ error: { code: 'USAGE_STATS_FAILED', message: 'down' } }), { status: 500 });
    if (body.success && body.data.tools === 'detail') {
      toolCalls += 1;
      return Response.json(toolResponses[0] ?? buildStats());
    }
    const currentFrom = new Date();
    currentFrom.setHours(0, 0, 0, 0);
    const isPrevious = body.success && body.data.to !== undefined && body.data.to <= currentFrom.getTime();
    if (isPrevious) {
      return Response.json(previousResponses[0] ?? buildStats({ sessions: 0, prompts: 0, steps: 0, cost: 0, activeDays: 0, tokens: tokens({ total: 0 }) }));
    }
    calls += 1;
    return Response.json(responses[0] ?? buildStats());
  };
  switchRuntimeEndpoint({ apiBaseUrl: 'https://runtime-a.example', runtimeKey: 'runtime-a' });
});

afterEach(() => {
  root.unmount();
  host.remove();
  useUsageStatsStore.getState().reset();
  globalThis.fetch = originalFetch;
  Date.now = originalNow;
});

afterAll(async () => {
  await browser.happyDOM.close();
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe('the usage stats view', () => {
  test('shows a spinner first and then the whole report', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    useUsageStatsStore.getState().reset();
    switchRuntimeEndpoint({ apiBaseUrl: 'https://runtime-loading.example', runtimeKey: 'runtime-loading' });
    globalThis.fetch = async () => {
      await gate;
      return Response.json(buildStats());
    };
    await render(<UsageStatsView />);
    expect(host.textContent).toContain('Loading stats');
    await act(async () => { release(); });
    await act(flush);
    expect(host.textContent).toContain('Sessions');
    expect(host.textContent).toContain('Subagents: 2');
    expect(host.textContent).toContain('Token composition');
    expect(host.textContent).toContain('Efficiency');
    expect(host.textContent).toContain('Models');
    expect(host.textContent).toContain('Tool calls');
    expect(document.querySelectorAll('.tr-tile').length).toBeGreaterThanOrEqual(6);
  });

  test('hides the streak and the chart for today', async () => {
    await render(<UsageStatsView />);
    await act(flush);
    expect(host.textContent).toContain('Active days');
    expect(host.querySelector('[data-usage-activity]')).not.toBeNull();

    await act(async () => { buttonByText('Today')?.click(); });
    await act(flush);
    expect(host.textContent).not.toContain('Active days');
    expect(host.textContent).not.toContain('Longest streak');
    expect(host.querySelector('[data-usage-activity]')).toBeNull();
  });

  test('moves the chart highlight with the keyboard and updates the tooltip', async () => {
    await render(<UsageStatsView />);
    await act(flush);
    const bars = [...host.querySelectorAll<HTMLButtonElement>('[data-usage-activity] button')];
    expect(bars).toHaveLength(4);
    expect(bars[0]?.getAttribute('aria-label')).toContain('Jan 1');
    expect(bars[0]?.getAttribute('aria-label')).toContain('tokens: 10');
    expect(bars[0]?.getAttribute('aria-label')).not.toContain('steps:');
    await act(async () => {
      bars[3]?.focus();
      bars[3]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    const tooltip = host.querySelector('.tr-glass-tooltip');
    expect(tooltip?.textContent).toContain('Jan 1');
    await act(async () => {
      bars[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(host.querySelector('.tr-glass-tooltip')?.textContent).toContain('Jan 2');
  });

  test('filters by project and falls back to all projects when it disappears', async () => {
    useProjectsStore.setState({
      projects: [
        { id: 'project-a', path: '/work/alpha', label: 'Alpha' },
        { id: 'project-b', path: '/work/beta' },
      ],
    });
    await render(<UsageStatsView />);
    await act(flush);
    expect(buttonByText('All projects')).toBeDefined();
    const trigger = document.querySelector<HTMLButtonElement>('[aria-label="Projects"]');
    await act(async () => { trigger?.click(); });
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((option) => option.textContent?.trim())).toContain('Alpha');
    await act(async () => {
      options.find((option) => option.textContent?.trim() === 'Alpha')?.click();
    });
    await act(flush);
    expect(buttonByText('Alpha')).toBeDefined();
    expect(calls).toBe(2);

    useProjectsStore.setState({ projects: [{ id: 'project-b', path: '/work/beta' }] });
    await act(flush);
    expect(buttonByText('All projects')).toBeDefined();
  });

  test('shows a dash when no provider reported reasoning and resolves a scoped model name', async () => {
    responses = [buildStats({ tokens: tokens({ reasoningReportedOutput: 0 }) })];
    useConfigStore.setState({
      directoryScoped: {
        '/work': {
          providers: [{
            id: 'fixture',
            name: 'Fixture',
            models: [{
              id: 'fixture-large',
              modelID: 'fixture-large',
              providerID: 'fixture',
              name: 'Fixture Large',
              capabilities: { input: [], output: [], tools: false },
              variants: [],
              limit: { context: 1, output: 1 },
              enabled: true,
              status: 'active',
              cost: [],
              time: { released: 0 },
            }],
          }],
          currentProviderId: 'fixture',
          currentModelId: 'fixture-large',
          selectedProviderId: 'fixture',
          defaultProviders: {},
        },
      },
    });
    await render(<UsageStatsView />);
    await act(flush);
    expect(host.textContent).toContain('Reasoning share—');
    expect(host.textContent).toContain('Fixture Large');
  });

  test('loads tool detail on request and keeps at most eight rows', async () => {
    await render(<UsageStatsView />);
    await act(flush);
    expect(host.textContent).toContain('Show tool calls');
    await act(async () => { buttonByText('Show tool calls')?.click(); });
    await act(flush);
    expect(host.textContent).toContain('Success rate');
    expect(host.textContent).toContain('tool-0');
    expect(host.textContent).not.toContain('tool-8');
    expect(calls).toBe(1);
    expect(toolCalls).toBe(1);
  });

  test('renders period-over-period deltas when previous stats exist and shows per-model breakdown on bar focus', async () => {
    responses = [buildStats({
      tokens: tokens({ total: 300 }),
      cost: 1.5,
      sessions: 3,
      activeDays: 4,
      activity: [
        {
          date: '2026-01-01',
          steps: 2,
          tokens: 100,
          models: [
            { providerID: 'fixture', modelID: 'fixture-large', tokens: 75 },
            { providerID: 'other', modelID: 'other-small', tokens: 25 },
          ],
        },
      ],
    })];
    previousResponses = [buildStats({
      tokens: tokens({ total: 200 }),
      cost: 2.0,
      sessions: 4,
      activeDays: 4,
    })];
    await render(<UsageStatsView />);
    await act(flush);

    const tokenDelta = host.querySelector('[data-kpi-delta="tokens"]');
    const costDelta = host.querySelector('[data-kpi-delta="cost"]');
    const activeDelta = host.querySelector('[data-kpi-delta="activeDays"]');
    expect(tokenDelta?.textContent).toBe('+50%');
    expect(tokenDelta?.getAttribute('title')).toBe('Previous period: 200');
    expect(tokenDelta?.className).toContain('text-foreground');
    expect(costDelta?.textContent).toBe('−25%');
    expect(costDelta?.className).toContain('text-muted-foreground');
    expect(activeDelta?.textContent).toBe('0%');
    expect(activeDelta?.className).toContain('text-muted-foreground');

    const bars = [...host.querySelectorAll<HTMLButtonElement>('[data-usage-activity] button')];
    await act(async () => { bars[0]?.focus(); });
    expect(host.textContent).toContain('75%');
    expect(host.textContent).toContain('25%');
  });

  test('treats a sub-half-percent delta as flat 0% without positive highlight', async () => {
    responses = [buildStats({ tokens: tokens({ total: 1004 }) })];
    previousResponses = [buildStats({ tokens: tokens({ total: 1000 }) })];
    await render(<UsageStatsView />);
    await act(flush);

    const tokenDelta = host.querySelector('[data-kpi-delta="tokens"]');
    expect(tokenDelta?.textContent).toBe('0%');
    expect(tokenDelta?.className).toContain('text-muted-foreground');
    expect(tokenDelta?.className).not.toContain('font-medium');
  });

  test('keeps the report when a refresh fails and explains an unsupported host', async () => {
    await render(<UsageStatsView />);
    await act(flush);
    failRefresh = true;
    const refresh = host.querySelector<HTMLButtonElement>('[aria-label="Refresh stats"]');
    await act(async () => { refresh?.click(); });
    await act(flush);
    expect(host.textContent).toContain('Sessions');
    expect(host.textContent).toContain("Couldn't refresh");

    failRefresh = false;
    globalThis.fetch = async () => new Response('<html>Not Found</html>', { status: 404 });
    useUsageStatsStore.getState().reset();
    root.unmount();
    root = createRoot(host);
    await render(<UsageStatsView />);
    await act(flush);
    expect(host.textContent).toContain("This host doesn't support stats");
    expect(buttonByText('Try again')).toBeUndefined();
  });

  test('merges variants by default, folds past eight models, and hides zero-cost UI', async () => {
    const manyModels = [
      { providerID: 'magpie', modelID: 'model-0', variant: 'max', steps: 20, tokens: tokens({ total: 1000 }), cost: 0 },
      { providerID: 'fallback-provider', modelID: 'model-0', variant: 'high', steps: 5, tokens: tokens({ total: 300 }), cost: 0 },
      ...Array.from({ length: 9 }, (_, index) => ({
        providerID: 'magpie',
        modelID: `model-${index + 1}`,
        variant: 'high',
        steps: 1,
        tokens: tokens({ total: 90 - index }),
        cost: 0,
      })),
    ];
    responses = [buildStats({
      cost: 0,
      models: manyModels,
      activity: [
        {
          date: '2026-01-01',
          steps: 3,
          tokens: 100,
          models: [
            { providerID: 'magpie', modelID: 'model-0', tokens: 60 },
            { providerID: 'magpie', modelID: 'model-1', tokens: 25 },
            { providerID: 'magpie', modelID: 'model-2', tokens: 15 },
          ],
        },
      ],
    })];
    await render(<UsageStatsView />);
    await act(flush);

    expect(host.textContent).toContain('No provider pricing');
    expect(host.textContent).not.toContain('$0.00');
    expect(buttonByText('Cost')).toBeUndefined();
    expect(host.textContent).toContain('Other models');
    expect(host.textContent).toContain('10 models from 11 entries');
    expect(host.textContent).toContain('2 variants');
    expect(host.textContent).not.toContain('Model 9');
    expect(host.textContent).toContain('Show remaining 2');

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[aria-label="Toggle Model 0 breakdown"]')?.click();
    });
    expect(host.textContent).toContain('fallback-provider');

    await act(async () => { buttonByText('Show remaining 2')?.click(); });
    expect(host.textContent).toContain('Model 9');
    expect(host.textContent).toContain('Show top 8');

    await act(async () => { buttonByText('By variant')?.click(); });
    expect(host.textContent).toContain('11 entries');
  });

  test('shows an empty state with filter reset and start-session actions when there is no activity', async () => {
    let started = 0;
    responses = [buildStats({ prompts: 0, steps: 0, tokens: tokens({ total: 0 }), activity: [], activeDays: 0, streak: 0 })];
    await render(<UsageStatsView onStartSession={() => { started += 1; }} />);
    await act(flush);
    expect(host.textContent).toContain('No activity in this period');
    const showAllTime = buttonByText('Show all time');
    expect(showAllTime).toBeDefined();

    await act(async () => { showAllTime?.click(); });
    await act(flush);
    expect(buttonByText('Show all time')).toBeUndefined();
    expect(host.textContent).toContain('Run your first session');

    const startBtn = buttonByText('New session');
    expect(startBtn).toBeDefined();
    await act(async () => { startBtn?.click(); });
    expect(started).toBe(1);
  });
});
