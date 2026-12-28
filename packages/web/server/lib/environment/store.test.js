import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createEnvironmentStore, EnvironmentPatchError, EnvironmentStoreError } from './store.js';

describe('environment store', () => {
  let directory;
  let filePath;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-environment-'));
    filePath = path.join(directory, 'environment.json');
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('answers names only and keeps values in a 0600 file', async () => {
    const store = createEnvironmentStore({ filePath });
    expect(await store.updateUser({ variables: { API_TOKEN: 'secret', DEBUG: '1' } })).toEqual({ names: ['API_TOKEN', 'DEBUG'] });
    expect(store.describeUser()).toEqual({ names: ['API_TOKEN', 'DEBUG'] });
    expect(JSON.stringify(store.describeUser())).not.toContain('secret');
    expect(store.userVariables()).toEqual({ API_TOKEN: 'secret', DEBUG: '1' });
    if (process.platform !== 'win32') {
      expect(fs.statSync(filePath).mode & 0o777).toBe(0o600);
    }
  });

  it('sets, removes and keeps variables by patch', async () => {
    const store = createEnvironmentStore({ filePath });
    await store.updateUser({ variables: { A: '1', B: '2' } });
    await store.updateUser({ variables: { A: null, C: '3' } });
    expect(store.userVariables()).toEqual({ B: '2', C: '3' });
    await store.updateUser({ variables: { B: null, C: null } });
    expect(JSON.parse(fs.readFileSync(filePath, 'utf8'))).toEqual({ version: 1 });
  });

  it('ignores legacy project entries when reading and drops them on the next write', async () => {
    fs.writeFileSync(filePath, JSON.stringify({
      version: 1,
      user: { variables: { A: '1' } },
      projects: { path_abc: { variables: { GOFLAGS: '-mod=mod' }, command: 'direnv export json' } },
    }));
    const store = createEnvironmentStore({ filePath });
    expect(store.userVariables()).toEqual({ A: '1' });
    await store.updateUser({ variables: { B: '2' } });
    expect(JSON.parse(fs.readFileSync(filePath, 'utf8'))).toEqual({
      version: 1,
      user: { variables: { A: '1', B: '2' } },
    });
  });

  it('refuses a malformed patch without writing', async () => {
    const store = createEnvironmentStore({ filePath });
    await store.updateUser({ variables: { KEEP: 'x' } });
    await expect(store.updateUser({ variables: { 'NOT-A-NAME': 'x' } })).rejects.toBeInstanceOf(EnvironmentPatchError);
    // A request body parses `__proto__` as an own key, as JSON.parse does
    // here; it never reaches the store.
    await store.updateUser(JSON.parse('{"variables":{"__proto__":"x"}}'));
    expect(Object.hasOwn(store.userVariables(), '__proto__')).toBe(false);
    await expect(store.updateUser({ variables: { A: 5 } })).rejects.toBeInstanceOf(EnvironmentPatchError);
    await expect(store.updateUser({ other: true })).rejects.toBeInstanceOf(EnvironmentPatchError);
    expect(store.userVariables()).toEqual({ KEEP: 'x' });
  });

  it('treats an unreadable file as an error, never as an empty store', async () => {
    fs.writeFileSync(filePath, '{ broken');
    const store = createEnvironmentStore({ filePath });
    expect(() => store.userVariables()).toThrow(EnvironmentStoreError);
    await expect(store.updateUser({ variables: { A: '1' } })).rejects.toBeInstanceOf(EnvironmentStoreError);
    expect(fs.readFileSync(filePath, 'utf8')).toBe('{ broken');
  });

  it('serializes concurrent writes so neither change is lost', async () => {
    const store = createEnvironmentStore({ filePath });
    await Promise.all([
      store.updateUser({ variables: { A: '1' } }),
      store.updateUser({ variables: { B: '2' } }),
      store.updateUser({ variables: { C: '3' } }),
    ]);
    const fresh = createEnvironmentStore({ filePath });
    expect(fresh.userVariables()).toEqual({ A: '1', B: '2', C: '3' });
  });
});
