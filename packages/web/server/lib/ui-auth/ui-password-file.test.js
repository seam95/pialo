import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { resolveStartupUiPassword } from './ui-password-file.js';

describe('resolveStartupUiPassword', () => {
  const tempDirs = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
    }
  });

  const makeTempFile = (content) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-pw-file-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'ui-password');
    fs.writeFileSync(file, content, { mode: 0o600 });
    return file;
  };

  it('reads a mounted password file and trims trailing newlines', async () => {
    const file = makeTempFile('s3cr3t-pass\r\n');
    await expect(resolveStartupUiPassword({ uiPasswordFile: file }, undefined)).resolves.toBe('s3cr3t-pass');
  });

  it('fails when the password file is missing, empty, whitespace-only, or not a regular file', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-pw-dir-'));
    tempDirs.push(dir);
    const missing = path.join(dir, 'missing');
    const empty = makeTempFile('');
    const whitespace = makeTempFile('   \n\t\n');

    await expect(resolveStartupUiPassword({ uiPasswordFile: '' }, undefined)).rejects.toThrow(/PIALO_UI_PASSWORD_FILE/);
    await expect(resolveStartupUiPassword({ uiPasswordFile: missing }, undefined)).rejects.toThrow(/PIALO_UI_PASSWORD_FILE/);
    await expect(resolveStartupUiPassword({ uiPasswordFile: dir }, undefined)).rejects.toThrow(/PIALO_UI_PASSWORD_FILE/);
    await expect(resolveStartupUiPassword({ uiPasswordFile: empty }, undefined)).rejects.toThrow(/blank/);
    await expect(resolveStartupUiPassword({ uiPasswordFile: whitespace }, undefined)).rejects.toThrow(/blank/);
  });

  it('falls back to explicit uiPassword or envPassword when no password file is configured', async () => {
    await expect(resolveStartupUiPassword({ uiPassword: 'direct' }, 'from-env')).resolves.toBe('direct');
    await expect(resolveStartupUiPassword({}, 'from-env')).resolves.toBe('from-env');
    await expect(resolveStartupUiPassword({}, undefined)).resolves.toBeNull();
  });
});
