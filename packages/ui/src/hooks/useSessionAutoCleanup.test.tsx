import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';

const globals = new Map<string, PropertyDescriptor | undefined>();
let dom: Window;
let root: Root;
let useSessionAutoCleanup: typeof import('./useSessionAutoCleanup')['useSessionAutoCleanup'];
let retention: typeof import('@/sync/session-retention');
let sessionsStore: typeof import('@/stores/useGlobalSessionsStore');

const globalsToInstall = ['window', 'document', 'navigator', 'Node', 'Element', 'HTMLElement', 'Event', 'CustomEvent', 'KeyboardEvent', 'IS_REACT_ACT_ENVIRONMENT'] as const;

beforeEach(async () => {
  dom = new Window({ url: 'http://localhost' });
  const values = {
    window: dom, document: dom.document, navigator: dom.navigator,
    Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement,
    Event: dom.Event, CustomEvent: dom.CustomEvent, KeyboardEvent: dom.KeyboardEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const name of globalsToInstall) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: values[name] });
  }
  useSessionAutoCleanup = (await import('./useSessionAutoCleanup')).useSessionAutoCleanup;
  retention = await import('@/sync/session-retention');
  sessionsStore = await import('@/stores/useGlobalSessionsStore');
  const { useUIStore } = await import('@/stores/useUIStore');
  const { useSessionUIStore } = await import('@/sync/session-ui-store');
  useUIStore.setState({
    autoDeleteEnabled: true,
    autoDeleteAfterDays: 30,
    autoDeleteLastRunAt: Date.now() - 2 * retention.RETENTION_INTERVAL_MS,
  });
  useSessionUIStore.setState({ isLoading: false, currentSessionId: null });
  sessionsStore.useGlobalSessionsStore.setState({ status: 'ready' });
  (await import('@/sync/session-retention')).useSessionRetentionRunStore.setState({ isRunning: false });
  const host = document.createElement('div');
  document.body.append(host);
  const { createRoot } = await import('react-dom/client');
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  mock.restore();
  for (const name of globalsToInstall) {
    const descriptor = globals.get(name);
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  globals.clear();
  await dom.happyDOM.abort();
  dom.close();
});

const CleanupHost = () => {
  useSessionAutoCleanup();
  return null;
};

const flush = async () => {
  await act(async () => { await Promise.resolve(); });
};

const pressAKey = async () => {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
  });
  await flush();
};

test('starts a cleanup at startup, then only after a day and a real interaction', async () => {
  const load = spyOn(sessionsStore, 'ensureGlobalSessionsLoaded').mockResolvedValue({ activeSessions: [], archivedSessions: [] });
  const cleanup = spyOn(retention, 'runSessionRetentionCleanup').mockResolvedValue({ completedIds: [], failedIds: [] });
  const { useUIStore } = await import('@/stores/useUIStore');

  await act(async () => root.render(React.createElement(CleanupHost)));
  await flush();
  expect(cleanup).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalled();

  await flush();
  expect(cleanup).toHaveBeenCalledTimes(1);

  useUIStore.setState({ autoDeleteLastRunAt: Date.now() });
  await pressAKey();
  expect(cleanup).toHaveBeenCalledTimes(1);

  useUIStore.setState({ autoDeleteLastRunAt: Date.now() - 2 * retention.RETENTION_INTERVAL_MS });
  await pressAKey();
  expect(cleanup).toHaveBeenCalledTimes(2);

  useUIStore.setState({ autoDeleteLastRunAt: Date.now() - 2 * retention.RETENTION_INTERVAL_MS });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  await pressAKey();
  expect(cleanup).toHaveBeenCalledTimes(2);
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

test('a disabled setting never runs the cleanup', async () => {
  const { useUIStore } = await import('@/stores/useUIStore');
  useUIStore.setState({ autoDeleteEnabled: false });
  const cleanup = spyOn(retention, 'runSessionRetentionCleanup').mockResolvedValue({ completedIds: [], failedIds: [] });
  spyOn(sessionsStore, 'ensureGlobalSessionsLoaded').mockResolvedValue({ activeSessions: [], archivedSessions: [] });

  await act(async () => root.render(React.createElement(CleanupHost)));
  await flush();
  await pressAKey();
  expect(cleanup).not.toHaveBeenCalled();
});

test('retries a failed cleanup after the retry window instead of staying stuck', async () => {
  spyOn(sessionsStore, 'ensureGlobalSessionsLoaded').mockResolvedValue({ activeSessions: [], archivedSessions: [] });
  const cleanup = spyOn(retention, 'runSessionRetentionCleanup')
    .mockRejectedValueOnce(new Error('transient'))
    .mockResolvedValueOnce({ completedIds: [], failedIds: [] });
  const { useUIStore } = await import('@/stores/useUIStore');
  const nowSpy = spyOn(Date, 'now');
  let clock = 10_000_000;
  nowSpy.mockImplementation(() => clock);
  useUIStore.setState({ autoDeleteLastRunAt: clock - 2 * retention.RETENTION_INTERVAL_MS });

  await act(async () => root.render(React.createElement(CleanupHost)));
  await flush();
  expect(cleanup).toHaveBeenCalledTimes(1);

  await pressAKey();
  expect(cleanup).toHaveBeenCalledTimes(1);

  clock += retention.RETENTION_INTERVAL_MS;
  await pressAKey();
  expect(cleanup).toHaveBeenCalledTimes(2);
});
