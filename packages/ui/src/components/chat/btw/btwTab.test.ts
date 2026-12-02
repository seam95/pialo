import { beforeEach, describe, expect, test } from 'bun:test';

import { useBtwStore } from '@/stores/useBtwStore';

import { openBtwTab } from './openBtwTab';

describe('openBtwTab', () => {
  beforeEach(() => {
    useBtwStore.setState({ byParent: {} });
  });

  test('reopening a tab does not disturb a creation already under way', () => {
    useBtwStore.getState().setPanelState('parent-1', { creating: true, cancelRequested: true });

    openBtwTab('/repo', 'parent-1', { pending: true });

    expect(useBtwStore.getState().byParent['parent-1']).toMatchObject({
      creating: true,
      cancelRequested: true,
      pending: true,
      collapsed: false,
    });
  });

  test('opening for replacement marks pending and replacing', () => {
    openBtwTab('/repo', 'parent-1', { pending: true, replacing: true });

    expect(useBtwStore.getState().byParent['parent-1']).toMatchObject({
      collapsed: false,
      pending: true,
      replacing: true,
    });
  });

  test('plain reopen clears a stale failed replacement state even when callers pass pending: true', () => {
    useBtwStore.getState().setPanelState('parent-1', { pending: true, replacing: true, collapsed: true });

    openBtwTab('/repo', 'parent-1', { pending: true, replacing: false });

    expect(useBtwStore.getState().byParent['parent-1']).toMatchObject({
      collapsed: false,
      pending: false,
      replacing: false,
    });
  });
});
