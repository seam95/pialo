import { beforeEach, describe, expect, test } from 'bun:test';

import { GLOBAL_SESSION_TAB_SCOPE, useSessionTabsStore } from './useSessionTabsStore';

const state = () => useSessionTabsStore.getState();

describe('useSessionTabsStore', () => {
  beforeEach(() => {
    useSessionTabsStore.setState({
      tabIds: [],
      previewTabId: null,
      closedTabs: [],
      pinOnOpenIds: [],
      scope: GLOBAL_SESSION_TAB_SCOPE,
      sets: {},
    });
  });

  test('opening a session uses the preview tab, replacing the previous preview in place', () => {
    useSessionTabsStore.setState({ tabIds: ['a', 'b'] });
    state().ensureTab('c');
    expect(state().tabIds).toEqual(['a', 'b', 'c']);
    expect(state().previewTabId).toBe('c');
    state().reorderTabs('a', 'b');
    state().ensureTab('d');
    expect(state().tabIds).toEqual(['b', 'a', 'd']);
    expect(state().previewTabId).toBe('d');
  });

  test('reopening a session that has a tab changes nothing', () => {
    useSessionTabsStore.setState({ tabIds: ['a', 'b'], previewTabId: 'b' });
    const before = state().tabIds;
    state().ensureTab('a');
    expect(state().tabIds).toBe(before);
    expect(state().previewTabId).toBe('b');
  });

  test('pinTab keeps the preview tab, so the next open adds a new one', () => {
    state().ensureTab('a');
    state().pinTab('a');
    expect(state().previewTabId).toBeNull();
    state().ensureTab('b');
    expect(state().tabIds).toEqual(['a', 'b']);
    expect(state().previewTabId).toBe('b');
  });

  test('a session pinned before its tab exists opens pinned', () => {
    useSessionTabsStore.setState({ tabIds: ['a'], previewTabId: 'a' });
    state().pinTab('new');
    state().ensureTab('new');
    expect(state().tabIds).toEqual(['a', 'new']);
    expect(state().previewTabId).toBe('a');
    expect(state().pinOnOpenIds).toEqual([]);
  });

  test('a pin asked for in another scope keeps the preview tab that scope already has', () => {
    useSessionTabsStore.setState({ scope: 'rt|/one', tabIds: ['a'], previewTabId: 'a', sets: { 'rt|/two': { tabIds: ['b', 'moved'], previewTabId: 'moved' } } });
    state().pinTab('moved');
    state().enterScope('rt|/two', () => []);
    state().ensureTab('moved');
    expect(state().tabIds).toEqual(['b', 'moved']);
    expect(state().previewTabId).toBeNull();
    expect(state().pinOnOpenIds).toEqual([]);
  });

  test('dragging the preview tab pins it', () => {
    useSessionTabsStore.setState({ tabIds: ['a', 'b'], previewTabId: 'b' });
    state().reorderTabs('b', 'a');
    expect(state().tabIds).toEqual(['b', 'a']);
    expect(state().previewTabId).toBeNull();
  });

  test('lanes of one run share a tab, keeping its pinned or preview state', () => {
    useSessionTabsStore.setState({ tabIds: ['a', 'lane-1', 'b', 'lane-2'], previewTabId: 'b' });
    state().ensureTab('lane-3', ['lane-1', 'lane-2', 'lane-3']);
    expect(state().tabIds).toEqual(['a', 'lane-3', 'b']);
    expect(state().previewTabId).toBe('b');

    useSessionTabsStore.setState({ tabIds: ['a', 'lane-1'], previewTabId: 'lane-1' });
    state().ensureTab('lane-2', ['lane-1', 'lane-2']);
    expect(state().tabIds).toEqual(['a', 'lane-2']);
    expect(state().previewTabId).toBe('lane-2');
  });

  test('closing tabs clears the preview when it goes', () => {
    useSessionTabsStore.setState({ tabIds: ['a', 'b', 'c'], previewTabId: 'b' });
    state().closeTab('b');
    expect(state().tabIds).toEqual(['a', 'c']);
    expect(state().previewTabId).toBeNull();

    useSessionTabsStore.setState({ tabIds: ['a', 'b', 'c'], previewTabId: 'b' });
    state().closeOtherTabs('c');
    expect(state().tabIds).toEqual(['c']);
    expect(state().previewTabId).toBeNull();

    useSessionTabsStore.setState({ tabIds: ['a', 'b'], previewTabId: 'b' });
    state().removeTabs(['b']);
    expect(state().tabIds).toEqual(['a']);
    expect(state().previewTabId).toBeNull();
  });

  test('reorderTabs ignores unknown ids', () => {
    useSessionTabsStore.setState({ tabIds: ['a', 'b', 'c'] });
    state().reorderTabs('c', 'a');
    expect(state().tabIds).toEqual(['c', 'a', 'b']);
    const before = state().tabIds;
    state().reorderTabs('x', 'a');
    expect(state().tabIds).toBe(before);
  });

  test('keeps every pinned tab beyond ten', () => {
    useSessionTabsStore.setState({ tabIds: Array.from({ length: 12 }, (_, i) => `s${i}`) });
    state().ensureTab('s-new');
    state().pinTab('s-new');
    const ids = state().tabIds;
    expect(ids).toHaveLength(13);
    expect(ids[0]).toBe('s0');
    expect(ids.at(-1)).toBe('s-new');
  });

  test('removeTabs drops only confirmed-gone ids and no-ops otherwise', () => {
    useSessionTabsStore.setState({ tabIds: ['a', 'b'] });
    const before = state().tabIds;
    state().removeTabs(['x']);
    expect(state().tabIds).toBe(before);
    state().removeTabs(['a']);
    expect(state().tabIds).toEqual(['b']);
  });

  test('each scope keeps its own working set, and a new scope opens with its seed pinned', () => {
    useSessionTabsStore.setState({ tabIds: ['a', 'b'], previewTabId: 'b' });
    state().enterScope('wt', () => ['w1', 'w2']);
    expect(state().tabIds).toEqual(['w1', 'w2']);
    expect(state().previewTabId).toBeNull();
    state().ensureTab('w3');
    expect(state().previewTabId).toBe('w3');

    state().enterScope(GLOBAL_SESSION_TAB_SCOPE, () => ['never']);
    expect(state().tabIds).toEqual(['a', 'b']);
    expect(state().previewTabId).toBe('b');

    // Back again: the set it left, not a fresh seed.
    state().enterScope('wt', () => ['other']);
    expect(state().tabIds).toEqual(['w1', 'w2', 'w3']);
    expect(state().previewTabId).toBe('w3');
  });

  test('entering the shown scope changes nothing, and a seed opens every tab', () => {
    useSessionTabsStore.setState({ tabIds: ['a'] });
    const before = state().tabIds;
    state().enterScope(GLOBAL_SESSION_TAB_SCOPE, () => ['x']);
    expect(state().tabIds).toBe(before);
    state().enterScope('big', () => Array.from({ length: 15 }, (_, i) => `s${i}`));
    expect(state().tabIds).toHaveLength(15);
  });

  test('removeTabs drops a gone session from every scope', () => {
    useSessionTabsStore.setState({ tabIds: ['a', 'gone'] });
    state().enterScope('wt', () => ['gone', 'w1']);
    state().removeTabs(['gone']);
    expect(state().tabIds).toEqual(['w1']);
    expect(state().sets[GLOBAL_SESSION_TAB_SCOPE]?.tabIds).toEqual(['a']);
  });

  test('a moved session takes its tab from the folder it left to the one it went to', () => {
    useSessionTabsStore.setState({ scope: 'rt|/repo', tabIds: ['slack', 'moved'], previewTabId: 'moved', sets: { global: { tabIds: ['moved'], previewTabId: null } } });
    state().followSessionMove('moved', 'rt|/wt', 'rt|', () => ['moved']);
    expect(state().tabIds).toEqual(['slack']);
    expect(state().previewTabId).toBeNull();
    // A scope never shown opens with its seed; the global set is another setting's and stays.
    expect(state().sets['rt|/wt']).toEqual({ tabIds: ['moved'], previewTabId: null });
    expect(state().sets.global?.tabIds).toEqual(['moved']);

    // Into a set the user already has: appended there, out of every other one.
    useSessionTabsStore.setState({ scope: 'rt|/wt', tabIds: ['w1'], previewTabId: null, sets: { 'rt|/repo': { tabIds: ['moved'], previewTabId: null }, 'other|/repo': { tabIds: ['moved'], previewTabId: null } } });
    state().followSessionMove('moved', 'rt|/wt', 'rt|', () => []);
    expect(state().tabIds).toEqual(['w1', 'moved']);
    expect(state().sets['rt|/repo']?.tabIds).toEqual([]);
    expect(state().sets['other|/repo']?.tabIds).toEqual(['moved']);
  });

  test('a move before the session list loaded leaves the destination to its first visit', () => {
    useSessionTabsStore.setState({ scope: 'rt|/repo', tabIds: ['moved'], previewTabId: null, sets: {} });
    state().followSessionMove('moved', 'rt|/wt', 'rt|', () => null);
    expect(state().tabIds).toEqual([]);
    expect(state().sets['rt|/wt']).toBeUndefined();
    state().enterScope('rt|/wt', () => ['moved', 'w1']);
    expect(state().tabIds).toEqual(['moved', 'w1']);
  });

  test('a moved session without a tab opens none', () => {
    useSessionTabsStore.setState({ scope: 'rt|/repo', tabIds: ['a'], previewTabId: null, sets: {} });
    const before = state();
    state().followSessionMove('moved', 'rt|/wt', 'rt|', () => ['moved']);
    expect(state()).toBe(before);
  });

  test('batch close records entries in reverse order so reopen restores original positions', () => {
    useSessionTabsStore.setState({ tabIds: ['a', 'b', 'c', 'd'], previewTabId: 'b' });
    state().closeTabs(['a', 'b']);
    expect(state().tabIds).toEqual(['c', 'd']);
    expect(state().previewTabId).toBeNull();
    expect(state().closedTabs).toEqual([{ sessionId: 'b', index: 1 }, { sessionId: 'a', index: 0 }]);

    expect(state().reopenClosedTab()).toBe('a');
    expect(state().tabIds).toEqual(['a', 'c', 'd']);
    expect(state().reopenClosedTab()).toBe('b');
    expect(state().tabIds).toEqual(['a', 'b', 'c', 'd']);
    expect(state().closedTabs).toEqual([]);

    state().closeTabs(['c', 'd']);
    expect(state().reopenClosedTab()).toBe('c');
    expect(state().tabIds).toEqual(['a', 'b', 'c']);
    expect(state().reopenClosedTab()).toBe('d');
    expect(state().tabIds).toEqual(['a', 'b', 'c', 'd']);
  });

  test('closedTabs deduplicates, caps at 20 entries, isolates scopes, and skips temporarily unavailable ids', () => {
    const many = Array.from({ length: 24 }, (_, index) => `t${index}`);
    useSessionTabsStore.setState({ tabIds: many });
    for (const id of many) state().closeTab(id);
    expect(state().closedTabs).toHaveLength(20);
    expect(state().closedTabs[0]).toEqual({ sessionId: 't4', index: 0 });
    expect(state().closedTabs.at(-1)).toEqual({ sessionId: 't23', index: 0 });

    useSessionTabsStore.setState({ tabIds: ['x', 'y'], closedTabs: [{ sessionId: 'x', index: 0 }] });
    state().closeTab('x');
    expect(state().closedTabs).toEqual([{ sessionId: 'x', index: 0 }]);

    state().enterScope('wt', () => ['w1', 'w2']);
    expect(state().closedTabs).toEqual([]);
    state().closeTab('w1');
    expect(state().closedTabs).toEqual([{ sessionId: 'w1', index: 0 }]);
    state().enterScope(GLOBAL_SESSION_TAB_SCOPE, () => []);
    expect(state().closedTabs).toEqual([{ sessionId: 'x', index: 0 }]);

    useSessionTabsStore.setState({ tabIds: ['y'], closedTabs: [{ sessionId: 'a', index: 0 }, { sessionId: 'missing', index: 1 }] });
    expect(state().reopenClosedTab((id) => id !== 'missing')).toBe('a');
    expect(state().tabIds).toEqual(['a', 'y']);
    expect(state().closedTabs).toEqual([{ sessionId: 'missing', index: 1 }]);
    expect(state().reopenClosedTab((id) => id !== 'missing')).toBeNull();
    expect(state().closedTabs).toEqual([{ sessionId: 'missing', index: 1 }]);
  });

  test('removeTabs drops matching closedTabs without pushing newly removed sessions', () => {
    useSessionTabsStore.setState({ tabIds: ['a', 'b'], closedTabs: [{ sessionId: 'c', index: 2 }] });
    state().enterScope('wt', () => ['w1', 'c']);
    state().removeTabs(['w1', 'c']);
    expect(state().tabIds).toEqual([]);
    expect(state().closedTabs).toEqual([]);
    expect(state().sets[GLOBAL_SESSION_TAB_SCOPE]?.closedTabs).toEqual([]);
    expect(state().sets[GLOBAL_SESSION_TAB_SCOPE]?.tabIds).toEqual(['a', 'b']);
  });

  test('stored tabs of the one global set carry over', async () => {
    const options = useSessionTabsStore.persist.getOptions();
    const migrated = await options.migrate?.({ tabIds: ['a', 'b'], previewTabId: 'b' }, 0);
    expect(migrated).toEqual({
      tabIds: ['a', 'b'],
      previewTabId: 'b',
      closedTabs: [],
      scope: GLOBAL_SESSION_TAB_SCOPE,
      sets: {},
    });
  });
});
