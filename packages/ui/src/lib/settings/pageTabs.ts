import type { I18nKey } from '@/lib/i18n/store';
import type { SettingsPageSlug } from './metadata';

export const SETTINGS_TAB_TITLE_KEYS = {
  general: {
    regular: 'settings.layout.general.tab.regular',
    development: 'settings.layout.general.tab.development',
    diagnostics: 'settings.layout.general.tab.diagnostics',
  },
  'remote-access': {
    instances: 'settings.layout.remoteAccess.tab.instances',
    tunnel: 'settings.layout.remoteAccess.tab.tunnel',
  },
  providers: {
    providers: 'settings.layout.providers.tab.providers',
    host: 'settings.layout.providers.tab.host',
  },
} as const satisfies Partial<Record<SettingsPageSlug, Record<string, I18nKey>>>;

export type TabbedSettingsPage = keyof typeof SETTINGS_TAB_TITLE_KEYS;
export type GeneralSettingsTab = keyof (typeof SETTINGS_TAB_TITLE_KEYS)['general'];
export type RemoteAccessSettingsTab = keyof (typeof SETTINGS_TAB_TITLE_KEYS)['remote-access'];
export type ProvidersSettingsTab = keyof (typeof SETTINGS_TAB_TITLE_KEYS)['providers'];
export type SettingsTabId = GeneralSettingsTab | RemoteAccessSettingsTab | ProvidersSettingsTab;

export const DEFAULT_SETTINGS_TAB = {
  general: 'regular',
  'remote-access': 'instances',
  providers: 'providers',
} as const;

const TAB_ANCHORS = {
  general: {
    regular: [
      'appearance.language',
      'general.keep-screen-awake',
      'layout.mobile-workspace-tabs',
      'appearance.session-tabs',
      'appearance.panel-rail-position',
      'notifications.delivery',
      'notifications.events',
      'notifications.subagentErrors',
      'notifications.push',
      'sessions.desktop-launch-at-login',
      'sessions.desktop-linux-native-frame',
      'sessions.desktop-minimize-to-tray',
      'sessions.desktop-keep-awake',
    ],
    development: [
      'appearance.terminal-shell',
      'appearance.terminal-close-on-exit',
      'appearance.terminal-open-on-project-action',
      'appearance.auto-save-enabled',
      'appearance.file-editor-keymap',
      'general.environment-variables',
      'git.identities',
      'general.app-links',
      'general.pi-shell-path',
      'general.pi-npm-command',
    ],
    diagnostics: [
      'general.desktop-renderer-watchdog',
      'general.desktop-auto-heap-snapshots',
      'general.desktop-create-heap-snapshot',
    ],
  },
  'remote-access': {
    instances: [
      'remote-instances.client-auth',
      'remote-instances.direct-hosts',
    ],
    tunnel: [
      'tunnel.provider',
      'tunnel.type',
      'tunnel.ttl',
      'tunnel.managed-remote',
      'tunnel.managed-local-config',
      'tunnel.start',
      'sessions.desktop-ui-password',
      'sessions.desktop-lan-access',
    ],
  },
  providers: {
    providers: [
      'providers.connect',
      'providers.custom',
      'providers.auth',
      'providers.logo',
      'providers.models',
    ],
    host: [
      'providers.transport',
      'providers.retry-enabled',
      'providers.retry-max-retries',
      'providers.host-environment',
    ],
  },
} as const;

export const isTabbedSettingsPage = (page: SettingsPageSlug): page is TabbedSettingsPage =>
  page === 'general' || page === 'remote-access' || page === 'providers';

export const isKnownGeneralSettingsTab = (value: string): value is GeneralSettingsTab =>
  value === 'regular' || value === 'development' || value === 'diagnostics';

export const isKnownRemoteAccessSettingsTab = (value: string): value is RemoteAccessSettingsTab =>
  value === 'instances' || value === 'tunnel';

export const isKnownProvidersSettingsTab = (value: string): value is ProvidersSettingsTab =>
  value === 'providers' || value === 'host';

const LEGACY_PROVIDERS_TABS: Readonly<Record<string, ProvidersSettingsTab>> = {
  models: 'providers',
};

/** A tab saved before the model view merged into Providers opens the tab that absorbed it. */
export const normalizeProvidersSettingsTab = (value: string): ProvidersSettingsTab =>
  isKnownProvidersSettingsTab(value)
    ? value
    : (LEGACY_PROVIDERS_TABS[value] ?? DEFAULT_SETTINGS_TAB.providers);

export const settingsTabForAnchor = (page: TabbedSettingsPage, anchorId: string): SettingsTabId => {
  switch (page) {
    case 'general':
      if (TAB_ANCHORS.general.diagnostics.some((id) => id === anchorId)) return 'diagnostics';
      if (TAB_ANCHORS.general.development.some((id) => id === anchorId)) return 'development';
      return 'regular';
    case 'remote-access':
      if (TAB_ANCHORS['remote-access'].tunnel.some((id) => id === anchorId)) return 'tunnel';
      return 'instances';
    case 'providers':
      if (TAB_ANCHORS.providers.host.some((id) => id === anchorId)) return 'host';
      return 'providers';
  }
};

export const settingsTabAnchors = (page: TabbedSettingsPage, tab: SettingsTabId): readonly string[] => {
  switch (page) {
    case 'general':
      return isKnownGeneralSettingsTab(tab) ? TAB_ANCHORS.general[tab] : TAB_ANCHORS.general.regular;
    case 'remote-access':
      return isKnownRemoteAccessSettingsTab(tab) ? TAB_ANCHORS['remote-access'][tab] : TAB_ANCHORS['remote-access'].instances;
    case 'providers':
      return isKnownProvidersSettingsTab(tab) ? TAB_ANCHORS.providers[tab] : TAB_ANCHORS.providers.providers;
  }
};

export const settingsTabTitleKey = (page: TabbedSettingsPage, tab: SettingsTabId): I18nKey => {
  switch (page) {
    case 'general':
      return SETTINGS_TAB_TITLE_KEYS.general[isKnownGeneralSettingsTab(tab) ? tab : 'regular'];
    case 'remote-access':
      return SETTINGS_TAB_TITLE_KEYS['remote-access'][isKnownRemoteAccessSettingsTab(tab) ? tab : 'instances'];
    case 'providers':
      return SETTINGS_TAB_TITLE_KEYS.providers[isKnownProvidersSettingsTab(tab) ? tab : 'providers'];
  }
};

export const settingsTabTitleKeyForAnchor = (page: TabbedSettingsPage, anchorId: string): I18nKey =>
  settingsTabTitleKey(page, settingsTabForAnchor(page, anchorId));

const LEGACY_ENTRY_TABS = {
  git: { page: 'general', tab: 'development' },
  'git-identities': { page: 'general', tab: 'development' },
  notifications: { page: 'general', tab: 'regular' },
  tunnel: { page: 'remote-access', tab: 'tunnel' },
  'remote-instances': { page: 'remote-access', tab: 'instances' },
} as const satisfies Record<string, { page: TabbedSettingsPage; tab: SettingsTabId }>;

const isLegacyEntrySlug = (value: string): value is keyof typeof LEGACY_ENTRY_TABS =>
  Object.hasOwn(LEGACY_ENTRY_TABS, value);

export const settingsEntryTab = (rawSlug: string | null | undefined): { page: TabbedSettingsPage; tab: SettingsTabId } | null => {
  const normalized = (rawSlug ?? '').trim().toLowerCase();
  return isLegacyEntrySlug(normalized) ? LEGACY_ENTRY_TABS[normalized] : null;
};
