import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { SessionContextRequestSnapshot } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { PiWsError } from '@/lib/pi/ws-client';
import { useSessionContextRequest } from './useSessionContextRequest';

const DIRECTORY = '/repo/app';
const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'Element',
  'Node',
  'Event',
  'CustomEvent',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

const snapshotOf = (stepId: string): SessionContextRequestSnapshot => ({
  model: 'anthropic/claude-sonnet-4-6',
  contextWindow: 200_000,
  selectedStepId: stepId,
  totalTokens: 1_000,
  compacted: false,
  truncated: false,
  steps: [],
  toolSchemas: {},
  items: [],
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

let host: HTMLDivElement;
let root: Root | null;
let dom: Window;
let globals: Map<string, PropertyDescriptor | undefined>;
let spies: Array<{ mockRestore: () => void }>;
let statusHandlers: Array<(status: string) => void>;

type ProbeProps = {
  sessionId: string | null;
  directory: string | null;
  enabled: boolean;
  stepId: string | null;
  onStepReset: () => void;
};

const Probe: React.FC<ProbeProps> = ({ sessionId, directory, enabled, stepId, onStepReset }) => {
  const { snapshot, loading, error } = useSessionContextRequest(sessionId, directory, {
    enabled,
    stepId,
    onStepReset,
  });
  if (loading) return <span>loading</span>;
  if (error) return <span>{`error:${error}`}</span>;
  if (snapshot) return <span>{`ok:${snapshot.selectedStepId}`}</span>;
  return <span>idle</span>;
};

const render = async (props: ProbeProps): Promise<void> => {
  if (!root) {
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);
  }
  await act(async () => {
    root?.render(<Probe {...props} />);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

beforeEach(async () => {
  dom = new Window({ url: 'http://context-request.test' });
  globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const values = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    Event: dom.Event,
    CustomEvent: dom.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const name of GLOBAL_NAMES) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: values[name] });
  }
  host = document.createElement('div');
  document.body.append(host);
  root = null;
  statusHandlers = [];
  spies = [
    spyOn(piClient, 'subscribeStatus').mockImplementation((handler) => {
      statusHandlers.push(handler as (status: string) => void);
      return () => {
        statusHandlers = statusHandlers.filter((candidate) => candidate !== handler);
      };
    }),
    spyOn(piClient, 'subscribePushes').mockImplementation(() => () => undefined),
  ];
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  for (const spy of spies) spy.mockRestore();
  await dom.happyDOM.close();
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  host.remove();
});

describe('useSessionContextRequest', () => {
  test('never requests while the request view is hidden', async () => {
    const getRequest = spyOn(piClient, 'getSessionContextRequest').mockResolvedValue(snapshotOf('current'));
    spies.push(getRequest);

    await render({ sessionId: 'session-1', directory: DIRECTORY, enabled: false, stepId: 'current', onStepReset: () => undefined });

    expect(host.textContent).toBe('idle');
    expect(getRequest).not.toHaveBeenCalled();
  });

  test('requests the scoped snapshot and drops a response after the session switched', async () => {
    const first = deferred<SessionContextRequestSnapshot>();
    const second = deferred<SessionContextRequestSnapshot>();
    const getRequest = spyOn(piClient, 'getSessionContextRequest').mockImplementation((scope) => (
      scope.sessionId === 'session-1' ? first.promise : second.promise
    ));
    spies.push(getRequest);

    await render({ sessionId: 'session-1', directory: DIRECTORY, enabled: true, stepId: 'current', onStepReset: () => undefined });
    expect(getRequest.mock.calls[0]?.[0]).toEqual({ directory: DIRECTORY, sessionId: 'session-1' });

    await render({ sessionId: 'session-2', directory: DIRECTORY, enabled: true, stepId: 'current', onStepReset: () => undefined });
    await act(async () => {
      first.resolve(snapshotOf('current'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.textContent).toBe('loading');

    await act(async () => {
      second.resolve(snapshotOf('current'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.textContent).toBe('ok:current');
  });

  test('refetches the snapshot after the host reconnects', async () => {
    const getRequest = spyOn(piClient, 'getSessionContextRequest').mockResolvedValue(snapshotOf('current'));
    spies.push(getRequest);

    await render({ sessionId: 'session-1', directory: DIRECTORY, enabled: true, stepId: 'current', onStepReset: () => undefined });
    expect(getRequest).toHaveBeenCalledTimes(1);

    await act(async () => {
      statusHandlers.forEach((handler) => handler('open'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getRequest).toHaveBeenCalledTimes(2);
  });

  test('sends a historical step id and recovers once when the entry is gone', async () => {
    const onStepReset = spyOn({ reset: () => undefined }, 'reset');
    const getRequest = spyOn(piClient, 'getSessionContextRequest').mockRejectedValue(
      new PiWsError('session.contextRequest', 'Unknown context request step', 'ENTRY_NOT_FOUND'),
    );
    spies.push(getRequest);

    await render({ sessionId: 'session-1', directory: DIRECTORY, enabled: true, stepId: 'entry-9', onStepReset });
    expect(getRequest.mock.calls[0]?.[0]).toEqual({ directory: DIRECTORY, sessionId: 'session-1', stepId: 'entry-9' });
    expect(onStepReset).toHaveBeenCalledTimes(1);
    expect(host.textContent?.startsWith('error:')).toBe(true);
  });

  test('keeps the error for the current snapshot instead of resetting in a loop', async () => {
    const onStepReset = spyOn({ reset: () => undefined }, 'reset');
    const getRequest = spyOn(piClient, 'getSessionContextRequest').mockRejectedValue(
      new PiWsError('session.contextRequest', 'Unknown context request step', 'ENTRY_NOT_FOUND'),
    );
    spies.push(getRequest);

    await render({ sessionId: 'session-1', directory: DIRECTORY, enabled: true, stepId: 'current', onStepReset });
    expect(onStepReset).not.toHaveBeenCalled();
    expect(getRequest).toHaveBeenCalledTimes(1);
    expect(host.textContent?.startsWith('error:')).toBe(true);
  });
});
