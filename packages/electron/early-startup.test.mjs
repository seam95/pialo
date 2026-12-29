import { afterAll, afterEach, beforeAll, expect, mock, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const workArea = { x: 0, y: 0, width: 1440, height: 1000 };
let displays = [{ workArea }];

const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

mock.module('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '' },
  BrowserWindow: class {},
  nativeTheme: {},
  protocol: {},
  screen: {
    getDisplayMatching: (rect) => displays.reduce((best, display) => (
      overlap(display.workArea, rect) > overlap(best.workArea, rect) ? display : best
    )),
    getPrimaryDisplay: () => displays[0],
  },
}));
const { buildMainWindowOptions, resolveMainWindowBounds } = await import('./early-startup.mjs');

const originalPlatform = process.platform;
const originalDataDir = process.env.PIALO_DATA_DIR;
let dataDir;

const setPlatform = (platform) => {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
};

const writeSettings = (settings) => {
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify(settings));
};

const mainWindowOptions = () => buildMainWindowOptions({ bounds: null, backgroundColor: '#000000', additionalArguments: [] });

beforeAll(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-early-startup-'));
  process.env.PIALO_DATA_DIR = dataDir;
});

afterEach(() => {
  displays = [{ workArea }];
  setPlatform(originalPlatform);
  fs.rmSync(path.join(dataDir, 'settings.json'), { force: true });
});

afterAll(() => {
  if (originalDataDir === undefined) delete process.env.PIALO_DATA_DIR;
  else process.env.PIALO_DATA_DIR = originalDataDir;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// Electron reads a present `frame: undefined` as false, so every case pins a
// boolean: only `true` gives the window the window manager's title bar.
test('Linux with the system title bar setting asks for the window manager frame', () => {
  setPlatform('linux');
  writeSettings({ desktopLinuxNativeFrame: true });
  const options = mainWindowOptions();
  expect(options.frame).toBe(true);
  expect(options.titleBarStyle).toBe('default');
});

test('Linux without the setting keeps the frameless window with the app title bar', () => {
  setPlatform('linux');
  const options = mainWindowOptions();
  expect(options.frame).toBe(false);
  expect(options.titleBarStyle).toBe('hidden');
});

test('Windows stays frameless even when the Linux setting is saved', () => {
  setPlatform('win32');
  writeSettings({ desktopLinuxNativeFrame: true });
  const options = mainWindowOptions();
  expect(options.frame).toBe(false);
  expect(options.titleBarStyle).toBe('hidden');
});

test('macOS keeps the hidden title bar with its traffic lights', () => {
  setPlatform('darwin');
  writeSettings({ desktopLinuxNativeFrame: true });
  const options = mainWindowOptions();
  expect(options.frame).toBe(false);
  expect(options.titleBarStyle).toBe('hidden');
  expect(options.trafficLightPosition).toEqual(expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }));
});

test('ignores the work-area size an older build saved while maximized', () => {
  writeSettings({
    desktopWindowState: { x: -7, y: -7, width: 1612, height: 1043, maximized: true, fullscreen: false },
  });
  expect(resolveMainWindowBounds()).toEqual({ bounds: { x: 0, y: 0, width: 1280, height: 800 }, maximized: true });
});

test('ignores a display size an older build saved while fullscreen', () => {
  writeSettings({
    desktopWindowState: { x: 0, y: 0, width: 1600, height: 1000, maximized: false, fullscreen: true },
  });
  expect(resolveMainWindowBounds()).toEqual({ bounds: { x: 0, y: 0, width: 1280, height: 800 }, maximized: false });
});

test('restores the windowed size saved while maximized', () => {
  writeSettings({
    desktopWindowState: { x: 120, y: 120, width: 1200, height: 800, maximized: true, fullscreen: false, boundsSource: 'normal' },
  });
  expect(resolveMainWindowBounds()).toEqual({ bounds: { x: 120, y: 120, width: 1200, height: 800 }, maximized: true });
});

test('restores a windowed size that predates the marker', () => {
  writeSettings({
    desktopWindowState: { x: 120, y: 120, width: 1200, height: 800, maximized: false, fullscreen: false },
  });
  expect(resolveMainWindowBounds()).toEqual({ bounds: { x: 120, y: 120, width: 1200, height: 800 }, maximized: false });
});

test('restores a small saved window at the restore floor', () => {
  writeSettings({
    desktopWindowState: { x: 120, y: 120, width: 800, height: 520, maximized: false, fullscreen: false, boundsSource: 'normal' },
  });
  expect(resolveMainWindowBounds()).toEqual({ bounds: { x: 120, y: 120, width: 900, height: 560 }, maximized: false });
});

test('keeps an older maximized window on its narrow display next to a wider one', () => {
  const portrait = { x: -600, y: 0, width: 600, height: 1000 };
  displays = [{ workArea }, { workArea: portrait }];
  writeSettings({
    desktopWindowState: { x: -600, y: 0, width: 600, height: 1000, maximized: true, fullscreen: false },
  });
  expect(resolveMainWindowBounds().bounds).toEqual({ x: -600, y: 0, width: 800, height: 800 });
});

test('configures app windows with sandbox enabled and the CommonJS preload', () => {
  const options = mainWindowOptions();
  expect(options.webPreferences.sandbox).toBe(true);
  expect(options.webPreferences.contextIsolation).toBe(true);
  expect(options.webPreferences.nodeIntegration).toBe(false);
  expect(path.basename(options.webPreferences.preload)).toBe('preload.cjs');
});

test('enables vibrancy and transparent background by default on macOS and disables them when turned off', () => {
  setPlatform('darwin');
  const enabled = mainWindowOptions();
  expect(enabled.visualEffectState).toBe('active');
  expect(enabled.vibrancy).toBe('sidebar');
  expect(enabled.backgroundColor).toBe('#00000000');
  expect(enabled.webPreferences.additionalArguments).toContain('--pialo-window-transparency=1');

  writeSettings({ desktopWindowTransparency: false });
  const disabled = mainWindowOptions();
  expect(disabled.visualEffectState).toBe('active');
  expect(disabled.vibrancy).toBeUndefined();
  expect(disabled.backgroundColor).toBe('#000000');
  expect(disabled.webPreferences.additionalArguments).toContain('--pialo-window-transparency=0');
});

test('leaves native window transparency off on Linux even when enabled in settings', () => {
  setPlatform('linux');
  writeSettings({ desktopWindowTransparency: true });
  const options = mainWindowOptions();
  expect(options.vibrancy).toBeUndefined();
  expect(options.backgroundMaterial).toBeUndefined();
  expect(options.backgroundColor).toBe('#000000');
  expect(options.webPreferences.additionalArguments).not.toContain('--pialo-window-transparency=1');
});
