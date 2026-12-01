import fs from 'node:fs';
import path from 'node:path';

export const readLinuxPackageType = (resourcesPath = process.resourcesPath) => {
  try {
    return fs.readFileSync(path.join(resourcesPath, 'package-type'), 'utf8').trim();
  } catch {
    return '';
  }
};

export const macAppBundlePath = (execPath = process.execPath, separator = path.sep) => {
  const parts = String(execPath || '').split(separator);
  const index = parts.findIndex((part) => part.toLowerCase().endsWith('.app'));
  if (index === -1) return null;
  return parts.slice(0, index + 1).join(separator) || separator;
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
