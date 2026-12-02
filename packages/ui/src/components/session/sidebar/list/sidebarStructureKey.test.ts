import { expect, test } from 'bun:test';

import type { Session } from '@/lib/pi/model';
import { haveSameSidebarStructure, sidebarStructureKey } from './sidebarStructureKey';

const session = (id: string, overrides: Partial<Session> = {}): Session => ({
  id,
  projectID: 'project',
  directory: '/repo',
  title: 'Session',
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  ...overrides,
});

test('row-only fields keep the structure key stable', () => {
  const base = session('s1');
  const changed: Session = {
    ...base,
    cost: 9,
    tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 0, write: 0 } },
    model: { providerID: 'p', id: 'm' },
    agent: 'build',
    time: { ...base.time, idle: 99 },
  };
  expect(sidebarStructureKey([changed], false)).toBe(sidebarStructureKey([base], false));
  expect(haveSameSidebarStructure([base], [changed], false)).toBe(true);
});

test('a title, directory or parent change breaks the key', () => {
  const base = session('s1');
  expect(sidebarStructureKey([{ ...base, title: 'Other' }], false)).not.toBe(sidebarStructureKey([base], false));
  expect(sidebarStructureKey([{ ...base, directory: '/other' }], false)).not.toBe(sidebarStructureKey([base], false));
  expect(sidebarStructureKey([{ ...base, parentID: 'parent' }], false)).not.toBe(sidebarStructureKey([base], false));
});

test('activity time joins the key only when the sidebar reads it', () => {
  const first = session('s1', { time: { created: 1, updated: 10 } });
  const second = session('s1', { time: { created: 1, updated: 20 } });
  expect(sidebarStructureKey([first], false)).toBe(sidebarStructureKey([second], false));
  expect(sidebarStructureKey([first], true)).not.toBe(sidebarStructureKey([second], true));
});

test('an archived session and a removed session change the structure', () => {
  const base = session('s1');
  const archived = session('s1', { time: { created: 1, updated: 1, archived: 5 } });
  expect(sidebarStructureKey([archived], false)).not.toBe(sidebarStructureKey([base], false));
  expect(haveSameSidebarStructure([base], [], false)).toBe(false);
});
