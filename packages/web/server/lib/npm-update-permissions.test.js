import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getNpmUpdatePermissionError } from './npm-update-permissions.js';

describe('npm update permissions', () => {
  it('returns null for non-npm package managers', () => {
    expect(getNpmUpdatePermissionError('pnpm')).toBeNull();
    expect(getNpmUpdatePermissionError('bun')).toBeNull();
  });
});

describe.skipIf(process.platform !== 'linux' || process.getuid?.() === 0)('Linux npm update permissions', () => {
  let prefix;
  let binDir;
  let scopeDir;

  beforeEach(() => {
    prefix = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-npm-update-'));
    binDir = path.join(prefix, 'bin');
    scopeDir = path.join(prefix, 'lib', 'node_modules', '@pialo');
    for (const name of Object.keys(process.env)) {
      if (name.toLowerCase().startsWith('npm_config_')) vi.stubEnv(name, undefined);
    }
    vi.stubEnv('npm_config_prefix', prefix);
    vi.stubEnv('npm_config_userconfig', path.join(prefix, 'user.npmrc'));
    vi.stubEnv('npm_config_globalconfig', path.join(prefix, 'global.npmrc'));
    vi.stubEnv('npm_config_bin_links', 'false');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    for (const directory of [binDir, scopeDir]) {
      if (fs.existsSync(directory)) fs.chmodSync(directory, 0o755);
    }
    fs.rmSync(prefix, { recursive: true, force: true });
  });

  it('names the bin folder when npm must replace an existing link', () => {
    fs.mkdirSync(binDir);
    fs.mkdirSync(scopeDir, { recursive: true });
    const entry = path.join(scopeDir, 'cli.js');
    fs.writeFileSync(entry, '');
    fs.symlinkSync(entry, path.join(binDir, 'pialo'));
    fs.chmodSync(binDir, 0o555);

    expect(getNpmUpdatePermissionError('npm')).toEqual({
      directory: binDir,
      message: `Can't write to ${binDir}.\nRun the update as root: sudo pialo update`,
    });
  });

  it('names the package parent when bin linking is off and there is no old link', () => {
    fs.mkdirSync(binDir);
    fs.mkdirSync(scopeDir, { recursive: true });
    fs.chmodSync(binDir, 0o555);
    fs.chmodSync(scopeDir, 0o555);

    expect(getNpmUpdatePermissionError('npm')?.directory).toBe(scopeDir);
  });

  it('does not refuse when the install folders do not exist yet', () => {
    expect(getNpmUpdatePermissionError('npm')).toBeNull();
  });

  it('checks the running custom npm prefix instead of the default prefix', () => {
    const customPrefix = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-custom-prefix-'));
    const customBin = path.join(customPrefix, 'bin');
    const customPackage = path.join(customPrefix, 'lib', 'node_modules', '@pialo', 'web');
    fs.mkdirSync(customBin, { recursive: true });
    fs.mkdirSync(customPackage, { recursive: true });
    fs.writeFileSync(path.join(customBin, 'pialo'), '');
    fs.chmodSync(customBin, 0o555);
    try {
      expect(getNpmUpdatePermissionError('npm', { packagePath: customPackage })).toEqual({
        directory: customBin,
        message: `Can't write to ${customBin}.\nRun the update as root: sudo pialo update`,
      });
    } finally {
      fs.chmodSync(customBin, 0o755);
      fs.rmSync(customPrefix, { recursive: true, force: true });
    }
  });
});
