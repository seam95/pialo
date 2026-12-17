import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import type { Session } from '@/lib/pi/model';
import type { SyncEvent } from '@/lib/pi/events';
import type { SessionResourcesSnapshot, WireBackgroundCommand } from '@pialo/contracts';
import { I18nProvider } from '@/lib/i18n';
import { formatMessage, useI18nStore } from '@/lib/i18n/store';
import { piClient } from '@/lib/pi/client';
import { getBackgroundNetworkState, runBackgroundNetworkTask } from '@/lib/background-network';
import { toast } from '@/components/ui';
import { resetBackgroundShells, applyBackgroundShellEvents, applySessionResourcesChanged } from '@/sync/background-shells';
import { resetBackgroundImages, replaceImageJobs } from '@/sync/background-images';
import { resetBackgroundCommandStopping } from '@/sync/background-command-actions';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useUIStore } from '@/stores/useUIStore';
import { PresenceContext } from './presenceContext';
import { WorkStatusBackgroundCommandsSection } from './WorkStatusBackgroundCommandsSection';

const ROOT = 'ses_root';
const CHILD = 'ses_child';

const command = (id: string, text: string): WireBackgroundCommand => ({
  id,
  command: text,
  status: 'running',
  startedAt: 1000,
  truncated: false,
  directory: '/repo',
});

const resources = (sessionId: string, backgroundCommands: WireBackgroundCommand[]): SessionResourcesSnapshot => ({
  sessionId,
  subagents: [],
  backgroundCommands,
});

const childSession = {
  id: CHILD,
  parentID: ROOT,
  projectID: 'proj',
  directory: '/repo',
  title: 'child',
  cost: 0,
  tokens: { input: 0, output: 0 },
  time: { created: 1, updated: 1 },
} satisfies Session;

const must = <T,>(value: T | undefined): T => {
  if (value === undefined) throw new Error('The element is missing');
  return value;
};

describe('WorkStatusBackgroundCommandsSection', () => {
  let dom: Window;
  let root: Root;
  let host: HTMLDivElement;
  let restoreGlobals: () => void;
  let previousExpanded: ReturnType<typeof useUIStore.getState>['workStatusExpandedSections'];
  let reports: Array<[string, boolean]>;
  let stopCalls: Array<[string, string]>;
  let stopImpl: (sessionId: string, commandId: string) => Promise<boolean>;
  let stopShellsImpl: () => Promise<void>;
  let stopSpy: ReturnType<typeof spyOn>;
  let stopShellsSpy: ReturnType<typeof spyOn>;
  let shellsRequests: unknown[][];
  let resourcesSpy: ReturnType<typeof spyOn>;
  let toastSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost' });
    const globals = {
      window: dom,
      document: dom.document,
      localStorage: dom.localStorage,
      sessionStorage: dom.sessionStorage,
      navigator: dom.navigator,
      Node: dom.Node,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      MouseEvent: dom.MouseEvent,
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      KeyboardEvent: dom.KeyboardEvent,
      DOMRect: dom.DOMRect,
      MutationObserver: dom.MutationObserver,
      ResizeObserver: dom.ResizeObserver,
      getComputedStyle: dom.getComputedStyle.bind(dom),
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    const previous = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
    for (const [name, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    restoreGlobals = () => {
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    };
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    previousExpanded = useUIStore.getState().workStatusExpandedSections;
    useUIStore.setState({ workStatusExpandedSections: {} });
    reports = [];
    resetBackgroundShells();
    resetBackgroundImages();
    resetBackgroundCommandStopping();
    useGlobalSessionsStore.getState().upsertSessions([childSession]);
    stopCalls = [];
    stopImpl = async () => true;
    stopShellsImpl = async () => {};
    shellsRequests = [];
    stopSpy = spyOn(piClient, 'stopBackgroundCommand').mockImplementation(async (sessionId, commandId) => {
      stopCalls.push([sessionId, commandId]);
      return stopImpl(sessionId, commandId);
    });
    stopShellsSpy = spyOn(piClient, 'stopBackgroundShells').mockImplementation(async (...args) => {
      shellsRequests.push(args);
      await stopShellsImpl();
    });
    resourcesSpy = spyOn(piClient, 'sessionResources').mockImplementation(async (sessionId) => resources(sessionId, []));
    toastSpy = spyOn(toast, 'error').mockImplementation(() => '');
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await act(async () => useUIStore.setState({ workStatusExpandedSections: previousExpanded }));
    stopSpy.mockRestore();
    stopShellsSpy.mockRestore();
    resourcesSpy.mockRestore();
    toastSpy.mockRestore();
    resetBackgroundShells();
    resetBackgroundImages();
    resetBackgroundCommandStopping();
    useGlobalSessionsStore.getState().resetForRuntimeSwitch();
    host.remove();
    restoreGlobals();
  });

  const render = async (): Promise<void> => {
    await act(async () => {
      root.render(
        <I18nProvider>
          <PresenceContext.Provider value={(id, present) => { reports.push([id, present]); }}>
            <WorkStatusBackgroundCommandsSection sessionId={ROOT} directory="/repo" />
          </PresenceContext.Provider>
        </I18nProvider>,
      );
    });
  };

  const flush = async (): Promise<void> => {
    for (let index = 0; index < 12; index += 1) await Promise.resolve();
  };

  const click = async (button: HTMLButtonElement): Promise<void> => {
    await act(async () => {
      button.click();
      await flush();
    });
  };

  const buttons = (): HTMLButtonElement[] => Array.from(host.querySelectorAll('button'));
  const stopAllLabel = (): string => formatMessage(useI18nStore.getState().dictionary, 'chat.backgroundShells.stopAll');
  const rowStop = (text: string): HTMLButtonElement | undefined => (
    buttons().find((button) => button.getAttribute('aria-label')?.includes(text))
  );
  const stopAll = (): HTMLButtonElement | undefined => (
    buttons().find((button) => button.textContent?.trim() === stopAllLabel())
  );
  const subagentLabel = (): string => formatMessage(useI18nStore.getState().dictionary, 'chat.backgroundShells.subagent');

  const startLegacyShellInBackground = (shellID: string, text: string): void => {
    const shell = { id: shellID, sessionID: ROOT, command: text, file: `/tmp/${shellID}.out`, startedAt: 1000 };
    const events: SyncEvent[] = [
      { type: 'shell.started', properties: { shell } },
      {
        type: 'message.tool.transition',
        properties: {
          sessionID: ROOT,
          messageID: `msg_${shellID}`,
          partID: `call_${shellID}`,
          transition: { kind: 'success', output: '', metadata: { status: 'running', shellID }, executed: true, end: 2000 },
        },
      },
    ];
    applyBackgroundShellEvents('/repo', events);
  };

  test('renders nothing and reports no presence without commands', async () => {
    await render();
    expect(host.querySelector('section')).toBeNull();
    expect(reports.at(-1)).toEqual(['backgroundCommands', false]);
  });

  test('lists a command with its count and reports presence', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    await render();
    expect(host.textContent).toContain('sleep 60');
    expect(host.textContent).toContain('Background commands');
    expect(reports.at(-1)).toEqual(['backgroundCommands', true]);
    expect(host.querySelector('time')?.getAttribute('datetime')).toBe(new Date(1000).toISOString());
    expect(stopAll()).toBeUndefined();
  });

  test('stopping one command sends the request for its own session', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    await render();
    await click(must(rowStop('sleep 60')));
    expect(stopCalls).toEqual([[ROOT, 'bg_root']]);
  });

  test('stop all sends one request per command, including a subagent session', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    applySessionResourcesChanged(CHILD, resources(CHILD, [command('bg_child', 'sleep 30')]), '/repo');
    await render();
    const marks = (host.textContent ?? '').split(subagentLabel()).length - 1;
    expect(host.textContent).toContain(childSession.title);
    expect(marks).toBe(1);
    await click(must(stopAll()));
    expect(stopCalls.sort((left, right) => (left[0] ?? '').localeCompare(right[0] ?? ''))).toEqual([
      [CHILD, 'bg_child'],
      [ROOT, 'bg_root'],
    ]);
  });

  test('a collapsed stop all leaves an independent subsession and its descendants alone', async () => {
    useGlobalSessionsStore.getState().upsertSessions([
      { ...childSession, id: 'independent', kind: 'subsession' },
      { ...childSession, id: 'nested', parentID: 'independent' },
    ]);
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('first', 'build'), command('second', 'test')]));
    for (const id of ['independent', 'nested']) {
      applySessionResourcesChanged(id, resources(id, [command(id, 'serve')]));
    }
    await render();
    expect(host.textContent).not.toContain('serve');
    await click(must(host.querySelector<HTMLButtonElement>('button[aria-expanded]') ?? undefined));
    await click(must(stopAll()));
    expect(stopCalls).toEqual([[ROOT, 'first'], [ROOT, 'second']]);
    expect(resourcesSpy).toHaveBeenCalledTimes(1);
  });

  test('a stop goes ahead of queued recovery reads and reports a lost connection', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]));
    await render();
    const order: string[] = [];
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const busy = Array.from({ length: getBackgroundNetworkState().limit }, () => runBackgroundNetworkTask(() => gate));
    const queued = runBackgroundNetworkTask(async () => { order.push('restore'); });
    stopImpl = async () => {
      order.push('stop');
      throw Object.assign(new Error('offline'), { code: 'DISCONNECTED' });
    };
    try {
      await click(must(rowStop('sleep 60')));
      expect(host.textContent).toContain('Stopping');
    } finally {
      await act(async () => {
        release();
        await Promise.all([...busy, queued]);
        await flush();
      });
    }
    expect(order).toEqual(['stop', 'restore']);
    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(must(rowStop('sleep 60')).disabled).toBe(false);
  });

  test('one failed stop keeps the other request and reports it once', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    applySessionResourcesChanged(CHILD, resources(CHILD, [command('bg_child', 'sleep 30')]), '/repo');
    stopImpl = async (_sessionId, commandId) => {
      if (commandId === 'bg_child') throw new Error('offline');
      return true;
    };
    await render();
    await click(must(stopAll()));
    expect(stopCalls).toHaveLength(2);
    expect(toastSpy).toHaveBeenCalledTimes(1);
  });

  test('a host answer of false keeps the command until the reread ends it', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    stopImpl = async () => false;
    await render();
    await click(must(rowStop('sleep 60')));
    expect(stopCalls).toEqual([[ROOT, 'bg_root']]);
    expect(toastSpy).not.toHaveBeenCalled();
  });

  test('a failed request restores the button for a second try', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    stopImpl = async () => { throw new Error('offline'); };
    await render();
    await click(must(rowStop('sleep 60')));
    expect(toastSpy).toHaveBeenCalledTimes(1);
    stopImpl = async () => true;
    await click(must(rowStop('sleep 60')));
    expect(stopCalls).toHaveLength(2);
  });

  test('a host change clears the rows and the section', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    await render();
    expect(rowStop('sleep 60')).toBeDefined();
    await act(async () => {
      resetBackgroundShells();
    });
    expect(rowStop('sleep 60')).toBeUndefined();
    expect(host.querySelector('section')).toBeNull();
    expect(reports.at(-1)).toEqual(['backgroundCommands', false]);
  });

  test('a stop the host change ends reports no error and leaves the button usable', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    let rejectStop: (error: Error) => void = () => {};
    stopImpl = () => new Promise<boolean>((_resolve, reject) => { rejectStop = reject; });
    await render();
    await click(must(rowStop('sleep 60')));
    expect(stopCalls).toEqual([[ROOT, 'bg_root']]);
    expect(must(rowStop('sleep 60')).disabled).toBe(true);
    await act(async () => {
      resetBackgroundShells();
      rejectStop(Object.assign(new Error('The host changed while the request was pending.'), { code: 'HOST_CHANGED' }));
      await flush();
    });
    expect(toastSpy).not.toHaveBeenCalled();
    await act(async () => {
      applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
      await flush();
    });
    expect(must(rowStop('sleep 60')).disabled).toBe(false);
  });

  test('a collapsed section keeps its heading and count without the rows', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    await act(async () => useUIStore.setState({ workStatusExpandedSections: { backgroundCommands: false } }));
    await render();
    expect(host.textContent).not.toContain('sleep 60');
    expect(host.textContent).toContain('Background commands');
    expect(host.textContent).toContain('1');
    expect(rowStop('sleep 60')).toBeUndefined();
  });

  test('a legacy shell stops through the host with the panel directory, and a failed request restores the button', async () => {
    startLegacyShellInBackground('sh_legacy', 'run legacy');
    stopShellsImpl = async () => { throw new Error('offline'); };
    await render();
    await click(must(rowStop('run legacy')));
    expect(shellsRequests).toEqual([[{
      sessionID: ROOT,
      sessionDirectory: '/repo',
      shells: [{ shellID: 'sh_legacy', shellDirectory: '/repo', command: 'run legacy' }],
    }]]);
    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(must(rowStop('run legacy')).disabled).toBe(false);
  });

  test('an image job lists without a stop button and without stop all', async () => {
    replaceImageJobs([{ id: 'img_1', sessionID: ROOT, path: '/repo/out/logo.png', model: 'gpt-image', startedAt: Date.now() }], 0);
    await render();
    expect(host.textContent).toContain(formatMessage(useI18nStore.getState().dictionary, 'chat.backgroundImages.generating'));
    expect(host.textContent).toContain('logo.png');
    expect(reports.at(-1)).toEqual(['backgroundCommands', true]);
    expect(rowStop('logo.png')).toBeUndefined();
    expect(stopAll()).toBeUndefined();
  });
});
