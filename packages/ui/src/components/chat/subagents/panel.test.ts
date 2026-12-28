import { beforeEach, describe, expect, test } from 'bun:test';

import { useUIStore } from '@/stores/useUIStore';
import {
  buildPiSubagentTabDedupeKey,
  openPiSubagentTab,
  parsePiSubagentTabDedupeKey,
  subagentModelLabel,
} from './panel';

const DIRECTORY = '/tmp/pialo-subagent-panel-test';

const tabsFor = (directory: string) => useUIStore.getState().contextPanelByDirectory[directory]?.tabs ?? [];
const activeTabIdFor = (directory: string) => useUIStore.getState().contextPanelByDirectory[directory]?.activeTabId ?? null;

beforeEach(() => {
  useUIStore.setState({ contextPanelByDirectory: {} });
});

describe('Pi subagent tab dedupe keys', () => {
  test('round-trips plain and punctuated session ids', () => {
    const cases = [
      ['ses-parent', 'child-42'],
      ['ses:parent/with:colons', 'child:42?x=%2F'],
      ['ses with space', 'child/with/slash'],
    ];

    for (const [sessionId, childSessionId] of cases) {
      const parsed = parsePiSubagentTabDedupeKey(buildPiSubagentTabDedupeKey(sessionId, childSessionId));
      expect(parsed).toEqual({ sessionId, childSessionId });
    }
  });

  test('keeps the child id in the second segment even when the parent id holds colons', () => {
    const dedupeKey = buildPiSubagentTabDedupeKey('ses:a', 'child:b');
    expect(dedupeKey.split(':').length).toBe(3);
    expect(dedupeKey).not.toContain('ses:a');
  });

  test('rejects malformed keys instead of guessing', () => {
    expect(parsePiSubagentTabDedupeKey(undefined)).toBeNull();
    expect(parsePiSubagentTabDedupeKey('')).toBeNull();
    expect(parsePiSubagentTabDedupeKey('session:ses_a')).toBeNull();
    expect(parsePiSubagentTabDedupeKey('pi-subagent:')).toBeNull();
    expect(parsePiSubagentTabDedupeKey('pi-subagent:only-one')).toBeNull();
    expect(parsePiSubagentTabDedupeKey('pi-subagent:a:b:c')).toBeNull();
    expect(parsePiSubagentTabDedupeKey('pi-subagent::child')).toBeNull();
    expect(parsePiSubagentTabDedupeKey('pi-subagent:ses::')).toBeNull();
    expect(parsePiSubagentTabDedupeKey('pi-subagent:%E0%A4%A:child')).toBeNull();
    expect(parsePiSubagentTabDedupeKey('pi-subagent:ses:%E0%A4%A')).toBeNull();
  });
});

describe('subagentModelLabel', () => {
  const claude = { provider: 'anthropic', id: 'claude-sonnet-4-5' };

  test('names the model through its provider and appends the thinking level', () => {
    const providers = [{ id: 'anthropic', models: [{ id: 'claude-sonnet-4-5', name: 'Sonnet 4.5' }] }];
    expect(subagentModelLabel({ model: claude, thinking: 'high' }, providers)).toBe('Sonnet 4.5 · high');
  });

  test('humanizes the model id when no provider lists it', () => {
    expect(subagentModelLabel({ model: claude, thinking: 'off' }, [])).toBe('Claude Sonnet 4.5 · off');
  });

  test('shows the thinking level alone, and nothing without either', () => {
    expect(subagentModelLabel({ thinking: 'low' }, [])).toBe('low');
    expect(subagentModelLabel({}, [])).toBeNull();
  });
});

describe('openPiSubagentTab', () => {
  test('opens one independent read-only detail tab per child without inserting a summary tab', () => {
    openPiSubagentTab(DIRECTORY, { sessionId: 'ses-parent', childSessionId: 'child-1', label: 'Explore auth' });
    openPiSubagentTab(DIRECTORY, { sessionId: 'ses-parent', childSessionId: 'child-2', label: 'Write tests' });

    const tabs = tabsFor(DIRECTORY);
    expect(tabs.map((tab) => tab.mode)).toEqual(['subagents', 'subagents']);
    expect(tabs.map((tab) => tab.id)).toEqual([
      `subagents:${buildPiSubagentTabDedupeKey('ses-parent', 'child-1')}`,
      `subagents:${buildPiSubagentTabDedupeKey('ses-parent', 'child-2')}`,
    ]);
    expect(tabs.map((tab) => tab.label)).toEqual(['Explore auth', 'Write tests']);
    expect(tabs.every((tab) => tab.readOnly)).toBe(true);
    expect(activeTabIdFor(DIRECTORY)).toBe(tabs[1]?.id ?? null);
  });

  test('opening the same child again activates its tab without adding a second one', () => {
    openPiSubagentTab(DIRECTORY, { sessionId: 'ses-parent', childSessionId: 'child-1', label: 'Explore auth' });
    openPiSubagentTab(DIRECTORY, { sessionId: 'ses-parent', childSessionId: 'child-2', label: 'Write tests' });
    const firstId = tabsFor(DIRECTORY).find((tab) => tab.dedupeKey.startsWith('pi-subagent:'))?.id ?? null;

    openPiSubagentTab(DIRECTORY, { sessionId: 'ses-parent', childSessionId: 'child-1', label: 'Explore auth again' });

    const tabs = tabsFor(DIRECTORY);
    expect(tabs).toHaveLength(2);
    expect(activeTabIdFor(DIRECTORY)).toBe(firstId);
    expect(tabs.find((tab) => tab.id === firstId)?.label).toBe('Explore auth again');
  });

  test('keeps ordinary side sessions in their own chat strip', () => {
    useUIStore.getState().openContextPanelTab(DIRECTORY, {
      mode: 'chat',
      dedupeKey: 'session:ses-child',
      label: 'Sidebar session',
      readOnly: true,
    });

    openPiSubagentTab(DIRECTORY, { sessionId: 'ses-parent', childSessionId: 'child-1', label: 'Explore auth' });

    const tabs = tabsFor(DIRECTORY);
    expect(tabs).toHaveLength(2);
    expect(tabs.map((tab) => tab.dedupeKey)).toEqual([
      'session:ses-child',
      buildPiSubagentTabDedupeKey('ses-parent', 'child-1'),
    ]);
  });

  test('ignores incomplete options', () => {
    openPiSubagentTab(DIRECTORY, { sessionId: '', childSessionId: 'child-1' });
    openPiSubagentTab(DIRECTORY, { sessionId: 'ses-parent', childSessionId: '' });
    openPiSubagentTab('', { sessionId: 'ses-parent', childSessionId: 'child-1' });

    expect(tabsFor(DIRECTORY)).toHaveLength(0);
  });
});
