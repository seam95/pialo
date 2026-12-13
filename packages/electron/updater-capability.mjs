import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DIRECT_CONTENTS_KEY = 'SquirrelMacEnableDirectContentsWrite';

const isWritable = (access, target) => {
  try {
    access(target, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

const listMacosEntries = (targets) => execFileSync('/bin/ls', ['-ldenO', '--', ...targets], { encoding: 'utf8' });

const hasPlainPermissions = (list, targets) => {
  const lines = list(targets).split('\n').filter((line) => line.trim() !== '');
  if (lines.length !== targets.length) return false;
  return lines.every((line) => {
    const [mode = '', , , , flags] = line.trim().split(/\s+/);
    return mode.length >= 10 && !/[tT]/.test(mode[9]) && flags === '-';
  });
};

export const enableMacosDirectContentsUpdates = ({
  app,
  systemPreferences,
  platform = process.platform,
  access = fs.accessSync,
  realpath = fs.realpathSync,
  list = listMacosEntries,
}) => {
  if (platform !== 'darwin') return false;

  try {
    if (systemPreferences.getUserDefault(DIRECT_CONTENTS_KEY, 'string') !== '') return false;

    const contentsPath = realpath(path.dirname(path.dirname(app.getPath('exe'))));
    const bundlePath = path.dirname(contentsPath);
    if (path.basename(contentsPath) !== 'Contents' || path.extname(bundlePath).toLowerCase() !== '.app') return false;
    if (!isWritable(access, bundlePath) || !isWritable(access, contentsPath)) return false;
    if (isWritable(access, path.dirname(bundlePath))) return false;
    if (!hasPlainPermissions(list, [bundlePath, contentsPath])) return false;

    systemPreferences.setUserDefault(DIRECT_CONTENTS_KEY, 'boolean', true);
    return true;
  } catch {
    return false;
  }
};

export const readLinuxPackageType = (resourcesPath = process.resourcesPath) => {
  try {
    return fs.readFileSync(path.join(resourcesPath, 'package-type'), 'utf8').trim();
  } catch {
    return '';
  }
};

export const macAppBundlePath = (execPath = process.execPath, separator = path.sep) => {
  const parts = String(execPath || '').split(separator);
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    if (parts[index].toLowerCase().endsWith('.app') && parts[index + 1] === 'Contents') {
      return parts.slice(0, index + 1).join(separator) || separator;
    }
  }
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    if (parts[index].toLowerCase().endsWith('.app')) {
      return parts.slice(0, index + 1).join(separator) || separator;
    }
  }
  return null;
};

export const inspectMacCodeSignature = ({
  platform = process.platform,
  packaged,
  execPath = process.execPath,
  runCodesign = (targetPath) => spawnSync('/usr/bin/codesign', ['-dv', '--verbose=2', '--', targetPath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 5000,
  }),
} = {}) => {
  if (platform !== 'darwin' || !packaged) {
    return { supported: true, adhoc: false, signed: true };
  }
  const bundlePath = macAppBundlePath(execPath);
  if (!bundlePath) {
    return { supported: false, adhoc: false, signed: false };
  }
  try {
    const result = runCodesign(bundlePath);
    if (!result || result.error) {
      return { supported: true, adhoc: false, signed: true };
    }
    const output = `${result.stdout || ''}\n${result.stderr || ''}`;
    if (result.status !== 0) {
      return { supported: false, adhoc: false, signed: false };
    }
    if (/^Authority=/m.test(output)) {
      return { supported: true, adhoc: false, signed: true };
    }
    if (/^Signature=adhoc\b/m.test(output) || /flags=[^(\n]*\([^)]*\badhoc\b/i.test(output)) {
      return { supported: false, adhoc: true, signed: true };
    }
    return { supported: false, adhoc: false, signed: false };
  } catch {
    return { supported: true, adhoc: false, signed: true };
  }
};

export const assertMacUpdaterWritable = ({
  platform = process.platform,
  packaged,
  execPath = process.execPath,
  access = fs.accessSync,
} = {}) => {
  if (platform !== 'darwin' || !packaged) return null;
  const bundlePath = macAppBundlePath(execPath);
  if (!bundlePath) {
    throw new Error('Desktop update requires the packaged Pialo.app bundle');
  }
  try {
    access(bundlePath, fs.constants.W_OK);
  } catch {
    throw new Error(
      `Pialo.app is not writable at ${bundlePath}. Move it to a writable location or grant write permission before updating.`,
    );
  }
  return bundlePath;
};

export const assertUpdaterCapability = ({
  platform = process.platform,
  packaged,
  appImagePath = process.env.APPIMAGE,
  packageType = readLinuxPackageType(),
  access = fs.accessSync,
  stat = fs.statSync,
} = {}) => {
  if (platform !== 'linux' || !packaged) return;

  if (!appImagePath) {
    if (packageType === 'deb' || packageType === 'rpm') return;
    throw new Error(
      'Updates require the packaged Linux AppImage, .deb or .rpm. Start Pialo from its .AppImage file or install a package, not an extracted or repackaged copy.',
    );
  }
  if (!path.isAbsolute(appImagePath)) {
    throw new Error(`Updates require APPIMAGE to be an absolute path, got: ${appImagePath}`);
  }

  try {
    if (!stat(appImagePath).isFile()) throw new Error('not a file');
  } catch {
    throw new Error(`The running AppImage cannot be found at ${appImagePath}. Start Pialo from a valid .AppImage file.`);
  }

  try {
    access(appImagePath, fs.constants.W_OK);
  } catch {
    throw new Error(
      `The AppImage is not writable at ${appImagePath}. Move it to a writable location or grant write permission before updating.`,
    );
  }
};
