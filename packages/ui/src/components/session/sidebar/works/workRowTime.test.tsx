import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';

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
  InputEvent: browser.InputEvent,
  KeyboardEvent: browser.KeyboardEvent,
  ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true });
}

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { TooltipProvider } = await import('@/components/ui/tooltip');
const { useGlobalSessionsStore } = await import('@/stores/useGlobalSessionsStore');
const { useSessionDisplayStore } = await import('@/stores/useSessionDisplayStore');
const { WorktreeWorkRow } = await import('./WorktreeWorkRow');
const { SessionDraftRow } = await import('./SessionDraftRow');

import type { Session } from '@/lib/pi/model';
import type { SessionDraft } from '@/stores/useSessionDraftsStore';
import type { SessionGroup } from '../types';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

let host: HTMLDivElement;
let root: Root;

const render = (node: React.ReactNode) => act(async () => root.render(<I18nProvider><TooltipProvider>{node}</TooltipProvider></I18nProvider>));

const makeSession = (id: string, updatedAt: number, options?: { unread?: boolean; durationMs?: number }): Session => {
  const base: Session = {
    id,
    projectID: 'proj-1',
    directory: '/repo-wt',
    title: `Session ${id}`,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: updatedAt - 10_000, updated: updatedAt, idle: updatedAt },
  };
  if (options?.unread) {
    base.completion = { completionId: `c-${id}`, outcome: 'succeeded', unread: true };
  }
  if (options?.durationMs !== undefined) {
    base.metadata = { pialo: { turn: { endedAt: updatedAt, durationMs: options.durationMs } } };
  }
  return base;
};

const makeWorktreeGroup = (sessions: Session[]): SessionGroup => ({
  id: 'wt-1',
  label: 'Feature branch',
  branch: 'feat/time',
  description: null,
  isMain: false,
  worktree: {
    path: '/repo-wt',
    projectDirectory: '/repo',
    branch: 'feat/time',
    label: 'feat/time',
    title: 'Worktree task',
  },
  directory: '/repo-wt',
  sessions: sessions.map((session) => ({ session, children: [], worktree: null })),
});

beforeEach(() => {
  useSessionDisplayStore.getState().setShowSessionTime(true);
  useGlobalSessionsStore.setState({ entityById: new Map() });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  useGlobalSessionsStore.setState({ entityById: new Map() });
  useSessionDisplayStore.getState().setShowSessionTime(true);
});

afterAll(async () => {
  await browser.happyDOM.close();
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe('WorktreeWorkRow and SessionDraftRow relative time', () => {
  test('WorktreeWorkRow shows unread turn duration first, then latest session relative time once read, and hides when toggled off', async () => {
    const now = Date.now();
    const older = makeSession('s-old', now - 5 * DAY);
    const newerUnread = makeSession('s-new', now - 2 * HOUR, { unread: true, durationMs: 42_000 });
    useGlobalSessionsStore.setState({ entityById: new Map([[older.id, older], [newerUnread.id, newerUnread]]) });

    const group = makeWorktreeGroup([older, newerUnread]);
    const element = (
      <WorktreeWorkRow
        group={group}
        groupKey="proj-1:wt-1"
        projectId="proj-1"
        depth={0}
        detailed={false}
        mixed={false}
        inPinnedZone={false}
        collapsed
        empty={false}
        alwaysShowActions={false}
        mobileVariant={false}
        onToggle={() => undefined}
        setSessionSwitcherOpen={() => undefined}
      />
    );

    await render(element);
    expect(host.textContent).toContain('42s');
    expect(host.textContent).not.toContain('2h');

    const newerRead = makeSession('s-new', now - 2 * HOUR);
    await act(async () => {
      useGlobalSessionsStore.setState({ entityById: new Map([[older.id, older], [newerRead.id, newerRead]]) });
    });
    expect(host.textContent).toContain('2h');
    expect(host.textContent).not.toContain('42s');

    await act(async () => {
      useSessionDisplayStore.getState().setShowSessionTime(false);
    });
    expect(host.textContent).not.toContain('2h');
  });

  test('SessionDraftRow shows draft relative time when enabled and hides it when toggled off', async () => {
    const updatedAt = Date.now() - 3 * DAY;
    const draft: SessionDraft = {
      id: 'draft-1',
      directory: '/repo',
      projectId: 'proj-1',
      text: 'Draft prompt text',
      mentions: [],
      attachments: [],
      createdAt: updatedAt - 1_000,
      updatedAt,
    };

    await render(
      <SessionDraftRow
        draft={draft}
        depth={0}
        detailed={false}
        mixed={false}
        alwaysShowActions={false}
        mobileVariant={false}
        setSessionSwitcherOpen={() => undefined}
      />,
    );
    expect(host.textContent).toContain('3d');

    await act(async () => {
      useSessionDisplayStore.getState().setShowSessionTime(false);
    });
    expect(host.textContent).not.toContain('3d');
  });
});
