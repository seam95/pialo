import { create } from 'zustand';

import {
  isKnownGeneralSettingsTab,
  isKnownProvidersSettingsTab,
  isKnownRemoteAccessSettingsTab,
  isTabbedSettingsPage,
  settingsEntryTab,
  settingsTabForAnchor,
  type GeneralSettingsTab,
  type ProvidersSettingsTab,
  type RemoteAccessSettingsTab,
  type SettingsTabId,
  type TabbedSettingsPage,
} from '@/lib/settings/pageTabs';
import type { SettingsPageSlug } from '@/lib/settings/metadata';

interface SettingsTabsState {
  general: GeneralSettingsTab;
  remoteAccess: RemoteAccessSettingsTab;
  providers: ProvidersSettingsTab;
  setGeneralTab: (tab: GeneralSettingsTab) => void;
  setRemoteAccessTab: (tab: RemoteAccessSettingsTab) => void;
  setProvidersTab: (tab: ProvidersSettingsTab) => void;
}

export const useSettingsTabsStore = create<SettingsTabsState>((set) => ({
  general: 'regular',
  remoteAccess: 'instances',
  providers: 'providers',
  setGeneralTab: (general) => set({ general }),
  setRemoteAccessTab: (remoteAccess) => set({ remoteAccess }),
  setProvidersTab: (providers) => set({ providers }),
}));

export const applySettingsTab = (page: TabbedSettingsPage, tab: SettingsTabId): void => {
  const state = useSettingsTabsStore.getState();
  switch (page) {
    case 'general':
      if (isKnownGeneralSettingsTab(tab)) state.setGeneralTab(tab);
      return;
    case 'remote-access':
      if (isKnownRemoteAccessSettingsTab(tab)) state.setRemoteAccessTab(tab);
      return;
    case 'providers':
      if (isKnownProvidersSettingsTab(tab)) state.setProvidersTab(tab);
      return;
  }
};

export const applySettingsEntryTab = (rawSlug: string | null | undefined): void => {
  const entry = settingsEntryTab(rawSlug);
  if (entry) applySettingsTab(entry.page, entry.tab);
};

export const applySettingsTabForSearchTarget = (itemId: string, page: SettingsPageSlug): void => {
  if (!isTabbedSettingsPage(page)) return;
  applySettingsTab(page, settingsTabForAnchor(page, itemId));
};
