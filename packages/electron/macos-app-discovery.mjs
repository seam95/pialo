import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const JETBRAINS_APP_IDS = new Set([
  'pycharm',
  'intellij',
  'webstorm',
  'phpstorm',
  'rider',
  'rustrover',
  'android-studio',
]);

const CLI_BY_APP_ID = {
  vscode: 'code',
  cursor: 'cursor',
  vscodium: 'codium',
  windsurf: 'windsurf',
  zed: 'zed',
};

// Terminals take the project directory itself. Winc is an editor and registers
// public.folder, so it needs no entry here.
const TERMINAL_APP_IDS = new Set([
  'terminal',
  'iterm2',
  'ghostty',
  'otty',
  'warp',
  'wezterm',
  'alacritty',
  'kitty',
  'tabby',
  'hyper',
]);

export const appBundleSearchDirs = () => [
  '/Applications',
  '/System/Applications',
  '/System/Applications/Utilities',
  path.join(os.homedir(), 'Applications'),
];

/**
 * The bundle's own CLI, for an app that registers no document type of its own.
 * Otty is one: `open -a Otty <dir>` cannot pass it a directory, while the
 * `otty-cli open <dir>` inside its bundle can.
 */
export const resolveBundledAppCli = (appName, cliName, searchDirs = appBundleSearchDirs()) => {
  const bundleName = appName.endsWith('.app') ? appName : `${appName}.app`;
  for (const dir of searchDirs) {
    const cliPath = path.join(dir, bundleName, 'Contents', 'MacOS', cliName);
    if (fs.existsSync(cliPath)) return cliPath;
  }
  return null;
};

const terminalSpec = ({ appId, appName, directory, searchDirs }) => {
  // Keyed by id, not by bundle name: the display name is translation-facing and
  // may change, while the id is what openInApps.ts and the shell share.
  if (appId === 'otty') {
    const cli = resolveBundledAppCli(appName, 'otty-cli', searchDirs);
    if (cli) return [{ program: cli, args: ['open', directory] }];
  }
  return [{ program: 'open', args: ['-a', appName, directory] }];
};

export const buildMacOpenProjectSpecs = ({ projectPath, appId, appName, searchDirs }) => {
  if (appId === 'finder') {
    return [{ program: 'open', args: [projectPath] }];
  }

  if (TERMINAL_APP_IDS.has(appId)) {
    return terminalSpec({ appId, appName, directory: projectPath, searchDirs });
  }

  const specs = [];

  const cli = CLI_BY_APP_ID[appId];
  if (cli) {
    specs.push({ program: cli, args: ['-n', projectPath] });
  }

  if (JETBRAINS_APP_IDS.has(appId)) {
    specs.push({ program: 'open', args: ['-na', appName, '--args', projectPath] });
  }

  specs.push({ program: 'open', args: ['-a', appName, projectPath] });
  return specs;
};

export const buildMacOpenFileSpecs = ({ filePath, appId, appName, searchDirs }) => {
  if (appId === 'finder') {
    return [{ program: 'open', args: ['-R', filePath] }];
  }

  const parentDir = path.dirname(filePath);
  if (TERMINAL_APP_IDS.has(appId)) {
    return terminalSpec({ appId, appName, directory: parentDir, searchDirs });
  }

  const specs = [];

  const cli = CLI_BY_APP_ID[appId];
  if (cli) {
    specs.push({ program: cli, args: [filePath] });
  }

  specs.push({ program: 'open', args: ['-a', appName, filePath] });
  return specs;
};
