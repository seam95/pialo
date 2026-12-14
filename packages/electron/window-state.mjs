const SAVED_BOUNDS_SOURCE = 'normal';

const usableBounds = (bounds) => Boolean(
  bounds
  && Number.isFinite(bounds.x)
  && Number.isFinite(bounds.y)
  && bounds.width > 0
  && bounds.height > 0,
);

export const savedWindowBoundsAreNormal = (saved) => (
  !saved
  || (saved.maximized !== true && saved.fullscreen !== true)
  || saved.boundsSource === SAVED_BOUNDS_SOURCE
);

const lastWindowedBounds = new WeakMap();

export const recordWindowedBounds = (browserWindow) => {
  if (!browserWindow || browserWindow.isDestroyed?.() || browserWindow.isMinimized?.() === true) return;
  if (browserWindow.isMaximized?.() || browserWindow.isFullScreen?.()) return;
  const normalBounds = browserWindow.getNormalBounds?.();
  const bounds = usableBounds(normalBounds) ? normalBounds : browserWindow.getBounds?.();
  if (!usableBounds(bounds)) return;
  lastWindowedBounds.set(browserWindow, { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
};

const readWindowedBounds = (browserWindow) => {
  const windowed = !browserWindow.isMaximized() && !browserWindow.isFullScreen();
  if (!windowed && process.platform === 'darwin' && lastWindowedBounds.has(browserWindow)) {
    return { ...lastWindowedBounds.get(browserWindow) };
  }
  const normalBounds = browserWindow.getNormalBounds();
  const bounds = usableBounds(normalBounds) || !windowed ? normalBounds : browserWindow.getBounds();
  if (!usableBounds(bounds)) return null;
  const result = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
  if (windowed && browserWindow.isMinimized?.() !== true) lastWindowedBounds.set(browserWindow, result);
  return { ...result };
};

const getWindowStateSnapshot = (browserWindow, { minWidth, minHeight }) => {
  if (browserWindow.isMinimized()) return null;

  const bounds = readWindowedBounds(browserWindow);
  if (!bounds) return null;

  return {
    x: bounds.x,
    y: bounds.y,
    width: Math.max(bounds.width, minWidth),
    height: Math.max(bounds.height, minHeight),
    maximized: browserWindow.isMaximized(),
    fullscreen: browserWindow.isFullScreen(),
    boundsSource: SAVED_BOUNDS_SOURCE,
  };
};

export const persistMainWindowState = async ({
  browserWindow,
  mainWindowId,
  minWidth,
  minHeight,
  mutateSettingsRoot,
}) => {
  if (!browserWindow || browserWindow.isDestroyed()) return;
  if (browserWindow.id !== mainWindowId) return;

  const windowState = getWindowStateSnapshot(browserWindow, { minWidth, minHeight });
  if (!windowState) return;

  await mutateSettingsRoot((root) => {
    root.desktopWindowState = windowState;
  });
};
