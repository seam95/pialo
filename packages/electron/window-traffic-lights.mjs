import { macTrafficLightPositionForHeader } from './macos-titlebar.mjs';

const MAX_HEADER_HEIGHT = 200;

const applyMacTrafficLightPosition = (browserWindow) => {
  if (browserWindow.isDestroyed()) return;
  try {
    const position = macTrafficLightPositionForHeader(browserWindow.__pialoHeaderHeight);
    if (browserWindow.setWindowButtonPosition) {
      browserWindow.setWindowButtonPosition(position);
    } else {
      browserWindow.setTrafficLightPosition?.(position);
    }
  } catch {}
};

const refreshMacTrafficLights = (browserWindow) => {
  if (browserWindow.isDestroyed()) return;
  try {
    browserWindow.setWindowButtonVisibility(true);
  } catch {}
  applyMacTrafficLightPosition(browserWindow);
};

export const attachMacTrafficLightRefreshers = (browserWindow, { restore = false } = {}) => {
  if (process.platform !== 'darwin') return;
  const refresh = () => refreshMacTrafficLights(browserWindow);
  if (restore) {
    browserWindow.on('minimize', refresh);
    browserWindow.on('restore', () => {
      refresh();
      setTimeout(refresh, 250);
    });
  }
  for (const event of ['show', 'focus', 'leave-full-screen']) browserWindow.on(event, refresh);
  browserWindow.webContents?.on('did-navigate', () => {
    browserWindow.__pialoHeaderHeight = undefined;
    applyMacTrafficLightPosition(browserWindow);
  });
};

export const setMacTrafficLightHeaderHeight = (browserWindow, height) => {
  if (process.platform !== 'darwin' || !browserWindow || browserWindow.isDestroyed()) return null;
  if (!Number.isFinite(height) || height <= 0 || height > MAX_HEADER_HEIGHT) {
    throw new Error('Invalid header height');
  }
  browserWindow.__pialoHeaderHeight = height;
  applyMacTrafficLightPosition(browserWindow);
  return null;
};
