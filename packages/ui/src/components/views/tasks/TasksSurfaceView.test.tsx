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
const { ThemeSystemContext } = await import('@/contexts/theme-system-context');
const { piClient } = await import('@/lib/pi/client');
const { useGlobalSessionsStore } = await import('@/stores/useGlobalSessionsStore');
const { useBackgroundShellsStore, sessionTreeBackgroundTasks } = await import('@/sync/background-shells');
const { useBackgroundImagesStore } = await import('@/sync/background-images');
const commandActions = await import('@/sync/background-command-actions');
const { TasksSurfaceView } = await import('./TasksSurfaceView');

const themeValue = {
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
} as unknown as React.ComponentProps<typeof ThemeSystemContext.Provider>['value'];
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
        [ROOT_SESSION, { id: ROOT_SESSION, directory: DIR, title: 'Root' } as never],
        [SUBAGENT_SESSION, { id: SUBAGENT_SESSION, directory: DIR, parentID: ROOT_SESSION, kind: 'subagent', title: 'Child' } as never],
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
    } as never);
    const stopSpy = spyOn(commandActions, 'stopBackgroundCommands').mockResolvedValue(undefined as never);
    try {
      await act(async () => {
        root.render(
          <ThemeSystemContext.Provider value={themeValue}>
            <I18nProvider>
              <TasksSurfaceView sessionId={ROOT_SESSION} directory={DIR} commandId="cmd_sub" visible />
            </I18nProvider>
          </ThemeSystemContext.Provider>,
        );
      });
      await act(async () => { await Promise.resolve(); });

      expect(outputSpy).toHaveBeenCalledWith(SUBAGENT_SESSION, 'cmd_sub', expect.objectContaining({ limit: 200, maxBytes: 16384 }));
      const stopBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Stop'));
      await act(async () => { stopBtn?.click(); await Promise.resolve(); });
      expect(stopSpy).toHaveBeenCalledWith([{ sessionId: SUBAGENT_SESSION, commandId: 'cmd_sub' }]);
    } finally {
      outputSpy.mockRestore();
      stopSpy.mockRestore();
    }
  });

  test('stops legacy shell through piClient.stopBackgroundShells and explains no paginated logs', async () => {
    const legacyStopSpy = spyOn(piClient, 'stopBackgroundShells').mockResolvedValue(undefined as never);
    try {
      await act(async () => {
        root.render(
          <I18nProvider>
            <TasksSurfaceView sessionId={ROOT_SESSION} directory={DIR} commandId="legacy_1" visible />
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
    const outputSpy = spyOn(piClient, 'backgroundCommandOutput').mockResolvedValue({} as never);
    try {
      await act(async () => {
        root.render(
          <I18nProvider>
            <TasksSurfaceView sessionId={ROOT_SESSION} directory={DIR} commandId="img_1" visible />
          </I18nProvider>,
        );
      });
      expect(host.querySelector('[data-image-task-summary="true"]')).not.toBeNull();

      await act(async () => {
        root.render(
          <I18nProvider>
            <TasksSurfaceView sessionId={ROOT_SESSION} directory={DIR} commandId="cmd_sub" visible={false} />
          </I18nProvider>,
        );
      });
      expect(outputSpy).not.toHaveBeenCalled();
    } finally {
      outputSpy.mockRestore();
    }
  });
});
