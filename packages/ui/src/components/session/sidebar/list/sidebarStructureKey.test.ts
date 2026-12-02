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

test('work and pin metadata changes break the key, the per-turn stamp does not', () => {
  const base = session('s1');
  const inWork = session('s1', { metadata: { pialo: { work: { state: 'in-work' } } } });
  const pinned = session('s1', { metadata: { pialo: { pinned: { list: 'later' } } } });
  expect(sidebarStructureKey([inWork], false)).not.toBe(sidebarStructureKey([base], false));
  expect(sidebarStructureKey([pinned], false)).not.toBe(sidebarStructureKey([base], false));

  const turnOne = session('s1', { metadata: { pialo: { turn: 1 } } });
  const turnTwo = session('s1', { metadata: { pialo: { turn: 2 } } });
  expect(sidebarStructureKey([turnOne], false)).toBe(sidebarStructureKey([turnTwo], false));
});

test('done-suggested and review-suggested state changes break the structure key', () => {
  const base = session('s1', { metadata: { pialo: { work: { state: 'open' } } }, time: { created: 1, updated: 100 } });
  const doneSuggested = session('s1', {
    metadata: { pialo: { work: { state: 'open', suggestDoneAt: 150 } } },
    time: { created: 1, updated: 100 },
  });
  const reviewSuggested = session('s1', {
    metadata: { pialo: { work: { state: 'open' }, reviewOffer: { at: 150 } } },
    time: { created: 1, updated: 100 },
  });
  expect(sidebarStructureKey([doneSuggested], false)).not.toBe(sidebarStructureKey([base], false));
  expect(sidebarStructureKey([reviewSuggested], false)).not.toBe(sidebarStructureKey([base], false));
});
