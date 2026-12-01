import type { I18nKey } from '@/lib/i18n/store';
import type { SettingsPageSlug } from './metadata';

export const SETTINGS_TAB_TITLE_KEYS = {
  general: {
    regular: 'settings.layout.general.tab.regular',
    development: 'settings.layout.general.tab.development',
    diagnostics: 'settings.layout.general.tab.diagnostics',
  },
  chat: {
    messages: 'settings.layout.chat.tab.messagesAndComposer',
    sessions: 'settings.layout.chat.tab.sessions',
  },
  'remote-access': {
    instances: 'settings.layout.remoteAccess.tab.instances',
    tunnel: 'settings.layout.remoteAccess.tab.tunnel',
  },
  providers: {
    providers: 'settings.layout.providers.tab.providers',
    models: 'settings.layout.providers.tab.models',
    host: 'settings.layout.providers.tab.host',
  },
} as const satisfies Partial<Record<SettingsPageSlug, Record<string, I18nKey>>>;

export type TabbedSettingsPage = keyof typeof SETTINGS_TAB_TITLE_KEYS;
export type GeneralSettingsTab = keyof (typeof SETTINGS_TAB_TITLE_KEYS)['general'];
export type ChatSettingsTab = keyof (typeof SETTINGS_TAB_TITLE_KEYS)['chat'];
export type RemoteAccessSettingsTab = keyof (typeof SETTINGS_TAB_TITLE_KEYS)['remote-access'];
export type ProvidersSettingsTab = keyof (typeof SETTINGS_TAB_TITLE_KEYS)['providers'];
export type SettingsTabId = GeneralSettingsTab | ChatSettingsTab | RemoteAccessSettingsTab | ProvidersSettingsTab;

export const DEFAULT_SETTINGS_TAB = {
  general: 'regular',
  chat: 'messages',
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
      'notifications.delivery',
      'notifications.events',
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
  chat: {
    messages: [
      'chat.activity-default',
      'chat.reasoning-traces',
      'chat.sticky-user-header',
      'chat.width',
      'chat.message-appearance',
      'chat.copy-plain-text',
      'chat.save-pasted-images',
      'chat.follow-up-behavior',
      'chat.questions-placement',
      'chat.composer',
      'chat.spellcheck',
      'chat.large-text-paste',
      'chat.enter-to-send',
      'chat.mobile-return-key-sends',
    ],
    sessions: [
      'sessions.default-model',
      'sessions.permission-default',
      'sessions.show-chats',
      'sessions.auto-cleanup',
      'sessions.retention-period',
      'sessions.compaction-auto',
      'sessions.compaction-buffer',
      'sessions.compaction-keep',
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
    ],
    models: [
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
  page === 'general' || page === 'chat' || page === 'remote-access' || page === 'providers';

export const isKnownGeneralSettingsTab = (value: string): value is GeneralSettingsTab =>
  value === 'regular' || value === 'development' || value === 'diagnostics';

export const isKnownChatSettingsTab = (value: string): value is ChatSettingsTab =>
  value === 'messages' || value === 'sessions';

export const isKnownRemoteAccessSettingsTab = (value: string): value is RemoteAccessSettingsTab =>
  value === 'instances' || value === 'tunnel';

export const isKnownProvidersSettingsTab = (value: string): value is ProvidersSettingsTab =>
  value === 'providers' || value === 'models' || value === 'host';

export const settingsTabForAnchor = (page: TabbedSettingsPage, anchorId: string): SettingsTabId => {
  switch (page) {
    case 'general':
      if (TAB_ANCHORS.general.diagnostics.some((id) => id === anchorId)) return 'diagnostics';
      if (TAB_ANCHORS.general.development.some((id) => id === anchorId)) return 'development';
      return 'regular';
    case 'chat':
      if (TAB_ANCHORS.chat.sessions.some((id) => id === anchorId)) return 'sessions';
      return 'messages';
    case 'remote-access':
      if (TAB_ANCHORS['remote-access'].tunnel.some((id) => id === anchorId)) return 'tunnel';
      return 'instances';
    case 'providers':
      if (TAB_ANCHORS.providers.models.some((id) => id === anchorId)) return 'models';
      if (TAB_ANCHORS.providers.host.some((id) => id === anchorId)) return 'host';
      return 'providers';
  }
};

export const settingsTabAnchors = (page: TabbedSettingsPage, tab: SettingsTabId): readonly string[] => {
  switch (page) {
    case 'general':
      return isKnownGeneralSettingsTab(tab) ? TAB_ANCHORS.general[tab] : TAB_ANCHORS.general.regular;
    case 'chat':
      return isKnownChatSettingsTab(tab) ? TAB_ANCHORS.chat[tab] : TAB_ANCHORS.chat.messages;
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
    case 'chat':
      return SETTINGS_TAB_TITLE_KEYS.chat[isKnownChatSettingsTab(tab) ? tab : 'messages'];
    case 'remote-access':
      return SETTINGS_TAB_TITLE_KEYS['remote-access'][isKnownRemoteAccessSettingsTab(tab) ? tab : 'instances'];
    case 'providers':
      return SETTINGS_TAB_TITLE_KEYS.providers[isKnownProvidersSettingsTab(tab) ? tab : 'providers'];
  }
};

export const settingsTabTitleKeyForAnchor = (page: TabbedSettingsPage, anchorId: string): I18nKey =>
  settingsTabTitleKey(page, settingsTabForAnchor(page, anchorId));

const LEGACY_ENTRY_TABS = {
  sessions: { page: 'chat', tab: 'sessions' },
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
