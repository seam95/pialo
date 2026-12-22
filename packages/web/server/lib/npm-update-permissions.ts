import fs from 'node:fs';
import path from 'node:path';
import { getNpmGlobalInstallPrefix, getNpmGlobalNodeModulesRoot, getNpmPrefixArgs } from './npm-install-prefix.js';
import { getCommandOutput } from './package-manager-probe.js';
import { getWebPackagePaths } from './web-package-paths.js';

export interface NpmUpdatePermissionCheckOptions {
  packagePath?: string;
}

function isWriteAccessDenied(directory: string) {
  try {
    fs.accessSync(directory, fs.constants.W_OK | fs.constants.X_OK);
    return false;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EACCES';
  }
}

export function getNpmUpdatePermissionError(pm: string, options: NpmUpdatePermissionCheckOptions = {}) {
  if (pm !== 'npm' || process.platform !== 'linux' || process.getuid?.() === 0) return null;

  const packagePath = options.packagePath ?? getWebPackagePaths().root;
  const customPrefix = getNpmGlobalInstallPrefix(packagePath);
  const prefix = customPrefix ?? getCommandOutput('npm', ['prefix', '-g']);
  if (!prefix || !path.isAbsolute(prefix)) return null;

  const prefixArgs = customPrefix ? ['--prefix', customPrefix] : getNpmPrefixArgs('npm', packagePath);
  const binDir = path.join(prefix, 'bin');
  let directory: string;
  if (isWriteAccessDenied(binDir) && (
    fs.existsSync(path.join(binDir, 'pialo'))
    || getCommandOutput('npm', ['config', 'get', 'bin-links', '--global', ...prefixArgs]) !== 'false'
  )) {
    directory = binDir;
  } else {
    const globalRoot = customPrefix
      ? getNpmGlobalNodeModulesRoot(customPrefix)
      : getCommandOutput('npm', ['root', '-g']);
    if (!globalRoot || !path.isAbsolute(globalRoot)) return null;
    const scopeDir = path.join(globalRoot, '@pialo');
    if (!isWriteAccessDenied(scopeDir)) return null;
    directory = scopeDir;
  }

  return { directory, message: `Can't write to ${directory}.\nRun the update as root: sudo pialo update` };
}
