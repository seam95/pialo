import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createSettingsFileState } from './settings-file-state.js';
import { writeSettingsFileAtomic } from './settings-file-replace.js';

const roots = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});

const setup = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-settings-state-'));
  roots.push(root);
  const setAside = [];
  const state = createSettingsFileState({
    fsPromises: fs,
    path,
    crypto,
    now: () => Date.parse('2026-05-06T07:08:09.000Z'),
    onSetAside: (name) => setAside.push(name),
  });
  return { root, state, setAside };
};

describe('settings file state', () => {
  it('returns the parsed document with a revision', async () => {
    const { root, state } = await setup();
    const file = path.join(root, 'settings.json');
    await fs.writeFile(file, '{"theme":"dark"}');

    const read = await state.read(file);

    expect(read.status).toBe('ok');
    expect(read.status === 'ok' ? read.document : null).toEqual({ theme: 'dark' });
    expect(read.revision.exists).toBe(true);
    expect(read.revision.size).toBeGreaterThan(0);
    expect(read.revision.hash).toHaveLength(64);
    expect(state.setAsideFiles()).toEqual([]);
  });

  it('reuses the accepted document while the text is unchanged', async () => {
    const { root, state } = await setup();
    const file = path.join(root, 'settings.json');
    await fs.writeFile(file, '{"theme":"dark"}');
    const first = await state.read(file);
    expect(first.status).toBe('ok');

    const second = await state.read(file);

    expect(second.status).toBe('ok');
    expect(second.status === 'ok' ? second.document : null).toEqual({ theme: 'dark' });
    expect(second.revision.hash).toBe(first.revision.hash);
  });

  it('a caller mutating the document does not poison the cache', async () => {
    const { root, state } = await setup();
    const file = path.join(root, 'settings.json');
    await fs.writeFile(file, '{"theme":"dark"}');
    const first = await state.read(file);
    if (first.status === 'ok') first.document.theme = 'mutated';

    const second = await state.read(file);

    expect(second.status === 'ok' ? second.document : null).toEqual({ theme: 'dark' });
  });

  it('re-reads the file after the text changes', async () => {
    const { root, state } = await setup();
    const file = path.join(root, 'settings.json');
    await fs.writeFile(file, '{"theme":"dark"}');
    await state.read(file);
    await fs.writeFile(file, '{"theme":"light"}');

    const read = await state.read(file);

    expect(read.status === 'ok' ? read.document : null).toEqual({ theme: 'light' });
  });

  it('reports a missing file without creating one', async () => {
    const { root, state } = await setup();

    const read = await state.read(path.join(root, 'settings.json'));

    expect(read.status).toBe('missing');
    expect(read.revision.exists).toBe(false);
    await expect(fs.stat(path.join(root, 'settings.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('reports non-empty invalid JSON without touching the file', async () => {
    const { root, state } = await setup();
    const file = path.join(root, 'settings.json');
    await fs.writeFile(file, '{ not json');

    const read = await state.read(file);

    expect(read.status).toBe('invalid');
    expect(await fs.readFile(file, 'utf8')).toBe('{ not json');
    expect(state.setAsideFiles()).toEqual([]);
  });

  it('sets a NUL-filled file aside and reports it missing', async () => {
    const { root, state, setAside } = await setup();
    const file = path.join(root, 'preferences.json');
    await fs.writeFile(file, Buffer.alloc(64));

    const read = await state.read(file);

    expect(read.status).toBe('missing');
    const damaged = await fs.readdir(root);
    expect(damaged).toEqual(['preferences.json.damaged-2026-05-06T07-08-09-000Z']);
    expect(setAside).toEqual(['preferences.json.damaged-2026-05-06T07-08-09-000Z']);
    expect(state.setAsideFiles()).toEqual(['preferences.json.damaged-2026-05-06T07-08-09-000Z']);
    expect(state.setAsideFiles()).toEqual([]);
  });

  it('sets a whitespace-only file aside', async () => {
    const { root, state } = await setup();
    const file = path.join(root, 'settings.json');
    await fs.writeFile(file, ' \n\t\0 ');

    expect((await state.read(file)).status).toBe('missing');
    expect((await fs.readdir(root)).some((name) => name.startsWith('settings.json.damaged-'))).toBe(true);
  });

  it('recovers instead of quarantining when a second read finds valid JSON', async () => {
    const { root, setAside } = await setup();
    const file = path.join(root, 'settings.json');
    await fs.writeFile(file, '{"theme":"dark"}');
    let reads = 0;
    const transientFs = {
      ...fs,
      readFile: async (target) => {
        reads += 1;
        return reads === 1 ? Buffer.alloc(0) : fs.readFile(target);
      },
    };
    const transientState = createSettingsFileState({
      fsPromises: transientFs,
      path,
      crypto,
      now: () => Date.parse('2026-05-06T07:08:09.000Z'),
      onSetAside: (name) => setAside.push(name),
    });

    const read = await transientState.read(file);
    expect(read.status).toBe('ok');
    expect(read.status === 'ok' ? read.document : null).toEqual({ theme: 'dark' });
    expect(setAside).toEqual([]);
  });

  it('does not quarantine a file when the confirmation read fails with a transient error', async () => {
    const { root, setAside } = await setup();
    const file = path.join(root, 'settings.json');
    await fs.writeFile(file, '{"theme":"dark"}');
    let reads = 0;
    const flakyFs = {
      ...fs,
      readFile: async () => {
        reads += 1;
        if (reads === 1) return Buffer.alloc(0);
        throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      },
    };
    const state = createSettingsFileState({
      fsPromises: flakyFs,
      path,
      crypto,
      now: () => Date.parse('2026-05-06T07:08:09.000Z'),
      onSetAside: (name) => setAside.push(name),
    });

    await expect(state.read(file)).rejects.toMatchObject({ code: 'EBUSY' });
    expect(setAside).toEqual([]);
    expect((await fs.readdir(root))).toEqual(['settings.json']);
  });

  it('reads settings saved with a leading UTF-8 byte order mark', async () => {
    const { root, state } = await setup();
    const file = path.join(root, 'settings.json');
    await fs.writeFile(file, '\uFEFF' + JSON.stringify({ lightThemeId: 'from-bom' }));

    const read = await state.read(file);
    expect(read.status).toBe('ok');
    expect(read.status === 'ok' ? read.document : null).toEqual({ lightThemeId: 'from-bom' });
  });

  it('rechecks under the recovery lock before setting a blank file aside', async () => {
    const { root, setAside } = await setup();
    const file = path.join(root, 'preferences.json');
    await fs.writeFile(file, '\0');
    const replacement = { version: 1, fields: { darkThemeId: { value: 'replacement', updatedAt: 2 } } };
    let lockCalls = 0;
    const state = createSettingsFileState({
      fsPromises: fs,
      path,
      crypto,
      onSetAside: (name) => setAside.push(name),
      withRecoveryLock: async (_filePath, task) => {
        lockCalls += 1;
        await fs.writeFile(file, JSON.stringify(replacement));
        return task();
      },
    });

    const read = await state.read(file);
    expect(lockCalls).toBe(1);
    expect(read.status).toBe('ok');
    expect(read.status === 'ok' ? read.document : null).toEqual(replacement);
    expect(setAside).toEqual([]);
  });

  it('preserves a symbolic link when writing settings atomically', async () => {
    const { root } = await setup();
    const targetDir = path.join(root, 'dotfiles');
    await fs.mkdir(targetDir, { recursive: true });
    const target = path.join(targetDir, 'settings.json');
    const link = path.join(root, 'settings.json');
    await fs.writeFile(target, '{"theme":"light"}');
    await fs.symlink(target, link);

    const written = await writeSettingsFileAtomic({ filePath: link, text: '{"theme":"dark"}', fsPromises: fs });

    expect(written).toBe(await fs.realpath(target));
    expect((await fs.lstat(link)).isSymbolicLink()).toBe(true);
    expect(await fs.readFile(target, 'utf8')).toBe('{"theme":"dark"}');
  });

  it('writes through a dangling symbolic link without replacing the link', async () => {
    const { root } = await setup();
    const target = path.join(root, 'nested', 'settings.json');
    const link = path.join(root, 'settings.json');
    await fs.symlink(path.join('nested', 'settings.json'), link);

    await writeSettingsFileAtomic({ filePath: link, text: '{"theme":"dark"}', fsPromises: fs });

    expect((await fs.lstat(link)).isSymbolicLink()).toBe(true);
    expect(await fs.readFile(target, 'utf8')).toBe('{"theme":"dark"}');
  });
});
