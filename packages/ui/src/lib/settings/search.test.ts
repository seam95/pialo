import { describe, expect, test } from 'bun:test';
import type { I18nKey, I18nParams } from '@/lib/i18n/store';
import { dict as enSettings } from '@/lib/i18n/messages/en';
import { dict as zhSettings } from '@/lib/i18n/messages/zh-CN';
import { settingsPageTitleKey } from './pageTitle';
import { buildSettingsSearchResults, SETTINGS_ANCHOR_PAGES } from './search';

const t = (key: I18nKey, params?: I18nParams): string => (params ? `${key} ${JSON.stringify(params)}` : key);

const runtimeCtx = {
  isWeb: true,
  isDesktop: false,
  isMobile: false,
  isDesktopLocalOrigin: false,
  isMac: false,
  isWindows: false,
  isLinux: false,
};

describe('settings search', () => {
  test('finds trusted app links only when there are links to manage', () => {
    const find = (hasTrustedAppLinks: boolean) => buildSettingsSearchResults({
      query: 'app link', runtimeCtx: { ...runtimeCtx, hasTrustedAppLinks }, t, getPageTitle: (page) => page,
    }).some((result) => result.id === 'general.app-links');
    expect(find(false)).toBe(false);
    expect(find(true)).toBe(true);
  });

  test('finds desktop password and LAN access on the local External Tunnel page', () => {
    const local = { ...runtimeCtx, isWeb: false, isDesktop: true, isDesktopLocalOrigin: true };
    for (const [query, id] of [['desktop password', 'sessions.desktop-ui-password'], ['lan', 'sessions.desktop-lan-access']]) {
      const find = (ctx: typeof runtimeCtx) => buildSettingsSearchResults({
        query, runtimeCtx: ctx, t, getPageTitle: (page) => page,
      }).find((result) => result.id === id);

      expect(find(local)?.page).toBe('remote-access');
      for (const ctx of [runtimeCtx, { ...local, isDesktopLocalOrigin: false }]) {
        expect(find(ctx)).toBeUndefined();
      }
    }
  });

  test('keeps renderer diagnostics out of search while the feature switch is off', () => {
    const local = { ...runtimeCtx, isWeb: false, isDesktop: true, isDesktopLocalOrigin: true };
    const ids = (query: string) => buildSettingsSearchResults({
      query,
      runtimeCtx: local,
      t,
      getPageTitle: (page) => page,
    }).map((result) => result.id);

    expect(ids('renderer diagnostics')).not.toContain('general.desktop-renderer-watchdog');
    expect(ids('heap snapshot')).not.toContain('general.desktop-auto-heap-snapshots');
    expect(ids('heap snapshot')).not.toContain('general.desktop-create-heap-snapshot');
  });

  test('speech recognition is searchable for dictation after transcript correction was removed', () => {
    const findsRecognition = (query: string) => buildSettingsSearchResults({ query, runtimeCtx, t, getPageTitle: (page) => page })
      .some((result) => result.id === 'voice.speech-recognition');
    expect(findsRecognition('dictation')).toBe(true);
    expect(findsRecognition('small model')).toBe(false);
    expect(findsRecognition('correct')).toBe(false);
  });

  test('uses the subscribed voice settings snapshot when one is supplied', () => {
    const voiceSettings = {
      showMessageTTSButtons: true,
      autoReadAloudEnabled: false,
      voiceProvider: 'openai-compatible' as const,
      dictationEnabled: true,
      sttProvider: 'openai-compatible' as const,
    };
    const endpointIds = (enabled: boolean) => buildSettingsSearchResults({
      query: 'endpoint path',
      runtimeCtx: { ...runtimeCtx, voiceSettings: {
        ...voiceSettings, showMessageTTSButtons: enabled, dictationEnabled: enabled,
      } },
      t,
      getPageTitle: (page) => page,
    }).map((result) => result.id);
    expect(endpointIds(true)).toContain('voice.tts-endpoint-path');
    expect(endpointIds(true)).toContain('voice.stt-endpoint-path');
    expect(endpointIds(false)).not.toContain('voice.tts-endpoint-path');
    expect(endpointIds(false)).not.toContain('voice.stt-endpoint-path');
  });

  test('offers auto archive without a delete action', () => {
    const results = buildSettingsSearchResults({ query: 'retention', runtimeCtx, t, getPageTitle: (page) => page });
    expect(results.find((result) => result.id === 'sessions.auto-cleanup')?.title).toBe('settings.pialo.sessionRetention.field.enableAutoArchive');
    expect(results.some((result) => result.id === 'sessions.retention-action')).toBe(false);
    expect(results.some((result) => result.id === 'sessions.retention-only-archived')).toBe(false);
  });

  test('finds double-paste on every shared Settings surface', () => {
    for (const query of ['double paste', 'ctrl v', 'cmd v']) {
      for (const context of [runtimeCtx, { ...runtimeCtx, isDesktop: true }, { ...runtimeCtx, isMobile: true }]) {
        const results = buildSettingsSearchResults({ query, runtimeCtx: context, t, getPageTitle: (page) => page });
        expect(results.find((result) => result.id === 'chat.large-text-paste')?.page).toBe('chat');
      }
    }
  });

  test('Enter-to-send is searchable only outside mobile', () => {
    for (const isMobile of [false, true]) {
      const results = buildSettingsSearchResults({
        query: 'shift enter',
        runtimeCtx: { ...runtimeCtx, isMobile },
        t,
        getPageTitle: (page) => page,
      });

      expect(results.some((result) => result.id === 'chat.enter-to-send')).toBe(!isMobile);
    }
  });


  test('finds the provider logo wherever it can be uploaded', () => {
    for (const context of [runtimeCtx, { ...runtimeCtx, isDesktop: true }, { ...runtimeCtx, isMobile: true }]) {
      const results = buildSettingsSearchResults({
        query: 'logo',
        runtimeCtx: context,
        t,
        getPageTitle: (page) => page,
      });
      expect(results.find((result) => result.id === 'providers.logo')?.page).toBe('providers');
    }
  });

  test('finds the Pi model and compaction settings by English and Chinese keywords without retired chat queue settings', () => {
    const find = (query: string) => buildSettingsSearchResults({
      query,
      runtimeCtx,
      t,
      getPageTitle: (page) => page,
    }).map((result) => result.id);

    expect(find('压缩')).toContain('sessions.compaction-auto');
    expect(find('预留')).toContain('sessions.compaction-buffer');
    expect(find('保留')).toContain('sessions.compaction-keep');
    expect(find('steering')).toContain('behavior.steering-mode');
    expect(find('queued')).toContain('behavior.follow-up-mode');
    expect(find('background')).not.toContain('sessions.background-compaction');
    expect(find('steering')).not.toContain('chat.steering-mode');
    expect(find('后续')).not.toContain('chat.follow-up-mode');
    expect(SETTINGS_ANCHOR_PAGES.get('sessions.compaction-auto')).toBe('behavior');
    expect(SETTINGS_ANCHOR_PAGES.get('sessions.default-model')).toBe('behavior');
    expect(SETTINGS_ANCHOR_PAGES.get('sessions.permission-default')).toBe('behavior');
    expect(SETTINGS_ANCHOR_PAGES.get('chat.follow-up-behavior')).toBe('behavior');
    expect(SETTINGS_ANCHOR_PAGES.get('projects.capability.instructions')).toBeUndefined();
  });

  test('finds Pi provider and runtime settings with matching availability', () => {
    const find = (query: string, context = runtimeCtx) => buildSettingsSearchResults({
      query,
      runtimeCtx: context,
      t,
      getPageTitle: (page) => page,
    }).map((result) => result.id);

    expect(find('transport')).toContain('providers.transport');
    expect(find('传输')).toContain('providers.transport');
    expect(find('retry')).toContain('providers.retry-enabled');
    expect(find('重试')).toContain('providers.retry-enabled');
    expect(find('retry')).toContain('providers.retry-max-retries');
    expect(find('shell')).toContain('general.pi-shell-path');
    expect(find('终端')).toContain('general.pi-shell-path');
    expect(find('npm')).toContain('general.pi-npm-command');

    for (const context of [runtimeCtx, { ...runtimeCtx, isDesktop: true }, { ...runtimeCtx, isMobile: true }]) {
      expect(find('shell', context)).toContain('general.pi-shell-path');
      expect(find('npm', context)).toContain('general.pi-npm-command');
    }
  });

  test('does not index retired chat settings while keeping sticky header and plain-text copy searchable', () => {
    const find = (query: string) => buildSettingsSearchResults({
      query,
      runtimeCtx,
      t,
      getPageTitle: (page) => page,
    }).map((result) => result.id);

    expect(find('sticky')).toContain('chat.sticky-user-header');
    expect(find('plain text')).toContain('chat.copy-plain-text');
    expect(find('input history scope')).not.toContain('chat.input-history-scope');
    expect(find('remember prompts')).not.toContain('chat.input-history-limit');
    expect(find('quick replies')).toContain('chat.selection-quick-replies');
    expect(find('lgtm')).toContain('chat.selection-quick-replies');
    expect(find('lgtm')).not.toContain('chat.selection-approval-text');
    expect(find('starter')).not.toContain('chat.draft-starters-visible');
    expect(find('mermaid')).not.toContain('chat.mermaid-rendering');
    expect(find('prompt navigator')).not.toContain('chat.prompt-navigator');
    expect(find('autoscroll')).not.toContain('chat.streaming-auto-follow');
  });

  test('the capability pages own their search entries', () => {
    const ids = (query: string) => buildSettingsSearchResults({ query, runtimeCtx, t, getPageTitle: (page) => page })
      .map((result) => ({ id: result.id, page: result.page }));

    const mcp = ids('mcp');
    expect(mcp.some((entry) => entry.id === 'mcp.create' && entry.page === 'mcp')).toBe(true);
    expect(mcp.some((entry) => entry.id === 'mcp.switchRuntimeOnly' && entry.page === 'mcp')).toBe(true);
    expect(mcp.some((entry) => entry.id === 'mcp.servers' && entry.page === 'mcp')).toBe(true);
    expect(mcp.some((entry) => entry.id === 'mcp.reload' && entry.page === 'projects')).toBe(true);
    expect(mcp.every((entry) => entry.page === 'mcp'
      || entry.id === 'mcp.reload'
      || entry.id.startsWith('projects.capability.'))).toBe(true);
    expect(mcp.some((entry) => entry.id === 'projects.capability.mcp' && entry.page === 'projects')).toBe(true);

    const skills = ids('skills');
    expect(skills.some((entry) => entry.id === 'skills.list' && entry.page === 'skills.installed')).toBe(true);
    expect(skills.some((entry) => entry.id === 'skills.create' && entry.page === 'skills.installed')).toBe(true);
    expect(skills.some((entry) => entry.id === 'skills.import' && entry.page === 'skills.installed')).toBe(true);
    expect(skills.some((entry) => entry.id === 'prompts.list')).toBe(false);
    expect(skills.some((entry) => entry.id === 'prompts.create')).toBe(false);
    expect(ids('prompts').some((entry) => entry.id === 'projects.capability.prompts')).toBe(false);
    expect(skills.some((entry) => entry.id.startsWith('skills.catalog'))).toBe(false);

    const plugins = ids('plugins');
    expect(plugins.some((entry) => entry.id === 'plugins.install' && entry.page === 'plugins')).toBe(true);
    expect(plugins.some((entry) => entry.id === 'plugins.packages' && entry.page === 'plugins')).toBe(true);
    expect(plugins.some((entry) => entry.id === 'plugins.extensions')).toBe(false);
    expect(plugins.some((entry) => entry.id === 'plugins.visualize.offlineOnly')).toBe(false);
    expect(ids('offline only').some((entry) => entry.id === 'plugins.visualize')).toBe(true);
    for (const id of [
      'plugins.subagents', 'plugins.subsessions', 'plugins.codemode',
      'plugins.toolSearch', 'plugins.todos', 'plugins.visualize', 'plugins.schedule', 'plugins.backgroundCommands',
    ]) {
      expect(plugins.some((entry) => entry.id === id && entry.page === 'plugins')).toBe(true);
    }
    expect(plugins.some((entry) => entry.id === 'projects.capability.plugins' && entry.page === 'projects')).toBe(true);
    expect(plugins.every((entry) => entry.page === 'plugins' || entry.id === 'projects.capability.plugins')).toBe(true);
    expect(SETTINGS_ANCHOR_PAGES.has('projects.shared')).toBe(false);

    const toolNames = ['codemode', 'tool_search', 'TodoWrite', 'visualize', 'pialo_schedule', 'background_command']
      .flatMap((query) => ids(query));
    for (const id of ['plugins.codemode', 'plugins.toolSearch', 'plugins.todos', 'plugins.visualize', 'plugins.schedule', 'plugins.backgroundCommands']) {
      expect(toolNames.some((entry) => entry.id === id)).toBe(true);
    }
    expect(ids('builtin plugins').some((entry) => entry.id === 'plugins.subsessions')).toBe(true);

    const agents = ids('agents roles');
    expect(agents.some((entry) => entry.id === 'agents.list' && entry.page === 'agents')).toBe(true);
    expect(agents.some((entry) => entry.id === 'agents.create' && entry.page === 'agents')).toBe(true);

    const trust = ids('project trust');
    expect(trust.some((entry) => entry.id === 'projects.trust.pi-resources' && entry.page === 'projects')).toBe(true);
    expect(trust.some((entry) => entry.id === 'projects.trust.alias-skills' && entry.page === 'projects')).toBe(true);
  });

  test('finds work-details without offering retired timing or reply settings', () => {
    const ids = buildSettingsSearchResults({
      query: 'activity',
      runtimeCtx,
      t,
      getPageTitle: (page) => page,
    }).map((result) => result.id);

    expect(ids).toContain('chat.activity-default');
    expect(ids).not.toContain('chat.collapse-timing');
    expect(ids).not.toContain('chat.folded-replies');
  });

  test('does not index the retired message transport switch or worktree automation', () => {
    for (const [query, id] of [
      ['message transport', 'chat.message-transport'],
      ['websocket', 'chat.message-transport'],
      ['worktree archive', 'sessions.worktree-archive-on-done'],
      ['worktree archive', 'sessions.merged-worktree-cleanup'],
      ['merged pr', 'sessions.merged-worktree-cleanup'],
    ] as const) {
      const results = buildSettingsSearchResults({ query, runtimeCtx, t, getPageTitle: (page) => page });
      expect(results.some((result) => result.id === id)).toBe(false);
    }
  });

  test('finds the interface scale and the interface font size by their Chinese names', () => {
    const find = (query: string) => buildSettingsSearchResults({
      query,
      runtimeCtx,
      t: (key: I18nKey) => zhSettings[key],
      getPageTitle: (page) => page,
    }).map((result) => result.id);

    expect(find('界面缩放')).toContain('appearance.interface-font-size');
    expect(find('界面缩放')).not.toContain('appearance.ui-font-size');
    expect(find('字体大小')).toContain('appearance.ui-font-size');
    expect(find('字体大小')).not.toContain('appearance.interface-font-size');
    expect(find('行高')).toContain('appearance.chat-line-height');
    expect(find('标题模型')).toContain('sessions.title-model');
  });

  test('does not index removed pages', () => {
    for (const query of ['integrations', 'routing', 'snippets', 'magic prompts', 'isolated spaces', 'usage quota']) {
      const results = buildSettingsSearchResults({ query, runtimeCtx, t, getPageTitle: (page) => page });
      expect(results.every((result) => !['integrations', 'routing', 'snippets', 'magic-prompts', 'isolated-spaces', 'usage'].includes(result.page))).toBe(true);
    }
  });
});

describe('settings search by tab title', () => {
  const local = { ...runtimeCtx, isWeb: false, isDesktop: true, isDesktopLocalOrigin: true };
  type SettingsDict = { readonly [K in I18nKey]: string };
  const find = (query: string, dict: SettingsDict) => buildSettingsSearchResults({
    query,
    runtimeCtx: local,
    t: (key: I18nKey) => dict[key],
    getPageTitle: (page) => dict[settingsPageTitleKey(page)],
  }).map((result) => result.id);

  test('finds the controls of a tab by the localized tab title', () => {
    expect(find('External tunnel', enSettings)).toContain('tunnel.provider');
    expect(find('External tunnel', enSettings)).not.toContain('remote-instances.client-auth');
    expect(find('Remote instances', enSettings)).toContain('remote-instances.direct-hosts');
    expect(find('外部隧道', zhSettings)).toContain('tunnel.provider');
    expect(find('远程实例', zhSettings)).toContain('remote-instances.client-auth');
  });
});
