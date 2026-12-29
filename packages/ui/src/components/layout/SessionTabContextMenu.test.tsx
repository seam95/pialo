import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import type { Session } from '@/lib/pi/model';
import type { SessionMenuSlots } from '@/components/session/sidebar/sessions/sessionMenuSlots';

const browser = new Window({ url: 'http://localhost' });
const descriptors = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window: browser,
  document: browser.document,
  Event: browser.Event,
  CustomEvent: browser.CustomEvent,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true });
}

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { useI18nStore } = await import('@/lib/i18n/store');
const { ChildStoreManager } = await import('@/sync/child-store');
const { SessionMessageLoader } = await import('@/sync/session-message-loader');
const { SyncRuntimeContext } = await import('@/sync/sync-runtime-context');
const { useGlobalSessionsStore } = await import('@/stores/useGlobalSessionsStore');
const { GLOBAL_SESSION_TAB_SCOPE, useSessionTabsStore } = await import('@/stores/useSessionTabsStore');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { useGlobalSessionStatusStore } = await import('@/sync/global-session-status');
const { useGlobalBlockingRequestsStore } = await import('@/sync/global-blocking-requests');
const { SessionTabContextMenu } = await import('./SessionTabContextMenu');

const initialSessions = useGlobalSessionsStore.getState();
const initialTabs = useSessionTabsStore.getState();
const initialUI = useSessionUIStore.getState();
const initialStatus = useGlobalSessionStatusStore.getState();
const initialBlocking = useGlobalBlockingRequestsStore.getState();

const Passthrough = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
const slots: SessionMenuSlots = {
  Item: ({ children, disabled, onClick }: { children?: React.ReactNode; disabled?: boolean; onClick?: () => void }) => (
    <button type="button" disabled={disabled} onClick={onClick}>{children}</button>
  ),
  Separator: () => <hr />,
  Sub: Passthrough,
  SubTrigger: ({ children }: { children?: React.ReactNode }) => <div data-sub-trigger>{children}</div>,
  SubContent: ({ children }: { children?: React.ReactNode }) => <div data-sub-content>{children}</div>,
};

const makeSession = (id: string, overrides: Partial<Session> = {}): Session => ({
  id,
  title: id,
  directory: '/workspace',
  projectID: 'project',
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  ...overrides,
});

let root: Root;
let childStores: InstanceType<typeof ChildStoreManager>;
const noop = () => undefined;

beforeEach(() => {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  childStores = new ChildStoreManager();
});

afterEach(async () => {
  await act(async () => root.unmount());
  await act(async () => { await useI18nStore.getState().setLocale('en'); });
  useGlobalSessionsStore.setState(initialSessions);
  useSessionTabsStore.setState(initialTabs);
  useSessionUIStore.setState(initialUI);
  useGlobalSessionStatusStore.setState(initialStatus);
  useGlobalBlockingRequestsStore.setState(initialBlocking);
  document.body.replaceChildren();
});

afterAll(async () => {
  await browser.happyDOM.close();
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const renderTabMenu = async (options: {
  sessions: Session[];
  tabIds: string[];
  targetId: string;
  currentId?: string;
  locale?: 'en' | 'ar';
  activeSessionIds?: ReadonlySet<string>;
}) => {
  const { sessions, tabIds, targetId, currentId = targetId, locale = 'en', activeSessionIds = new Set() } = options;
  useGlobalSessionsStore.setState({
    activeSessions: sessions,
    entityById: new Map(sessions.map((session) => [session.id, session])),
  });
  useSessionTabsStore.setState({
    tabIds,
    previewTabId: null,
    closedTabs: [],
    scope: GLOBAL_SESSION_TAB_SCOPE,
    sets: {},
  });
  useSessionUIStore.setState({
    currentSessionId: currentId,
    setCurrentSession: (id) => useSessionUIStore.setState({ currentSessionId: id }),
    openNewSessionDraft: () => useSessionUIStore.setState({ currentSessionId: null }),
  });
  useGlobalSessionStatusStore.setState({ activeSessionIds });

  const target = sessions.find((session) => session.id === targetId);
  if (!target) throw new Error(`Missing target ${targetId}`);

  await act(async () => {
    await useI18nStore.getState().setLocale(locale);
  });
  await act(async () => root.render(
    <I18nProvider>
      <SyncRuntimeContext.Provider value={{
        childStores,
        messageLoader: new SessionMessageLoader(childStores, {
          sdk: { getSessionMessages: async () => ({ items: [], cursor: {} }) },
          runtimeKey: 'test',
        }),
        runtimeKey: 'test',
        sdk: {},
        currentDirectory: { get: () => '/workspace', subscribe: () => () => undefined },
      }}>
        <SessionTabContextMenu
          session={target}
          visibleTabIds={tabIds}
          tabIndex={tabIds.indexOf(targetId)}
          isActive={targetId === currentId}
          open
          slots={slots}
          onCloseOtherTabs={noop}
          onRename={noop}
          onExport={noop}
          onArchive={noop}
          onDelete={noop}
        />
      </SyncRuntimeContext.Provider>
    </I18nProvider>,
  ));
};

const findButtonByPrefix = (prefix: string): HTMLButtonElement => {
  const button = [...document.querySelectorAll('button')].find((entry) => entry.textContent?.startsWith(prefix));
  if (!button) throw new Error(`Missing button starting with "${prefix}"`);
  return button;
};

test('groups tab actions cleanly and moves secondary session actions into More session actions submenu', async () => {
  await renderTabMenu({
    sessions: [makeSession('a')],
    tabIds: ['a'],
    targetId: 'a',
    activeSessionIds: new Set(['a']),
  });

  const subTrigger = document.querySelector('[data-sub-trigger]');
  expect(subTrigger?.textContent).toContain('More session actions');

  expect(findButtonByPrefix('Close finished tabs').disabled).toBe(true);
  expect(findButtonByPrefix('Close other tabs').disabled).toBe(true);
  expect(findButtonByPrefix('Close tabs to the left').disabled).toBe(true);
  expect(findButtonByPrefix('Close tabs to the right').disabled).toBe(true);
  expect(findButtonByPrefix('Close all tabs').disabled).toBe(false);
  expect(findButtonByPrefix('Reopen closed tab').disabled).toBe(true);

  const subContentText = document.querySelector('[data-sub-content]')?.textContent ?? '';
  expect(subContentText).toContain('Export Markdown');
  expect(subContentText).toContain('Copy session ID');
  expect(subContentText).toContain('Archive');
  expect(subContentText).toContain('Delete');
  expect(subContentText).not.toContain('Open in side panel');
  expect(subContentText).not.toContain('Rename');
});

test('closes finished tabs recomputing live status at click time', async () => {
  await renderTabMenu({
    sessions: [makeSession('a'), makeSession('b'), makeSession('c')],
    tabIds: ['a', 'b', 'c'],
    targetId: 'a',
    activeSessionIds: new Set(['c']),
  });

  const closeFinished = findButtonByPrefix('Close finished tabs');
  expect(closeFinished.disabled).toBe(false);

  await act(async () => {
    useGlobalSessionStatusStore.setState({ activeSessionIds: new Set(['b', 'c']) });
  });
  await act(async () => closeFinished.click());
  expect(useSessionTabsStore.getState().tabIds).toEqual(['b', 'c']);
  expect(useSessionUIStore.getState().currentSessionId).toBe('b');
});

test('mirrors left and right tab closing in RTL', async () => {
  await renderTabMenu({
    sessions: [makeSession('a'), makeSession('b'), makeSession('c')],
    tabIds: ['a', 'b', 'c'],
    targetId: 'b',
    locale: 'ar',
  });

  const closeLeft = findButtonByPrefix('إغلاق علامات التبويب إلى اليسار');
  await act(async () => closeLeft.click());
  expect(useSessionTabsStore.getState().tabIds).toEqual(['a', 'b']);
  const closeRight = findButtonByPrefix('إغلاق علامات التبويب إلى اليمين');
  await act(async () => closeRight.click());
  expect(useSessionTabsStore.getState().tabIds).toEqual(['b']);
});

test('updates Close finished tabs disabled state when a child store is created while the menu is open', async () => {
  await renderTabMenu({
    sessions: [makeSession('a', { directory: '/late-repo' })],
    tabIds: ['a'],
    targetId: 'a',
  });

  expect(findButtonByPrefix('Close finished tabs').disabled).toBe(false);

  await act(async () => {
    const store = childStores.ensureChild('/late-repo', { bootstrap: false });
    store.setState({
      permission: {
        a: [{ id: 'p1', sessionID: 'a', action: 'bash', resources: [] }],
      },
    });
  });

  expect(findButtonByPrefix('Close finished tabs').disabled).toBe(true);
});
