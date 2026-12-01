import type { SettingsSearchItem } from './search';

export const PI_SETTINGS_SEARCH_ITEMS: readonly SettingsSearchItem[] = [
  {
    id: 'sessions.compaction-auto',
    page: 'chat',
    titleKey: 'settings.pi.compaction.auto',
    descriptionKey: 'settings.pi.compaction.autoInfo',
    keywords: ['compaction', 'compact', 'auto', 'automatic', 'context limit', 'summary', 'overflow', '压缩'],
  },
  {
    id: 'sessions.compaction-buffer',
    page: 'chat',
    titleKey: 'settings.pi.compaction.buffer',
    descriptionKey: 'settings.pi.compaction.bufferInfo',
    keywords: ['compaction', 'compact', 'buffer', 'threshold', 'context limit', 'context window', 'summary', 'tokens', '预留'],
  },
  {
    id: 'sessions.compaction-keep',
    page: 'chat',
    titleKey: 'settings.pi.compaction.keep',
    descriptionKey: 'settings.pi.compaction.keepInfo',
    keywords: ['compaction', 'compact', 'keep', 'recent', 'tail', 'summary', 'tokens', '保留'],
  },
  {
    id: 'providers.transport',
    page: 'providers',
    titleKey: 'settings.pi.transport.label',
    descriptionKey: 'settings.pi.transport.info',
    keywords: ['transport', 'sse', 'websocket', 'streaming', 'connection', '传输', '连接'],
  },
  {
    id: 'providers.retry-enabled',
    page: 'providers',
    titleKey: 'settings.pi.retry.enabled',
    descriptionKey: 'settings.pi.retry.enabledInfo',
    keywords: ['retry', 'failed', 'request', 'temporary error', '重试'],
  },
  {
    id: 'providers.retry-max-retries',
    page: 'providers',
    titleKey: 'settings.pi.retry.maxRetries',
    descriptionKey: 'settings.pi.retry.maxRetriesInfo',
    keywords: ['retry', 'attempts', 'max', 'request', '重试', '次数'],
  },
  {
    id: 'providers.host-environment',
    page: 'providers',
    titleKey: 'settings.environment.user.title',
    keywords: ['environment', 'variables', 'agent', 'host', '环境变量', '变量'],
  },
  {
    id: 'general.pi-shell-path',
    page: 'general',
    titleKey: 'settings.pi.runtime.shellPath',
    descriptionKey: 'settings.pi.runtime.shellPathInfo',
    keywords: ['shell', 'path', 'bash', 'zsh', 'command', 'terminal', 'pi', '终端', '路径'],
  },
  {
    id: 'general.pi-npm-command',
    page: 'general',
    titleKey: 'settings.pi.runtime.npmCommand',
    descriptionKey: 'settings.pi.runtime.npmCommandInfo',
    keywords: ['npm', 'pnpm', 'bun', 'package manager', 'install', 'command', 'pi', '安装', '命令'],
  },
];
