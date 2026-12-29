import { attachWindowsAcrylic, supportsAcrylic } from './windows-acrylic.mjs';

const backdrops = new Map();

export const supportsWindowTransparency = (platform = process.platform) => (
  platform === 'darwin' || (platform === 'win32' && supportsAcrylic())
);

export const isNativeWindowVisible = (window) => Boolean(
  window && !window.isDestroyed() && window.isVisible() && !window.isMinimized(),
);

function attachMacVibrancy(window, initialEnabled, resolveOpaqueBackground) {
  let enabled = initialEnabled;
  return (next) => {
    if (enabled === next || window.isDestroyed()) return;
    enabled = next;
    window.setBackgroundColor(enabled ? '#00000000' : resolveOpaqueBackground());
    window.setVibrancy(enabled ? 'sidebar' : null);
  };
}

export function applyWindowTransparencyToAll(enabled) {
  for (const [owner, entry] of backdrops) {
    if (owner.isDestroyed()) continue;
    entry.update(enabled);
    entry.emit(owner, 'pialo:window-transparency', enabled);
  }
}

export async function handleWindowTransparencyCommand({ command, args, readSettingsRoot, mutateSettingsRoot }) {
  const supported = supportsWindowTransparency();
  if (command === 'desktop_get_window_transparency') {
    return {
      supported,
      enabled: supported && readSettingsRoot().desktopWindowTransparency !== false,
    };
  }
  if (!supported) return { supported: false, enabled: false };
  const enabled = args?.enabled;
  if (enabled !== true && enabled !== false) {
    throw new Error('Boolean enabled value is required');
  }
  await mutateSettingsRoot((root) => {
    root.desktopWindowTransparency = enabled;
  });
  applyWindowTransparencyToAll(enabled);
  return { supported: true, enabled };
}

export const attachWindowEvents = (window, emit, platform = process.platform, desktop) => {
  const reportVisibility = () => emit(window, 'pialo:window-visibility', isNativeWindowVisible(window));
  for (const event of ['show', 'hide', 'minimize', 'restore']) window.on(event, reportVisibility);

  if (desktop && supportsWindowTransparency(platform)) {
    const enabled = desktop.readSettingsRoot().desktopWindowTransparency !== false;
    const resolveOpaqueBackground = desktop.resolveOpaqueBackground ?? (() => '#120f0e');
    const update = platform === 'win32'
      ? attachWindowsAcrylic(window, enabled, resolveOpaqueBackground)
      : attachMacVibrancy(window, enabled, resolveOpaqueBackground);
    backdrops.set(window, { update, emit });
    window.once('closed', () => backdrops.delete(window));
  }

  if (platform === 'darwin') {
    const reportLayoutChange = () => emit(window, 'pialo:window-resized');
    for (const event of ['resize', 'enter-full-screen', 'leave-full-screen']) {
      window.on(event, reportLayoutChange);
    }
  }
};
