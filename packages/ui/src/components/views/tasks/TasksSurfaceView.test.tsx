import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

const dom = new Window({ url: 'http://tasks-surface.test', width: 1280, height: 800 });
const GLOBAL_NAMES = [
  'window', 'document', 'location', 'navigator', 'localStorage', 'HTMLElement', 'HTMLButtonElement',
  'Element', 'Node', 'Text', 'SVGElement', 'Event', 'CustomEvent', 'MouseEvent', 'PointerEvent',
  'KeyboardEvent', 'DOMRect', 'MutationObserver', 'ResizeObserver', 'getComputedStyle',
  'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT',
] as const;

const savedGlobals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
for (const [name, value] of Object.entries({
  window: dom, document: dom.document, location: dom.location, navigator: dom.navigator,
  localStorage: dom.localStorage, HTMLElement: dom.HTMLElement, HTMLButtonElement: dom.HTMLButtonElement,
  Element: dom.Element, Node: dom.Node, Text: dom.Text, SVGElement: dom.SVGElement,
  Event: dom.Event, CustomEvent: dom.CustomEvent, MouseEvent: dom.MouseEvent,
  PointerEvent: dom.PointerEvent ?? dom.MouseEvent, KeyboardEvent: dom.KeyboardEvent,
  DOMRect: dom.DOMRect, MutationObserver: dom.MutationObserver, ResizeObserver: dom.ResizeObserver,
  getComputedStyle: dom.getComputedStyle.bind(dom),
  requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
  cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { TooltipProvider } = await import('@/components/ui/tooltip');
const { ThemeSystemContext } = await import('@/contexts/theme-system-context');
const { piClient } = await import('@/lib/pi/client');
const { useGlobalSessionsStore } = await import('@/stores/useGlobalSessionsStore');
const { useBackgroundShellsStore, sessionTreeBackgroundTasks } = await import('@/sync/background-shells');
const { useBackgroundImagesStore } = await import('@/sync/background-images');
const { TasksSurfaceView } = await import('./TasksSurfaceView');

// SAFETY: BackgroundLogDialogContent reads only metadata.id/variant and colors.status/syntax from ThemeSystemContext.
const themeValue: React.ComponentProps<typeof ThemeSystemContext.Provider>['value'] = {
  currentTheme: {
    metadata: { id: 'test', variant: 'light' },
    colors: {
      status: { success: '#0a0', error: '#a00', warning: '#aa0', info: '#00a' },
      syntax: {
        base: {
          foreground: '#111', comment: '#666', string: '#060', number: '#006',
          keyword: '#606', operator: '#333', function: '#036', type: '#630', variable: '#111',
        },
        highlights: {},
      },
    },
  },
} as never;
const DIR = '/repo/tasks';
const ROOT_SESSION = 'ses_root';
const SUBAGENT_SESSION = 'ses_sub';
const STANDALONE_SUBSESSION = 'ses_independent';

describe('sessionTreeBackgroundTasks & TasksSurfaceView', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    useGlobalSessionsStore.setState({
      entityById: new Map([
        // SAFETY: minimal session fixtures for tree aggregation tests.
        [ROOT_SESSION, { id: ROOT_SESSION, directory: DIR, title: 'Root' } as never],
        // SAFETY: minimal subagent session fixture with parentID and kind.
        [SUBAGENT_SESSION, { id: SUBAGENT_SESSION, directory: DIR, parentID: ROOT_SESSION, kind: 'subagent', title: 'Child' } as never],
        // SAFETY: minimal standalone subsession fixture excluded from tree aggregation.
        [STANDALONE_SUBSESSION, { id: STANDALONE_SUBSESSION, directory: DIR, parentID: ROOT_SESSION, kind: 'subsession', title: 'Independent' } as never],
      ]),
    });
    useBackgroundShellsStore.setState({
      generation: 1,
      sessionIds: new Set([SUBAGENT_SESSION, STANDALONE_SUBSESSION]),
      byId: new Map([
        ['cmd_sub', { id: 'cmd_sub', sessionID: SUBAGENT_SESSION, command: 'bun run test', file: '', startedAt: 200, directory: DIR, background: true, source: 'background_command' }],
        ['cmd_other', { id: 'cmd_other', sessionID: STANDALONE_SUBSESSION, command: 'ignored', file: '', startedAt: 300, directory: DIR, background: true, source: 'background_command' }],
        ['legacy_1', { id: 'legacy_1', sessionID: ROOT_SESSION, command: 'tail -f log', file: '', startedAt: 150, directory: DIR, background: true, source: 'shell' }],
      ]),
      ended: new Map([
        ['cmd_done', { id: 'cmd_done', sessionID: ROOT_SESSION, command: 'bun build', file: '', startedAt: 100, endedAt: 120, directory: DIR, background: true, source: 'background_command', status: 'exited' }],
      ]),
    });
    useBackgroundImagesStore.setState({
      sessionIds: new Set([ROOT_SESSION]),
      byId: new Map([
        // SAFETY: minimal background image entry fixture for task list rendering.
        ['img_1', { id: 'img_1', sessionID: ROOT_SESSION, path: '/tmp/out.png', model: 'nano', startedAt: 250 } as never],
      ]),
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  afterAll(async () => {
    await dom.happyDOM.close();
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  test('aggregates running and ended tasks across root and subagent while excluding standalone subsessions', () => {
    const entries = sessionTreeBackgroundTasks(ROOT_SESSION);
    expect(entries.map((e) => [e.id, e.ownerSessionId, e.status])).toEqual([
      ['img_1', ROOT_SESSION, 'running'],
      ['cmd_sub', SUBAGENT_SESSION, 'running'],
      ['legacy_1', ROOT_SESSION, 'running'],
      ['cmd_done', ROOT_SESSION, 'completed'],
    ]);
  });

  test('uses real ownerSessionId when stopping and reading logs for a subagent background_command', async () => {
    const outputSpy = spyOn(piClient, 'backgroundCommandOutput').mockResolvedValue({
      command: { id: 'cmd_sub', command: 'bun run test', status: 'running', startedAt: 200 },
      output: 'line 1\nline 2',
      page: { startLine: 1, endLine: 2, totalLines: 2, totalBytes: 13, hasMoreBefore: false, hasMoreAfter: false, truncated: false, unchanged: false },
    // SAFETY: partial command output payload matching fields read by useBackgroundCommandOutput.
    } as never);
    // SAFETY: mock resolves stop payload at the piClient network boundary.
    const stopSpy = spyOn(piClient, 'stopBackgroundCommand').mockResolvedValue({ stopped: true } as never);
    // SAFETY: mock returns empty resource list on refresh after stop.
    const resourcesSpy = spyOn(piClient, 'sessionResources').mockResolvedValue({ backgroundCommands: [], subagents: [] } as never);
    try {
      await act(async () => {
        root.render(
          <ThemeSystemContext.Provider value={themeValue}>
            <I18nProvider>
              <TooltipProvider>
                <TasksSurfaceView sessionId={ROOT_SESSION} directory={DIR} commandId="cmd_sub" visible />
              </TooltipProvider>
            </I18nProvider>
          </ThemeSystemContext.Provider>,
        );
      });
      await act(async () => { await Promise.resolve(); });

      expect(outputSpy.mock.calls[0]?.[0]).toBe(SUBAGENT_SESSION);
      expect(outputSpy.mock.calls[0]?.[1]).toBe('cmd_sub');
      expect(outputSpy.mock.calls[0]?.[2]).toMatchObject({ limit: 200, maxBytes: 16384 });
      const stopBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Stop'));
      await act(async () => { stopBtn?.click(); await Promise.resolve(); });
      expect(stopSpy.mock.calls[0]).toEqual([SUBAGENT_SESSION, 'cmd_sub']);
    } finally {
      outputSpy.mockRestore();
      stopSpy.mockRestore();
      resourcesSpy.mockRestore();
    }
  });

  test('stops legacy shell through piClient.stopBackgroundShells and explains no paginated logs', async () => {
    // SAFETY: mock resolves void for legacy stopBackgroundShells.
    const legacyStopSpy = spyOn(piClient, 'stopBackgroundShells').mockResolvedValue(undefined as never);
    try {
      await act(async () => {
        root.render(
          <I18nProvider>
            <TooltipProvider>
              <TasksSurfaceView sessionId={ROOT_SESSION} directory={DIR} commandId="legacy_1" visible />
            </TooltipProvider>
          </I18nProvider>,
        );
      });
      expect(host.querySelector('[data-legacy-shell-notice="true"]')).not.toBeNull();
      const stopBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Stop'));
      await act(async () => { stopBtn?.click(); await Promise.resolve(); });
      expect(legacyStopSpy).toHaveBeenCalledTimes(1);
    } finally {
      legacyStopSpy.mockRestore();
    }
  });

  test('renders image summary for background image jobs and skips polling when hidden', async () => {
    // SAFETY: mock output is never read while visible is false.
    const outputSpy = spyOn(piClient, 'backgroundCommandOutput').mockResolvedValue({} as never);
    try {
      await act(async () => {
        root.render(
          <I18nProvider>
            <TooltipProvider>
              <TasksSurfaceView sessionId={ROOT_SESSION} directory={DIR} commandId="img_1" visible />
            </TooltipProvider>
          </I18nProvider>,
        );
      });
      expect(host.querySelector('[data-image-task-summary="true"]')).not.toBeNull();

      await act(async () => {
        root.render(
          <I18nProvider>
            <TooltipProvider>
              <TasksSurfaceView sessionId={ROOT_SESSION} directory={DIR} commandId="cmd_sub" visible={false} />
            </TooltipProvider>
          </I18nProvider>,
        );
      });
      expect(outputSpy).not.toHaveBeenCalled();
    } finally {
      outputSpy.mockRestore();
    }
  });

  test('back button from task detail keeps right panel open and switches to tasks list', async () => {
    const { useUIStore } = await import('@/stores/useUIStore');
    useUIStore.setState({ contextPanelByDirectory: {} });
    useUIStore.getState().openContextPanelTab(DIR, { mode: 'tasks', dedupeKey: 'task:cmd_sub', label: 'bun run test', ownerSessionId: ROOT_SESSION });

    await act(async () => {
      root.render(
        <ThemeSystemContext.Provider value={themeValue}>
          <I18nProvider>
            <TooltipProvider>
              <TasksSurfaceView sessionId={ROOT_SESSION} directory={DIR} commandId="cmd_sub" visible={false} />
            </TooltipProvider>
          </I18nProvider>
        </ThemeSystemContext.Provider>,
      );
    });
    const backBtn = host.querySelector<HTMLButtonElement>('button[aria-label="All tasks"]');
    expect(backBtn).not.toBeNull();
    expect(backBtn?.textContent?.trim() ?? '').toBe('');
    await act(async () => { backBtn?.click(); });

    const panel = useUIStore.getState().contextPanelByDirectory[DIR];
    expect(panel?.isOpen).toBe(true);
    expect(panel?.activeTabId).toBe('tasks');
  });

  test('shows missing task view instead of falling back to another session list', async () => {
    await act(async () => {
      root.render(
        <I18nProvider>
          <TooltipProvider>
            <TasksSurfaceView sessionId={ROOT_SESSION} directory={DIR} commandId="cmd_missing" visible />
          </TooltipProvider>
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-tasks-missing-view="cmd_missing"]')).not.toBeNull();
    expect(host.querySelector('[data-tasks-list-view="true"]')).toBeNull();
  });
});
