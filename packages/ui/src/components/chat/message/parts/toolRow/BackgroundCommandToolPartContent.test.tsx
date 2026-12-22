import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import type { BackgroundCommandOutputOptions, WireBackgroundCommand } from '@pialo/contracts';

import type { ToolPart } from '@/lib/pi/model';
import { piClient } from '@/lib/pi/client';
import { I18nProvider } from '@/lib/i18n';
import { ThemeSystemContext, type ThemeContextValue } from '@/contexts/theme-system-context';
import { getDefaultTheme } from '@/lib/theme/themes';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { SyncRuntimeContext, type SyncRuntime } from '@/sync/sync-runtime-context';
import { applySessionResourcesChanged, resetBackgroundShells, useBackgroundShellsStore } from '@/sync/background-shells';
import ToolPartRow from '../ToolPart';

const SESSION_ID = 'ses_1';
const COMMAND_ID = 'bg-11111111-1111-4111-8111-111111111111';
const COMMAND = 'bun run changelog:check && bun run build\nbun run type-check && bun run lint';
const START_TEXT = `Started background command ${COMMAND_ID}: ${COMMAND}`;

const exited: WireBackgroundCommand = {
  id: COMMAND_ID, command: COMMAND, status: 'exited', startedAt: 1000, endedAt: 61_000, exitCode: 0, truncated: false,
};

const startPart: ToolPart = {
  id: 'prt_1',
  sessionID: SESSION_ID,
  messageID: 'msg_1',
  type: 'tool',
  callID: 'call_1',
  tool: 'background_command',
  state: {
    status: 'completed',
    input: { action: 'start', command: COMMAND },
    output: START_TEXT,
    metadata: { commandId: COMMAND_ID },
    time: { start: 1000, end: 1100 },
  },
};

const outputPart: ToolPart = {
  ...startPart,
  id: 'prt_2',
  callID: 'call_2',
  state: {
    status: 'completed',
    input: { action: 'output', commandId: COMMAND_ID },
    output: 'FINAL_LOG',
    time: { start: 2000, end: 2100 },
  },
};

const unexpectedThemeChange = (): never => { throw new Error('Rendering must not change the theme'); };
const theme = getDefaultTheme(false);
const themeContext: ThemeContextValue = {
  currentTheme: theme,
  availableThemes: [theme],
  setTheme: unexpectedThemeChange,
  customThemesLoading: false,
  reloadCustomThemes: unexpectedThemeChange,
  importTheme: unexpectedThemeChange,
  deleteImportedTheme: unexpectedThemeChange,
  customThemeIds: [],
  isSystemPreference: false,
  setSystemPreference: unexpectedThemeChange,
  themeMode: 'light',
  setThemeMode: unexpectedThemeChange,
  lightThemeId: theme.metadata.id,
  darkThemeId: getDefaultTheme(true).metadata.id,
  activeLightThemeId: theme.metadata.id,
  activeDarkThemeId: getDefaultTheme(true).metadata.id,
  setLightThemePreference: unexpectedThemeChange,
  setDarkThemePreference: unexpectedThemeChange,
};

describe('BackgroundCommandToolPartContent', () => {
  let dom: Window;
  let root: Root;
  let container: HTMLDivElement;
  let runtime: SyncRuntime;
  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    const values = {
      window: dom,
      Window: dom.Window,
      document: dom.document,
      navigator: dom.navigator,
      localStorage: dom.localStorage,
      sessionStorage: dom.sessionStorage,
      customElements: dom.customElements,
      Node: dom.Node,
      Text: dom.Text,
      NodeList: dom.NodeList,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      SVGElement: dom.SVGElement,
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      getComputedStyle: dom.getComputedStyle.bind(dom),
      ResizeObserver: dom.ResizeObserver,
      MutationObserver: dom.MutationObserver,
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(values)) {
      savedGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const childStores = new ChildStoreManager();
    runtime = {
      childStores,
      messageLoader: new SessionMessageLoader(childStores, { sdk: piClient, runtimeKey: 'test' }),
      runtimeKey: 'test',
      sdk: piClient,
      currentDirectory: { get: () => '/repo', subscribe: () => () => undefined },
    };
    resetBackgroundShells();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    resetBackgroundShells();
    await dom.happyDOM.close();
    for (const [key, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    savedGlobals.clear();
  });

  const render = async (isExpanded: boolean, part: ToolPart = startPart): Promise<void> => {
    await act(async () => {
      root.render(
        <I18nProvider>
          <SyncRuntimeContext.Provider value={runtime}>
            <ThemeSystemContext.Provider value={themeContext}>
              <ToolPartRow
                part={part}
                isExpanded={isExpanded}
                isMobile={false}
                onToggle={() => undefined}
              />
            </ThemeSystemContext.Provider>
          </SyncRuntimeContext.Provider>
        </I18nProvider>,
      );
    });
    for (let turn = 0; turn < 6; turn += 1) await act(async () => { await Promise.resolve(); });
  };

  test('an expanded card reads the host log of a command the index does not list', async () => {
    const reads: string[] = [];
    const output = spyOn(piClient, 'backgroundCommandOutput').mockImplementation(async (_sessionId, commandId) => {
      reads.push(commandId);
      return { command: exited, output: 'FINAL_LOG\n' };
    });
    try {
      await render(false);
      expect(reads).toEqual([]);
      expect(container.textContent).toContain('Status unavailable');

      await render(true);
      expect(reads).toEqual([COMMAND_ID]);
      expect(container.textContent).toContain('FINAL_LOG');
      expect(container.textContent).toContain('Completed');
      expect(container.textContent).not.toContain('in background');
      expect(container.textContent).not.toContain(START_TEXT);
    } finally {
      output.mockRestore();
    }
  });

  test('a successful silent command has no launch receipt in its output', async () => {
    const spy = spyOn(piClient, 'backgroundCommandOutput').mockResolvedValue({ command: exited, output: '' });
    try {
      await render(true);
      expect(container.textContent).toContain('Completed');
      expect(container.textContent).toContain('No output produced');
      expect(container.textContent).not.toContain(START_TEXT);
    } finally {
      spy.mockRestore();
    }
  });

  test('an unindexed live command can be stopped and remains stopped without attributing the stop', async () => {
    const running: WireBackgroundCommand = { id: COMMAND_ID, command: COMMAND, status: 'running', startedAt: 1000, truncated: false };
    const read = spyOn(piClient, 'backgroundCommandOutput').mockResolvedValue({ command: running, output: 'LIVE' });
    let finish: (success: boolean) => void = () => {};
    const stops: string[][] = [];
    const stop = spyOn(piClient, 'stopBackgroundCommand').mockImplementation((sessionId, commandId) => {
      stops.push([sessionId, commandId]);
      return new Promise((resolve) => { finish = resolve; });
    });
    const resources = spyOn(piClient, 'sessionResources').mockResolvedValue({
      sessionId: SESSION_ID, subagents: [], backgroundCommands: [{ ...exited, status: 'stopped' }],
    });
    try {
      await render(true);
      expect(container.textContent).toContain('LIVE');
      await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Stop command"]')?.click());
      expect(stops).toEqual([[SESSION_ID, COMMAND_ID]]);
      expect(container.textContent).toContain('Stopping');
      await act(async () => { finish(true); });
      expect(container.textContent).toContain('stopped');
      expect(container.textContent).not.toContain('by you');
      expect(container.textContent).not.toContain('in background');
    } finally {
      read.mockRestore();
      stop.mockRestore();
      resources.mockRestore();
    }
  });

  test('a command no longer retained by the host leaves the running list', async () => {
    applySessionResourcesChanged(SESSION_ID, {
      sessionId: SESSION_ID, subagents: [], backgroundCommands: [{ ...exited, status: 'running' }],
    });
    const spy = spyOn(piClient, 'backgroundCommandOutput').mockRejectedValue(Object.assign(new Error('expired'), { code: 'SESSION_NOT_FOUND' }));
    try {
      await render(true);
      expect(container.textContent).toContain('Status unavailable');
      expect(useBackgroundShellsStore.getState().byId.has(COMMAND_ID)).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  test('a failed log response supersedes a stale running row', async () => {
    applySessionResourcesChanged(SESSION_ID, {
      sessionId: SESSION_ID, subagents: [], backgroundCommands: [
        { ...exited, status: 'running' }, { ...exited, id: 'other', status: 'running' },
      ],
    });
    const spy = spyOn(piClient, 'backgroundCommandOutput').mockResolvedValue({ command: { ...exited, status: 'failed', exitCode: 7 }, output: 'FAIL_LOG' });
    try {
      await render(true);
      expect(container.textContent).toContain('Failed');
      expect(container.textContent).toContain('FAIL_LOG');
      expect(container.textContent).not.toContain('in background');
      expect(container.querySelector('button[aria-label="Stop command"]') === null).toBe(true);
      expect([...useBackgroundShellsStore.getState().byId.keys()]).toEqual(['other']);
      await render(false);
      expect(container.textContent).toContain('Failed');
    } finally {
      spy.mockRestore();
    }
  });

  test('a start row shows the first line of its command collapsed and the whole command expanded, without the key-value input', async () => {
    spyOn(piClient, 'backgroundCommandOutput').mockImplementation(async () => ({ command: exited, output: 'FINAL_LOG' }));

    await render(false);
    const collapsed = container.textContent ?? '';
    expect(collapsed).toContain('bun run changelog:check && bun run build');
    expect(collapsed).not.toContain('bun run type-check && bun run lint');

    await render(true);
    const expanded = container.textContent ?? '';
    expect(expanded).toContain(COMMAND);
    expect(expanded).not.toContain('Action:');
  });

  test('an output row keeps its saved snapshot without polling live output and takes command metadata from snapshots', async () => {
    const running: WireBackgroundCommand = { id: COMMAND_ID, command: COMMAND, status: 'running', startedAt: 1000, truncated: false };
    const listCommands = (commands: WireBackgroundCommand[]) => act(async () => {
      applySessionResourcesChanged(SESSION_ID, { sessionId: SESSION_ID, subagents: [], backgroundCommands: commands });
    });
    const reads: string[] = [];
    const outputSpy = spyOn(piClient, 'backgroundCommandOutput').mockImplementation(async (_sessionId, id) => {
      reads.push(id);
      return { command: { ...exited, status: 'failed', exitCode: 1 }, output: 'LIVE_OVERWRITE' };
    });
    try {
      await listCommands([running]);
      await render(false, outputPart);
      expect(container.textContent).toContain('bun run changelog:check && bun run build');
      expect(container.textContent).not.toContain('Command id');

      await listCommands([{ ...exited, status: 'failed', exitCode: 1 }]);
      await render(true, outputPart);
      const expanded = container.textContent ?? '';
      expect(reads).toEqual([]);
      expect(expanded).toContain(COMMAND);
      expect(expanded).toContain('FINAL_LOG');
      expect(expanded).not.toContain('LIVE_OVERWRITE');
      expect(expanded).not.toContain('Action:');
      expect(expanded).not.toContain('Command id');
    } finally {
      outputSpy.mockRestore();
    }
  });

  test('a start row with earlier pages shows range controls, loads earlier lines, and jumps back to latest', async () => {
    const calls: Array<BackgroundCommandOutputOptions | undefined> = [];
    const outputSpy = spyOn(piClient, 'backgroundCommandOutput').mockImplementation(async (_sessionId, _id, options) => {
      calls.push(options);
      if (options?.beforeLine === 201) {
        return {
          command: { ...exited, truncated: true },
          output: 'LINE_1\nLINE_200',
          page: {
            startLine: 1,
            endLine: 200,
            totalLines: 400,
            totalBytes: 8_000,
            hasMoreBefore: false,
            hasMoreAfter: true,
            truncated: true,
            unchanged: false,
          },
        };
      }
      return {
        command: { ...exited, truncated: true },
        output: 'LINE_201\nLINE_400',
        page: {
          startLine: 201,
          endLine: 400,
          totalLines: 400,
          totalBytes: 8_000,
          hasMoreBefore: true,
          hasMoreAfter: false,
          truncated: true,
          unchanged: false,
        },
      };
    });
    try {
      await render(true, startPart);
      expect(container.textContent).toContain('Lines 201-400 of 400');
      expect(container.textContent).toContain('Load earlier logs');
      const loadBtn = [...container.querySelectorAll('button')].find((btn) => btn.textContent?.includes('Load earlier logs'));
      await act(async () => loadBtn?.click());
      for (let turn = 0; turn < 6; turn += 1) await act(async () => { await Promise.resolve(); });
      expect(container.textContent).toContain('LINE_1');
      expect(container.textContent).toContain('LINE_400');
      expect(container.textContent).toContain('Lines 1-400 of 400');
      expect(container.textContent).toContain('Jump to latest');
      const jumpBtn = [...container.querySelectorAll('button')].find((btn) => btn.textContent?.includes('Jump to latest'));
      await act(async () => jumpBtn?.click());
      for (let turn = 0; turn < 6; turn += 1) await act(async () => { await Promise.resolve(); });
      expect(container.textContent).toContain('Lines 201-400 of 400');
      expect(calls[0]).toEqual({ limit: 200, maxBytes: 16_384 });
      expect(calls[1]).toEqual({ beforeLine: 201, limit: 200, maxBytes: 16_384 });
    } finally {
      outputSpy.mockRestore();
    }
  });
});
