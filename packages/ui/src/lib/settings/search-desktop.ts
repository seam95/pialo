import { RENDERER_DIAGNOSTICS_ENABLED } from '@/lib/diagnostics/feature';
import type { SettingsSearchAvailabilityContext, SettingsSearchItem } from './search';

const isRendererDiagnosticsAvailable = (ctx: SettingsSearchAvailabilityContext): boolean =>
  RENDERER_DIAGNOSTICS_ENABLED && ctx.isDesktop && ctx.isDesktopLocalOrigin && !ctx.isMobile;

export const DESKTOP_SEARCH_ITEMS: readonly SettingsSearchItem[] = [
  {
    id: 'sessions.desktop-launch-at-login',
    page: 'general',
    titleKey: 'settings.pialo.desktopNetwork.field.launchAtLogin',
    descriptionKey: 'settings.pialo.desktopNetwork.field.launchAtLoginDescription',
    keywords: ['desktop', 'startup', 'login', 'launch', 'background', 'autostart'],
    isAvailable: (ctx) => ctx.isDesktopLocalOrigin,
  },
  {
    id: 'sessions.desktop-linux-native-frame',
    page: 'general',
    titleKey: 'settings.pialo.desktopNetwork.field.linuxNativeFrame',
    descriptionKey: 'settings.pialo.desktopNetwork.field.linuxNativeFrameDescription',
    keywords: ['desktop', 'linux', 'title bar', 'titlebar', 'window', 'frame', 'decorations', 'gnome', 'kde'],
    isAvailable: (ctx) => ctx.isDesktopLocalOrigin && ctx.isLinux,
  },
  {
    id: 'sessions.desktop-minimize-to-tray',
    page: 'general',
    titleKey: 'settings.pialo.desktopNetwork.field.minimizeToTray',
    descriptionKey: 'settings.pialo.desktopNetwork.field.minimizeToTrayDescription',
    keywords: ['desktop', 'tray', 'system tray', 'minimize', 'close', 'background', 'windows', 'linux'],
    isAvailable: (ctx) => ctx.isDesktopLocalOrigin && (ctx.isWindows || ctx.isLinux),
  },
  {
    id: 'sessions.desktop-keep-server-running',
    page: 'general',
    titleKey: 'settings.pialo.desktopServer.field.keepRunning',
    descriptionKey: 'settings.pialo.desktopServer.field.keepRunningDescription',
    keywords: ['desktop', 'server', 'background', 'quit', 'keep', 'running', 'service', 'relay', '后台', '常驻'],
    isAvailable: (ctx) => ctx.isDesktopLocalOrigin,
  },
  {
    id: 'sessions.desktop-auto-update',
    page: 'general',
    titleKey: 'settings.pialo.desktopUpdate.field.autoDownload',
    descriptionKey: 'settings.pialo.desktopUpdate.field.autoDownloadDescription',
    keywords: ['desktop', 'update', 'download', 'auto', 'background', '更新', '自动下载'],
    isAvailable: (ctx) => ctx.isDesktopLocalOrigin,
  },
  {
    id: 'sessions.desktop-keep-awake',
    page: 'general',
    titleKey: 'settings.pialo.desktopNetwork.field.keepAwake',
    descriptionKey: 'settings.pialo.desktopNetwork.field.keepAwakeDescription',
    keywords: ['desktop', 'sleep', 'awake', 'power', 'battery', 'plugged', 'working', 'server', 'mobile', 'phone'],
    isAvailable: (ctx) => ctx.isDesktopLocalOrigin,
  },
  {
    id: 'sessions.desktop-ui-password',
    page: 'remote-access',
    titleKey: 'settings.pialo.desktopPassword.field.password',
    descriptionKey: 'settings.pialo.desktopPassword.field.passwordDescription',
    keywords: ['desktop', 'password', 'auth', 'login'],
    isAvailable: (ctx) => ctx.isDesktopLocalOrigin,
  },
  {
    id: 'sessions.desktop-lan-access',
    page: 'remote-access',
    titleKey: 'settings.pialo.desktopNetwork.field.allowLanAccess',
    descriptionKey: 'settings.pialo.desktopNetwork.field.allowLanAccessDescription',
    keywords: ['desktop', 'lan', 'network', 'phone', 'tablet'],
    isAvailable: (ctx) => ctx.isDesktopLocalOrigin,
  },
  {
    id: 'general.desktop-renderer-watchdog',
    page: 'general',
    titleKey: 'settings.pialo.rendererDiagnostics.field.watchdog',
    descriptionKey: 'settings.pialo.rendererDiagnostics.field.watchdogInfo',
    keywords: ['desktop', 'diagnostics', 'renderer', 'heartbeat', 'memory', 'cpu', 'freeze', 'stall', 'hang', '诊断', '卡死', '内存'],
    isAvailable: isRendererDiagnosticsAvailable,
  },
  {
    id: 'general.desktop-auto-heap-snapshots',
    page: 'general',
    titleKey: 'settings.pialo.rendererDiagnostics.field.autoHeapSnapshots',
    descriptionKey: 'settings.pialo.rendererDiagnostics.field.autoHeapSnapshotsInfo',
    keywords: ['desktop', 'diagnostics', 'heap', 'snapshot', 'memory', 'automatic', '堆快照', '内存'],
    isAvailable: isRendererDiagnosticsAvailable,
  },
  {
    id: 'general.desktop-create-heap-snapshot',
    page: 'general',
    titleKey: 'settings.pialo.rendererDiagnostics.actions.createHeapSnapshot',
    descriptionKey: 'settings.pialo.rendererDiagnostics.confirm.manualMessage',
    keywords: ['desktop', 'diagnostics', 'heap', 'snapshot', 'memory', 'dump', '堆快照', '内存'],
    isAvailable: isRendererDiagnosticsAvailable,
  },
];
