import type { I18nKey, I18nParams } from '@/lib/i18n/store';
import { getCustomizableShortcutActions } from '@/lib/shortcuts';
import { canKeepScreenAwake } from '@/lib/platform';
import { useConfigStore } from '@/stores/useConfigStore';
import { useUIStore } from '@/stores/useUIStore';
import type { SettingsPageSlug, SettingsRuntimeContext } from './metadata';
import { getSettingsPageMeta } from './metadata';
import { isTabbedSettingsPage, settingsTabTitleKeyForAnchor } from './pageTabs';
import { PI_SETTINGS_SEARCH_ITEMS } from './search-pi-settings';
import { PLUGIN_SEARCH_ITEMS } from './search-plugins';
import { DESKTOP_SEARCH_ITEMS } from './search-desktop';
import { PROJECT_CAPABILITY_SEARCH_ITEMS } from './search-project-capability';
import { AGENT_SEARCH_ITEMS } from './search-agents';

type SettingsSearchTitle =
  | { titleKey: I18nKey; titleParams?: I18nParams; literalTitle?: never }
  | { literalTitle: string; titleKey?: never; titleParams?: never };

export type SettingsSearchItem = SettingsSearchTitle & {
  id: string;
  page: SettingsPageSlug;
  descriptionKey?: I18nKey;
  descriptionParams?: I18nParams;
  keywords?: string[];
  isAvailable?: (ctx: SettingsSearchAvailabilityContext) => boolean;
};

export type SettingsSearchResult = SettingsSearchItem & {
  title: string;
  description: string | null;
  pageTitle: string;
};

export interface SettingsSearchAvailabilityContext extends SettingsRuntimeContext {
  voiceSettings?: Pick<ReturnType<typeof useConfigStore.getState>,
    'showMessageTTSButtons' | 'autoReadAloudEnabled' | 'voiceProvider' | 'dictationEnabled' | 'sttProvider'>;
  isMobile: boolean;
  isDesktopLocalOrigin: boolean;
  isMac: boolean;
  isWindows: boolean;
  isLinux: boolean;
  hasTrustedAppLinks?: boolean;
}

export const shortcutSearchItemId = (actionId: string): string => `shortcuts.action.${actionId}`;

const SETTINGS_SEARCH_ITEMS: readonly SettingsSearchItem[] = [
  {
    id: 'chat.activity-default',
    page: 'chat',
    titleKey: 'settings.pialo.visual.section.activityDefault',
    descriptionKey: 'settings.pialo.visual.field.activityDefaultInfo',
    keywords: ['activity', 'collapsed', 'expanded', 'live', 'tools', 'history', 'work steps', 'work details', '活动', '工作步骤'],
  },
  {
    id: 'appearance.language',
    page: 'general',
    titleKey: 'settings.appearance.language.label',
    descriptionKey: 'settings.appearance.language.description',
    keywords: ['locale', 'translation', 'ui language'],
  },
  {
    id: 'appearance.color-mode',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.section.colorMode',
    keywords: ['theme', 'system', 'light mode', 'dark mode', 'appearance'],
  },
  {
    id: 'appearance.light-theme',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.field.lightTheme',
    keywords: ['theme', 'color', 'light mode'],
  },
  {
    id: 'appearance.dark-theme',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.field.darkTheme',
    keywords: ['theme', 'color', 'dark mode'],
  },
  {
    id: 'appearance.import-theme',
    page: 'appearance',
    titleKey: 'settings.themeImport.action',
    descriptionKey: 'settings.themeImport.catalogHint',
    keywords: ['theme', 'import', 'browse', 'catalog', 'vs code', 'vscode', 'open vsx', 'openvsx', 'json', 'jsonc', 'syntax', 'palette'],
  },
  {
    id: 'general.keep-screen-awake',
    page: 'general',
    titleKey: 'settings.mobileApp.keepScreenAwake.label',
    descriptionKey: 'settings.mobileApp.keepScreenAwake.info',
    keywords: ['screen', 'display', 'sleep', 'lock', 'awake', 'wake lock', 'timeout', 'battery', 'phone'],
    isAvailable: () => canKeepScreenAwake(),
  },
  {
    id: 'appearance.pwa-install-name',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.field.installAppName',
    descriptionKey: 'settings.pialo.visual.field.installAppNameHint',
    keywords: ['pwa', 'installed app'],
    isAvailable: (ctx) => ctx.isWeb && !ctx.isDesktop,
  },
  {
    id: 'appearance.pwa-orientation',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.field.installOrientation',
    descriptionKey: 'settings.pialo.visual.field.installOrientationHint',
    keywords: ['pwa', 'portrait', 'landscape'],
    isAvailable: (ctx) => ctx.isWeb && !ctx.isDesktop,
  },
  {
    id: 'appearance.mobile-keyboard-mode',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.field.mobileKeyboardMode',
    descriptionKey: 'settings.pialo.visual.field.mobileKeyboardModeHint',
    keywords: ['mobile', 'keyboard', 'resize'],
    isAvailable: (ctx) => ctx.isMobile && ctx.isWeb && !ctx.isDesktop,
  },
  {
    id: 'appearance.interface-font-size',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.field.interfaceFontSize',
    keywords: ['font', 'ui scale', 'zoom', '缩放', '界面缩放'],
    isAvailable: (ctx) => !ctx.isMobile,
  },
  {
    id: 'appearance.ui-font-size',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.field.uiFontSize',
    keywords: ['font', 'text size', 'pixels', '字体大小', '字号'],
    isAvailable: (ctx) => !ctx.isMobile,
  },
  {
    id: 'appearance.interface-font-weight',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.field.interfaceFontWeight',
    descriptionKey: 'settings.pialo.visual.field.interfaceFontWeightInfo',
    keywords: ['font', 'weight', 'bold', 'medium', 'thickness', 'text'],
    isAvailable: (ctx) => !ctx.isMobile,
  },
  {
    id: 'appearance.terminal-shell',
    page: 'general',
    titleKey: 'settings.pialo.visual.field.terminalShell',
    descriptionKey: 'settings.pialo.visual.field.terminalShellHint',
    keywords: ['terminal', 'shell', 'bash', 'zsh', 'fish', 'pwsh', 'powershell'],
  },
  {
    id: 'appearance.terminal-close-on-exit',
    page: 'general',
    titleKey: 'settings.pialo.visual.field.terminalCloseOnExit',
    descriptionKey: 'settings.pialo.visual.field.terminalCloseOnExitInfo',
    keywords: ['terminal', 'exit', 'close', 'tab', 'shell'],
  },
  {
    id: 'appearance.terminal-open-on-project-action',
    page: 'general',
    titleKey: 'settings.pialo.visual.field.terminalOpenOnProjectAction',
    descriptionKey: 'settings.pialo.visual.field.terminalOpenOnProjectActionInfo',
    keywords: ['terminal', 'project action', 'run', 'open', 'panel', 'dev server'],
    isAvailable: (ctx) => !ctx.isMobile,
  },
  {
    id: 'appearance.code-font-size',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.field.codeFontSize',
    descriptionKey: 'settings.pialo.visual.field.codeFontSizeInfo',
    keywords: ['code', 'terminal', 'editor', 'font', 'text size'],
  },
  {
    id: 'appearance.animated-activity-indicators',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.field.animatedActivityIndicators',
    descriptionKey: 'settings.pialo.visual.field.animatedActivityIndicatorsInfo',
    keywords: ['animation', 'animated', 'running', 'indicator', 'spinner', 'glyph', 'shimmer', 'motion', 'energy', 'battery', '动画', '指示器'],
  },
  {
    id: 'appearance.spacing-density',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.field.spacingDensity',
    keywords: ['density', 'compact', 'comfortable', 'spacing'],
  },
  {
    id: 'appearance.chat-line-height',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.field.chatLineHeight',
    keywords: ['line height', 'leading', 'line spacing', 'chat', '行高', '行距'],
  },
  {
    id: 'appearance.input-bar-offset',
    page: 'appearance',
    titleKey: 'settings.pialo.visual.field.inputBarOffset',
    descriptionKey: 'settings.pialo.visual.field.inputBarOffsetTooltip',
    keywords: ['input', 'home bar', 'offset'],
    isAvailable: (ctx) => ctx.isMobile,
  },
  {
    id: 'appearance.auto-save-enabled',
    page: 'general',
    titleKey: 'settings.pialo.visual.field.autoSaveEnabled',
    descriptionKey: 'settings.pialo.visual.field.autoSaveEnabledInfo',
    keywords: ['editor', 'autosave', 'auto-save', 'files', 'save'],
  },
  {
    id: 'layout.mobile-workspace-tabs',
    page: 'general',
    titleKey: 'settings.layout.general.mobileTabs.title',
    descriptionKey: 'settings.layout.general.mobileTabs.info',
    keywords: ['tabs', 'workspace', 'panel', 'order', 'hide', 'status', 'git', 'files', 'terminal', 'mobile'],
    isAvailable: (ctx) => ctx.isMobile,
  },
  {
    id: 'appearance.file-editor-keymap',
    page: 'general',
    titleKey: 'settings.pialo.visual.field.fileEditorKeymap',
    keywords: ['editor', 'vim', 'keymap'],
  },
  {
    id: 'appearance.session-tabs',
    page: 'general',
    titleKey: 'settings.pialo.visual.field.sessionTabsGroup',
    descriptionKey: 'settings.pialo.visual.field.sessionTabsInfo',
    keywords: ['session', 'tabs', 'header', 'working set'],
    isAvailable: (ctx) => !ctx.isMobile,
  },
  {
    id: 'appearance.panel-rail-position',
    page: 'general',
    titleKey: 'settings.pialo.visual.field.panelRailPosition',
    keywords: ['panel', 'panels', 'rail', 'dock', 'bottom', 'right', 'position', 'portrait', 'layout'],
    isAvailable: (ctx) => !ctx.isMobile,
  },
  {
    id: 'general.app-links',
    page: 'general',
    titleKey: 'settings.pialo.appLinks.title',
    descriptionKey: 'settings.pialo.appLinks.info',
    keywords: ['security', 'app link', 'deep link', 'scheme', 'protocol', 'obsidian', 'notion'],
    isAvailable: (ctx) => ctx.hasTrustedAppLinks === true,
  },
  {
    id: 'chat.reasoning-traces',
    page: 'chat',
    titleKey: 'settings.pialo.visual.field.showReasoningTraces',
    keywords: ['thinking', 'reasoning'],
  },
  {
    id: 'chat.expand-reasoning-streaming',
    page: 'chat',
    titleKey: 'settings.pialo.visual.field.expandReasoningWhileStreaming',
    descriptionKey: 'settings.pialo.visual.field.expandReasoningWhileStreamingInfo',
    keywords: ['thinking', 'reasoning', 'streaming', 'expand', 'live'],
    isAvailable: () => useUIStore.getState().showReasoningTraces,
  },
  {
    id: 'chat.sticky-user-header',
    page: 'chat',
    titleKey: 'settings.pialo.visual.field.stickyUserHeader',
    keywords: ['sticky', 'pin', 'prompt', 'header', 'user messages'],
  },
  {
    id: 'chat.width',
    page: 'chat',
    titleKey: 'settings.pialo.visual.field.chatWidth',
    descriptionKey: 'settings.pialo.visual.field.chatWidthInfo',
    keywords: ['layout', 'wide', 'wider', 'full', 'width', 'column', 'messages'],
  },
  {
    id: 'chat.message-appearance',
    page: 'chat',
    titleKey: 'settings.layout.chat.tab.messages',
    keywords: ['layout', 'messages', 'appearance'],
  },
  {
    id: 'chat.copy-plain-text',
    page: 'chat',
    titleKey: 'settings.pialo.visual.field.copyMessagesAsPlainText',
    descriptionKey: 'settings.pialo.visual.field.copyMessagesAsPlainTextInfo',
    keywords: ['copy', 'clipboard', 'plain text', 'markdown', 'selection'],
  },
  {
    id: 'chat.selection-quick-replies',
    page: 'chat',
    titleKey: 'settings.pialo.visual.field.selectionQuickReplies',
    descriptionKey: 'settings.pialo.visual.field.selectionQuickRepliesInfo',
    keywords: ['quick reply', 'quick replies', 'selection', 'citation', 'comment', 'approval', 'lgtm', 'thumbs up', '👍'],
  },
  {
    id: 'chat.attachment-save-mode',
    page: 'chat',
    titleKey: 'settings.pialo.visual.field.attachmentSaveMode',
    descriptionKey: 'settings.pialo.visual.field.saveAllAttachmentsAsFilesInfo',
    keywords: ['attachment', 'file', 'path', 'server', 'upload', 'pdf', 'text', 'image', 'tools', 'screenshot', 'paste', 'vision', 'text-only', 'model', 'link'],
  },
  {
    id: 'chat.follow-up-behavior',
    page: 'behavior',
    titleKey: 'settings.pialo.visual.section.followUpBehavior',
    descriptionKey: 'settings.pialo.visual.field.followUpBehaviorDescription',
    keywords: ['follow up', 'queue', 'steer', 'send immediately'],
  },
  {
    id: 'chat.questions-placement',
    page: 'chat',
    titleKey: 'settings.pialo.visual.field.questionsPlacement',
    descriptionKey: 'settings.pialo.visual.field.questionsPlacementInfo',
    keywords: ['question', 'form', 'ask', 'pop-up', 'popup', 'dock', 'inline', 'in the chat'],
  },
  {
    id: 'chat.composer',
    page: 'chat',
    titleKey: 'settings.layout.chat.tab.composer',
    keywords: ['composer', 'input', 'send', 'paste', 'follow-up'],
  },
  {
    id: 'chat.spellcheck',
    page: 'chat',
    titleKey: 'settings.pialo.visual.field.enableSpellcheckInTextInputs',
    keywords: ['spelling', 'input'],
    isAvailable: (ctx) => !ctx.isMobile,
  },
  {
    id: 'chat.large-text-paste',
    page: 'chat',
    titleKey: 'settings.pialo.visual.field.largeTextPaste',
    descriptionKey: 'settings.pialo.visual.field.largeTextPasteHint',
    keywords: ['paste', 'clipboard', 'attachment', 'large', 'text', 'file', 'double paste', 'ctrl v', 'cmd v'],
  },
  {
    id: 'chat.enter-to-send',
    page: 'chat',
    titleKey: 'settings.pialo.visual.field.enterToSend',
    descriptionKey: 'settings.pialo.visual.field.enterToSendHint',
    keywords: ['enter', 'shift enter', 'ctrl enter', 'cmd enter', 'mod enter', 'send', 'newline'],
    isAvailable: (ctx) => !ctx.isMobile,
  },
  {
    id: 'chat.mobile-return-key-sends',
    page: 'chat',
    titleKey: 'settings.pialo.visual.field.mobileReturnKeySends',
    descriptionKey: 'settings.pialo.visual.field.mobileReturnKeySendsHint',
    keywords: ['enter', 'return', 'send', 'newline', 'keyboard', 'enterkeyhint', 'voice', 'dictation', 'swipe up'],
    isAvailable: (ctx) => ctx.isMobile,
  },
  {
    id: 'sessions.default-model',
    page: 'behavior',
    titleKey: 'settings.pialo.defaults.field.defaultModel',
    keywords: ['model', 'provider', 'new sessions', 'thinking', 'reasoning', 'variant'],
  },
  {
    id: 'sessions.title-model',
    page: 'behavior',
    titleKey: 'settings.pialo.defaults.titleModel.title',
    descriptionKey: 'settings.pialo.defaults.titleModel.description',
    keywords: ['session title', 'title model', 'auto title', 'rename', '会话标题', '标题模型'],
  },

  {
    id: 'sessions.permission-default',
    page: 'behavior',
    titleKey: 'settings.sessions.permissions.defaultMode',
    descriptionKey: 'settings.sessions.permissions.defaultModeInfo',
    keywords: ['permissions', 'auto-accept', 'accept', 'safety net', 'ask', 'shield', 'approval', 'new session'],
  },
  {
    id: 'sessions.show-chats',
    page: 'chat',
    titleKey: 'settings.pialo.defaults.field.showChats',
    keywords: ['chats', 'sidebar', 'hide', 'show', 'section'],
  },
  {
    id: 'sessions.auto-cleanup',
    page: 'chat',
    titleKey: 'settings.pialo.sessionRetention.field.enableAutoArchive',
    descriptionKey: 'settings.pialo.sessionRetention.tooltip',
    keywords: ['retention', 'archive', 'cleanup'],
  },
  {
    id: 'sessions.retention-period',
    page: 'chat',
    titleKey: 'settings.pialo.sessionRetention.field.retentionPeriod',
    keywords: ['days', 'cleanup', 'retention'],
  },
  {
    id: 'general.environment-variables',
    page: 'general',
    titleKey: 'settings.environment.user.title',
    descriptionKey: 'settings.environment.user.info',
    keywords: ['environment', 'env', 'variables', 'api key', 'token', 'secret', 'terminal', 'git'],
  },
  ...DESKTOP_SEARCH_ITEMS,
  ...PROJECT_CAPABILITY_SEARCH_ITEMS,
  ...PI_SETTINGS_SEARCH_ITEMS,
  {
    id: 'git.identities',
    page: 'general',
    titleKey: 'settings.gitIdentities.page.section.title',
    descriptionKey: 'settings.gitIdentities.page.empty.description',
    keywords: ['identity', 'profile', 'author', 'email', 'credentials', 'account', 'transport', 'ssh', 'ssh key', 'signing', 'commit signing', 'ssh signing', 'gpg'],
  },
  {
    id: 'projects.name',
    page: 'projects',
    titleKey: 'settings.projects.page.field.projectName',
    keywords: ['label', 'display name', 'project metadata'],
  },
  {
    id: 'projects.default-model',
    page: 'projects',
    titleKey: 'settings.projects.page.field.projectModel',
    keywords: ['model', 'default', 'new chat', 'thinking', 'variant', 'reasoning', 'effort', 'project metadata'],
  },
  {
    id: 'projects.icon',
    page: 'projects',
    titleKey: 'settings.projects.page.field.projectIcon',
    keywords: ['icon', 'favicon', 'upload', 'color', 'accent color', 'appearance', 'project metadata'],
  },
  {
    id: 'projects.close',
    page: 'projects',
    titleKey: 'settings.projects.page.actions.closeProject',
    keywords: ['close', 'remove', 'delete', 'forget', 'project'],
  },
  {
    id: 'projects.actions',
    page: 'projects',
    titleKey: 'settings.projects.actions.title',
    descriptionKey: 'settings.projects.actions.info',
    keywords: ['run', 'run button', 'commands', 'dev server', 'scripts', 'project actions'],
  },
  {
    id: 'projects.worktree',
    page: 'projects',
    titleKey: 'settings.projects.page.section.worktree',
    keywords: ['worktree', 'branch', 'repository'],
  },
  {
    id: 'projects.worktree.create',
    page: 'projects',
    titleKey: 'settings.pialo.worktrees.create.title',
    descriptionKey: 'settings.pialo.worktrees.create.info',
    keywords: ['worktree', 'create', 'copy-on-write', 'cow', 'reflink', 'clone', 'git worktree add', 'node_modules', 'disk'],
  },
  {
    id: 'projects.worktree.setup.wait',
    page: 'projects',
    titleKey: 'settings.pialo.worktrees.setup.waitForCommands',
    keywords: ['worktree', 'setup commands', 'bootstrap', 'wait'],
  },
  {
    id: 'projects.worktree.setup.replace',
    page: 'projects',
    titleKey: 'settings.projects.shared.replaceMode',
    keywords: ['worktree', 'setup commands', 'shared', 'team', 'only mine'],
  },
  {
    id: 'projects.worktree.teardown',
    page: 'projects',
    titleKey: 'settings.pialo.worktrees.teardown.title',
    keywords: ['worktree', 'teardown', 'cleanup', 'delete', 'docker', 'stop'],
  },
  {
    id: 'projects.planMode.directory',
    page: 'projects',
    titleKey: 'settings.projects.planMode.title',
    descriptionKey: 'settings.projects.planMode.description',
    keywords: ['plan', 'plan mode', 'docs/plans', 'directory', 'override'],
  },
  {
    id: 'projects.environment',
    page: 'projects',
    titleKey: 'settings.projects.environment.title',
    descriptionKey: 'settings.projects.environment.info',
    keywords: ['environment', 'env', 'variables', 'direnv', 'devenv', 'nix', 'envrc', 'path', 'terminal', 'git hooks'],
  },
  {
    id: 'projects.trust.pi-resources',
    page: 'projects',
    titleKey: 'settings.projects.trust.pi.title',
    descriptionKey: 'settings.projects.trust.pi.description',
    keywords: ['trust', 'project resources', '.pi', '.agents', 'settings', 'extensions', 'skills', 'prompts', 'agents'],
  },
  {
    id: 'projects.trust.alias-skills',
    page: 'projects',
    titleKey: 'settings.projects.trust.alias.title',
    descriptionKey: 'settings.projects.trust.alias.description',
    keywords: ['alias skills', 'claude', 'github', 'gemini', 'trust', 'acknowledge'],
  },
  {
    id: 'remote-instances.client-auth',
    page: 'remote-access',
    titleKey: 'settings.remoteInstances.clientAuth.title',
    descriptionKey: 'settings.remoteInstances.clientAuth.description',
    keywords: ['pairing link', 'client token', 'connect desktop', 'remote access', 'relay', 'devices', 'connect from anywhere'],
  },
  {
    id: 'remote-instances.direct-hosts',
    page: 'remote-access',
    titleKey: 'settings.remoteInstances.direct.title',
    descriptionKey: 'settings.remoteInstances.direct.description',
    keywords: ['server url', 'connection token', 'import link', 'host switcher', 'additional headers', 'request headers', 'cloudflare access', 'service token'],
    isAvailable: (ctx) => ctx.isDesktop,
  },
  {
    id: 'behavior.system-prompt',
    page: 'behavior',
    titleKey: 'settings.behavior.page.section.systemPrompt',
    descriptionKey: 'settings.behavior.page.warning.title',
    keywords: ['agents.md', 'global instructions', 'system prompt'],
  },
  {
    id: 'commands.create',
    page: 'commands',
    titleKey: 'settings.commands.page.title.new',
    keywords: ['create', 'add', 'new command'],
  },
  {
    id: 'commands.name',
    page: 'commands',
    titleKey: 'settings.commands.page.field.commandName',
    keywords: ['slash command', 'name'],
  },
  {
    id: 'commands.subagent',
    page: 'commands',
    titleKey: 'settings.commands.page.field.subagent',
    descriptionKey: 'settings.commands.page.field.subagentTooltip',
    keywords: ['subagent', 'background', 'child session'],
  },
  {
    id: 'commands.template',
    page: 'commands',
    titleKey: 'settings.commands.page.section.template',
    keywords: ['prompt', 'template', 'arguments', 'shell', 'file'],
  },
  {
    id: 'mcp.create',
    page: 'mcp',
    titleKey: 'settings.mcp.workbench.addServer',
    keywords: ['create', 'add', 'server'],
  },
  {
    id: 'mcp.presets',
    page: 'mcp',
    titleKey: 'settings.mcp.workbench.presetsHint',
    keywords: ['preset', 'context7', 'deepwiki', 'linear', 'sentry', 'playwright', 'template'],
  },
  {
    id: 'mcp.servers',
    page: 'mcp',
    titleKey: 'settings.page.mcp.title',
    descriptionKey: 'settings.mcp.workbench.group.project',
    keywords: ['servers', 'list', 'status', 'transport', 'tools', 'approval', 'oauth'],
  },
  {
    id: 'mcp.reload',
    page: 'projects',
    titleKey: 'settings.mcp.workbench.reloadSessions',
    keywords: ['reload', 'sessions', 'restart'],
  },
  {
    id: 'mcp.switchRuntimeOnly',
    page: 'mcp',
    titleKey: 'settings.mcp.grid.switchRuntimeOnly',
    descriptionKey: 'settings.mcp.grid.switchRuntimeOnlyInfo',
    keywords: ['switch', 'toggle', 'temporary', 'runtime', 'session', 'mcp', '临时'],
  },
  {
    id: 'plugins.install',
    page: 'plugins',
    titleKey: 'settings.plugins.workbench.install',
    keywords: ['install', 'add', 'plugin', 'package', 'npm', 'git url'],
  },
  {
    id: 'plugins.packages',
    page: 'plugins',
    titleKey: 'settings.plugins.workbench.group.installed',
    descriptionKey: 'settings.plugins.workbench.emptyInstalled',
    keywords: ['packages', 'plugins', 'installed', 'local', 'enabled', 'disabled', 'update', 'remove', 'scope'],
  },
  ...PLUGIN_SEARCH_ITEMS,
  ...AGENT_SEARCH_ITEMS,
  {
    id: 'providers.connect',
    page: 'providers',
    titleKey: 'settings.providers.page.connect.title',
    keywords: ['add provider', 'connect provider', 'credentials'],
  },
  {
    id: 'providers.custom',
    page: 'providers',
    titleKey: 'settings.providers.page.custom.title',
    descriptionKey: 'settings.providers.page.custom.description',
    keywords: ['other', 'custom', 'openai-compatible', 'base url', 'api key', 'client certificate', 'mtls', 'mutual tls', 'gateway'],
  },
  {
    id: 'providers.auth',
    page: 'providers',
    titleKey: 'settings.providers.accounts.title',
    keywords: ['api key', 'oauth', 'credentials', 'accounts', 'switch account', 'disconnect'],
  },
  {
    id: 'providers.logo',
    page: 'providers',
    titleKey: 'settings.providers.page.logo.title',
    keywords: ['logo', 'image', 'upload', 'icon', 'picture', 'svg', 'png'],
  },
  {
    id: 'providers.models',
    page: 'providers',
    titleKey: 'settings.providers.page.models.title',
    keywords: ['models', 'context window', 'max context', 'model list'],
  },

  {
    id: 'web-search.provider',
    page: 'web-search',
    titleKey: 'settings.webSearch.section.provider',
    descriptionKey: 'settings.webSearch.section.providerInfo',
    keywords: ['web search', 'websearch', 'internet', 'default provider', 'disable', 'off', 'random'],
  },
  {
    id: 'web-search.providers',
    page: 'web-search',
    titleKey: 'settings.webSearch.section.providers',
    descriptionKey: 'settings.webSearch.section.providersInfo',
    keywords: ['api key', 'exa', 'tavily', 'firecrawl', 'parallel', 'tinyfish', 'searxng', 'brave', 'kagi', 'perplexity', 'linkup', 'serper', 'credentials'],
  },
  {
    id: 'skills.list',
    page: 'skills.installed',
    titleKey: 'settings.page.skills.title',
    descriptionKey: 'settings.skills.workbench.empty',
    keywords: ['skills', 'list', 'installed', 'built-in', 'user', 'project', 'alias', 'manual'],
  },
  {
    id: 'skills.create',
    page: 'skills.installed',
    titleKey: 'settings.skills.workbench.create',
    descriptionKey: 'settings.skills.workbench.editor.description',
    keywords: ['skill', 'create', 'new', 'skill.md', 'slug', 'markdown'],
  },
  {
    id: 'skills.import',
    page: 'skills.installed',
    titleKey: 'settings.skills.import.action',
    descriptionKey: 'settings.skills.import.description',
    keywords: ['import', 'github', 'repository', 'repo', 'claude', 'codex', 'copilot', 'gemini', 'agents', 'skills'],
  },
  {
    id: 'prompts.list',
    page: 'skills.installed',
    titleKey: 'settings.prompts.workbench.searchPlaceholder',
    descriptionKey: 'settings.prompts.workbench.empty',
    keywords: ['prompts', 'templates', 'prompt', 'slash', 'commands', 'list'],
  },
  {
    id: 'prompts.create',
    page: 'skills.installed',
    titleKey: 'settings.prompts.workbench.create',
    descriptionKey: 'settings.prompts.workbench.editor.content',
    keywords: ['prompt', 'template', 'create', 'new'],
  },
  {
    id: 'shortcuts.keyboard-shortcuts',
    page: 'shortcuts',
    titleKey: 'settings.pialo.keyboardShortcuts.title',
    descriptionKey: 'settings.pialo.keyboardShortcuts.tooltip',
    keywords: ['keyboard', 'hotkeys', 'bindings'],
  },
  ...getCustomizableShortcutActions()
    .map((action): SettingsSearchItem => ({
      id: shortcutSearchItemId(action.id),
      page: 'shortcuts',
      titleKey: action.settingsLabelKey,
      keywords: ['shortcut', 'hotkey', 'keyboard', 'keybinding'],
      isAvailable: (ctx) => !('nativeMenu' in action) || (ctx.isDesktop && (action.nativeMenu === 'all' || !ctx.isMac)),
    })),
  {
    id: 'voice.playback',
    page: 'voice',
    titleKey: 'settings.voice.page.section.playbackAndSummary',
    keywords: ['tts', 'read aloud', 'voice', 'provider', 'speech rate'],
  },
  {
    id: 'voice.auto-read-aloud',
    page: 'voice',
    titleKey: 'settings.voice.page.field.autoReadAloud',
    descriptionKey: 'settings.voice.page.tooltip.autoReadAloud',
    keywords: ['tts', 'read aloud', 'automatic', 'auto', 'speech', 'finished', 'reply'],
  },
  {
    id: 'voice.local-tts-models',
    page: 'voice',
    titleKey: 'settings.voice.page.localTts.modelsTitle',
    descriptionKey: 'settings.voice.page.localTts.downloadSourceInfo',
    keywords: ['tts', 'local', 'model', 'supertonic', 'qwen', 'kokoro', 'huggingface', 'modelscope', 'download'],
    isAvailable: (ctx) => {
      const state = ctx.voiceSettings ?? useConfigStore.getState();
      return (state.showMessageTTSButtons || state.autoReadAloudEnabled) && state.voiceProvider === 'local';
    },
  },
  {
    id: 'voice.speech-recognition',
    page: 'voice',
    titleKey: 'settings.voice.page.section.speechRecognition',
    keywords: ['stt', 'dictation', 'voice input', 'transcribe', 'whisper', 'parakeet', 'qwen', 'microphone'],
  },
  {
    id: 'voice.dictation-auto-send',
    page: 'voice',
    titleKey: 'settings.voice.page.field.dictationAutoSend',
    descriptionKey: 'settings.voice.page.field.dictationAutoSendInfo',
    keywords: ['dictation', 'voice input', 'send', 'submit', 'automatic'],
  },
  {
    id: 'voice.tts-endpoint-path',
    page: 'voice',
    titleKey: 'settings.voice.page.field.endpointPath',
    descriptionKey: 'settings.voice.page.field.endpointPathHint',
    keywords: ['tts', 'read aloud', 'endpoint path', 'custom endpoint', 'resource path'],
    isAvailable: (ctx) => {
      const state = ctx.voiceSettings ?? useConfigStore.getState();
      return (state.showMessageTTSButtons || state.autoReadAloudEnabled) && state.voiceProvider === 'openai-compatible';
    },
  },
  {
    id: 'voice.stt-endpoint-path',
    page: 'voice',
    titleKey: 'settings.voice.page.field.endpointPath',
    descriptionKey: 'settings.voice.page.field.endpointPathHint',
    keywords: ['stt', 'dictation', 'endpoint path', 'custom endpoint', 'resource path'],
    isAvailable: (ctx) => {
      const state = ctx.voiceSettings ?? useConfigStore.getState();
      return state.dictationEnabled && state.sttProvider === 'openai-compatible';
    },
  },
  {
    id: 'tunnel.provider',
    page: 'remote-access',
    titleKey: 'settings.pialo.tunnel.field.provider',
    descriptionKey: 'settings.pialo.tunnel.description',
    keywords: ['remote access', 'cloudflare', 'ngrok', 'tailscale', 'tailnet'],
  },
  {
    id: 'tunnel.type',
    page: 'remote-access',
    titleKey: 'settings.pialo.tunnel.field.tunnelType',
    keywords: ['quick', 'managed remote', 'managed local', 'serve', 'funnel', 'https port'],
  },
  {
    id: 'tunnel.ttl',
    page: 'remote-access',
    titleKey: 'settings.pialo.tunnel.field.connectLinkTtl',
    descriptionKey: 'settings.pialo.tunnel.field.tunnelSessionTtl',
    keywords: ['expiry', 'expiration', 'session ttl', 'connect link ttl'],
  },
  {
    id: 'tunnel.managed-remote',
    page: 'remote-access',
    titleKey: 'settings.pialo.tunnel.section.savedManagedRemoteTunnels',
    keywords: ['cloudflare', 'hostname', 'token', 'managed remote'],
  },
  {
    id: 'tunnel.managed-local-config',
    page: 'remote-access',
    titleKey: 'settings.pialo.tunnel.field.configurationFile',
    descriptionKey: 'settings.pialo.tunnel.note.managedLocalUsesConfig',
    keywords: ['cloudflared', 'config', 'yaml', 'json', 'managed local'],
  },
  {
    id: 'tunnel.start',
    page: 'remote-access',
    titleKey: 'settings.pialo.tunnel.actions.startTunnel',
    descriptionKey: 'settings.pialo.tunnel.note.connectLinksOneTime',
    keywords: ['connect link', 'qr code', 'public url', 'remote access'],
  },
  {
    id: 'notifications.delivery',
    page: 'general',
    titleKey: 'settings.notifications.page.delivery.title',
    keywords: ['desktop notifications', 'system notifications'],
  },
  {
    id: 'notifications.events',
    page: 'general',
    titleKey: 'settings.notifications.page.events.title',
    keywords: ['completion', 'subtasks', 'errors', 'questions'],
  },
  {
    id: 'notifications.subagentErrors',
    page: 'general',
    titleKey: 'settings.notifications.page.events.subagentErrorsLabel',
    keywords: ['subagent', 'subagents', 'error', 'errors'],
  },
  {
    id: 'notifications.push',
    page: 'general',
    titleKey: 'settings.notifications.page.push.title',
    keywords: ['background', 'push'],
    isAvailable: (ctx) => ctx.isWeb && !ctx.isDesktop,
  },
  {
    id: 'about.tour',
    page: 'about',
    titleKey: 'tour.replay',
    keywords: ['tour', 'onboarding', 'walkthrough', 'welcome', 'guide', '导览', '引导'],
    isAvailable: (ctx) => !ctx.isMobile,
  },
  ] as const;

export const SETTINGS_ANCHOR_PAGES: ReadonlyMap<string, SettingsPageSlug> = new Map(
  SETTINGS_SEARCH_ITEMS.map((item) => [item.id, item.page] as const),
);

export const getAvailableSettingsAnchorPages = (ctx: SettingsSearchAvailabilityContext): ReadonlyMap<string, SettingsPageSlug> => new Map(
  SETTINGS_SEARCH_ITEMS.filter((item) => isSettingsAnchorAvailable(item.id, ctx)).map((item) => [item.id, item.page] as const),
);

const SETTINGS_SEARCH_ITEMS_BY_ID = new Map(SETTINGS_SEARCH_ITEMS.map((item) => [item.id, item] as const));

export const isSettingsAnchorAvailable = (anchorId: string, ctx: SettingsSearchAvailabilityContext): boolean => {
  const item = SETTINGS_SEARCH_ITEMS_BY_ID.get(anchorId);
  if (!item) return false;
  const page = getSettingsPageMeta(item.page);
  return Boolean(page) && (!page?.isAvailable || page.isAvailable(ctx)) && (!item.isAvailable || item.isAvailable(ctx));
};

interface BuildSettingsSearchResultsOptions {
  query: string;
  runtimeCtx: SettingsSearchAvailabilityContext;
  visiblePageSlugs?: SettingsPageSlug[];
  t: (key: I18nKey, params?: I18nParams) => string;
  getPageTitle: (slug: SettingsPageSlug) => string;
}

function normalizeSearchText(value: string): string {
  return value.trim().toLocaleLowerCase();
}

export function buildSettingsSearchResults({
  query,
  runtimeCtx,
  visiblePageSlugs,
  t,
  getPageTitle,
}: BuildSettingsSearchResultsOptions): SettingsSearchResult[] {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) {
    return [];
  }

  const allowedPages = visiblePageSlugs ? new Set<SettingsPageSlug>(visiblePageSlugs) : null;
  const terms = normalizedQuery.split(/\s+/).filter(Boolean);

  return SETTINGS_SEARCH_ITEMS.flatMap((item) => {
    if (allowedPages && !allowedPages.has(item.page)) {
      return [];
    }

    const pageMeta = getSettingsPageMeta(item.page);
    if (!pageMeta || (pageMeta.isAvailable && !pageMeta.isAvailable(runtimeCtx)) || (item.isAvailable && !item.isAvailable(runtimeCtx))) {
      return [];
    }

    const title = item.literalTitle !== undefined ? item.literalTitle : t(item.titleKey, item.titleParams);
    const description = item.descriptionKey ? t(item.descriptionKey, item.descriptionParams) : null;
    const tabTitle = isTabbedSettingsPage(item.page)
      ? t(settingsTabTitleKeyForAnchor(item.page, item.id))
      : '';
    const haystack = normalizeSearchText([
      title,
      description,
      getPageTitle(item.page),
      tabTitle,
      ...(item.keywords ?? []),
    ].filter(Boolean).join(' '));

    if (!terms.every((term) => haystack.includes(term))) {
      return [];
    }

    return [{
      ...item,
      title,
      description,
      pageTitle: getPageTitle(item.page),
    }];
  });
}
