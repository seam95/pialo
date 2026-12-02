import { describe, expect, test } from 'bun:test';

import {
  DEFAULT_SETTINGS_TAB,
  SETTINGS_TAB_TITLE_KEYS,
  settingsEntryTab,
  settingsTabAnchors,
  settingsTabForAnchor,
  settingsTabTitleKey,
  settingsTabTitleKeyForAnchor,
  normalizeProvidersSettingsTab,
  type SettingsTabId,
  type TabbedSettingsPage,
} from './pageTabs';
import { SETTINGS_ANCHOR_PAGES } from './search';

const TABBED_PAGES = Object.keys(SETTINGS_TAB_TITLE_KEYS) as TabbedSettingsPage[];
const TAB_IDS: Record<TabbedSettingsPage, SettingsTabId[]> = {
  general: ['regular', 'development', 'diagnostics'],
  'remote-access': ['instances', 'tunnel'],
  providers: ['providers', 'host'],
};

describe('settings page tabs', () => {
  test('a slug saved before the merge opens the tab that holds its controls', () => {
    expect(settingsEntryTab('sessions')).toBeNull();
    expect(settingsEntryTab('git')).toEqual({ page: 'general', tab: 'development' });
    expect(settingsEntryTab('git-identities')).toEqual({ page: 'general', tab: 'development' });
    expect(settingsEntryTab('notifications')).toEqual({ page: 'general', tab: 'regular' });
    expect(settingsEntryTab('tunnel')).toEqual({ page: 'remote-access', tab: 'tunnel' });
    expect(settingsEntryTab('remote-instances')).toEqual({ page: 'remote-access', tab: 'instances' });
  });

  test('a current page slug keeps the tab the user last opened', () => {
    expect(settingsEntryTab('general')).toBeNull();
    expect(settingsEntryTab('chat')).toBeNull();
    expect(settingsEntryTab('remote-access')).toBeNull();
    expect(settingsEntryTab('providers')).toBeNull();
  });

  test('every search anchor of a tabbed page belongs to exactly one tab', () => {
    for (const page of TABBED_PAGES) {
      const registryAnchors = [...SETTINGS_ANCHOR_PAGES]
        .filter(([, anchorPage]) => anchorPage === page)
        .map(([anchorId]) => anchorId)
        .sort();
      const assignedAnchors = TAB_IDS[page]
        .flatMap((tab) => settingsTabAnchors(page, tab))
        .sort();
      expect(assignedAnchors).toEqual(registryAnchors);

      for (const tab of TAB_IDS[page]) {
        for (const anchorId of settingsTabAnchors(page, tab)) {
          expect(settingsTabForAnchor(page, anchorId)).toBe(tab);
          expect(settingsTabTitleKeyForAnchor(page, anchorId)).toBe(settingsTabTitleKey(page, tab));
        }
      }
    }
  });

  test('a tab saved before the model view merged opens the tab that absorbed it', () => {
    expect(normalizeProvidersSettingsTab('models')).toBe('providers');
    expect(normalizeProvidersSettingsTab('host')).toBe('host');
    expect(normalizeProvidersSettingsTab('providers')).toBe('providers');
    expect(normalizeProvidersSettingsTab('not-a-tab')).toBe('providers');
  });

  test('an anchor outside the tab map lands on the page default', () => {
    for (const page of TABBED_PAGES) {
      expect(settingsTabForAnchor(page, 'not-a-settings-anchor')).toBe(DEFAULT_SETTINGS_TAB[page]);
    }
  });
});
