import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import type { Session } from '@/lib/pi/model';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import type { SessionNode } from '../types';
import { useLiveSessionNode } from './useLiveSessionNode';

const dom = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  navigator: dom.navigator,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const session = (id: string, title: string, unread: boolean): Session => ({
  id,
  projectID: 'project',
  directory: '/repo',
  title,
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  completion: unread ? { completionId: 'c1', outcome: 'succeeded', unread: true } : undefined,
});

const node = (record: Session): SessionNode => ({ session: record, children: [], worktree: null });

test('a row reads the live record from the store instead of its built copy', async () => {
  const stale = session('s1', 'Old title', false);
  const liveNode = node(stale);
  useGlobalSessionsStore.setState({ entityById: new Map([['s1', stale]]) });

  const host = document.createElement('div');
  const root = createRoot(host);
  const Probe = () => {
    const current = useLiveSessionNode(liveNode);
    return <span data-unread={current.completion?.unread ? 'true' : 'false'}>{current.title}</span>;
  };
  await act(async () => root.render(<Probe />));
  const element = () => host.querySelector('span');
  expect(element()?.textContent).toBe('Old title');
  expect(element()?.getAttribute('data-unread')).toBe('false');

  await act(async () => useGlobalSessionsStore.setState({ entityById: new Map([['s1', session('s1', 'New title', true)]]) }));
  expect(element()?.textContent).toBe('New title');
  expect(element()?.getAttribute('data-unread')).toBe('true');

  await act(async () => root.unmount());
});
