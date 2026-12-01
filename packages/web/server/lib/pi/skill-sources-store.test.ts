import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createSkillSourcesStore, hashSkillDirectory, type SkillSourceRecord } from './skill-sources-store.js';

interface PersistedDocument {
  version: number;
  user: Record<string, SkillSourceRecord>;
}

let root = '';

const recordOf = (overrides: Partial<SkillSourceRecord> = {}): SkillSourceRecord => ({
  kind: 'github',
  repository: 'acme/skills',
  ref: 'main',
  commit: '0123456789abcdef0123456789abcdef01234567',
  repoPath: 'skills/code-review',
  contentHash: 'sha256:abc',
  importedAt: 1_760_000_000_000,
  updatedAt: 1_760_000_000_000,
  ...overrides,
});

const storePath = (): string => path.join(root, 'skill-sources.json');

const readRaw = (): string => fs.readFileSync(storePath(), 'utf8');

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-skill-sources-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('skill sources store', () => {
  test('treats a missing file as an empty valid set and writes 0600', async () => {
    const store = createSkillSourcesStore({ dataDir: root });
    expect(store.snapshot()).toEqual({ status: 'ok', user: {}, projects: {} });
    expect(store.lookup('user:skills/review/SKILL.md', null)).toBeUndefined();

    await store.upsert({ id: 'user:skills/review/SKILL.md', directory: null, record: recordOf() });
    expect(fs.statSync(storePath()).mode & 0o777).toBe(0o600);
    expect(store.lookup('user:skills/review/SKILL.md', null)).toMatchObject({ repository: 'acme/skills' });

    // SAFETY: this test reads back the document the store just wrote.
    const persisted = JSON.parse(readRaw()) as PersistedDocument;
    expect(persisted.version).toBe(1);
    expect(Object.keys(persisted.user)).toEqual(['user:skills/review/SKILL.md']);
  });

  test('keeps the same slug apart for the user and each project', async () => {
    fs.mkdirSync(path.join(root, 'repo-a'));
    fs.mkdirSync(path.join(root, 'repo-b'));
    const store = createSkillSourcesStore({ dataDir: root });
    const id = 'project:.pi/skills/review/SKILL.md';

    await store.upsert({ id, directory: path.join(root, 'repo-a'), record: recordOf({ repoPath: 'a/review' }) });
    await store.upsert({ id, directory: path.join(root, 'repo-b'), record: recordOf({ repoPath: 'b/review' }) });
    await store.upsert({ id: 'user:skills/review/SKILL.md', directory: null, record: recordOf({ repoPath: 'user/review' }) });

    expect(store.lookup(id, path.join(root, 'repo-a'))?.repoPath).toBe('a/review');
    expect(store.lookup(id, path.join(root, 'repo-b'))?.repoPath).toBe('b/review');
    expect(store.lookup(id, null)).toBeUndefined();
    expect(store.lookup('user:skills/review/SKILL.md', null)?.repoPath).toBe('user/review');

    await store.forget({ id, directory: path.join(root, 'repo-a') });
    expect(store.lookup(id, path.join(root, 'repo-a'))).toBeUndefined();
    expect(store.lookup(id, path.join(root, 'repo-b'))?.repoPath).toBe('b/review');
  });

  test('reports broken JSON as unreadable and refuses to overwrite it', async () => {
    fs.writeFileSync(storePath(), '{ broken');
    const store = createSkillSourcesStore({ dataDir: root });

    expect(store.snapshot().status).toBe('unreadable');
    expect(store.snapshot().error).toContain('not valid JSON');
    await expect(store.upsert({
      id: 'user:skills/review/SKILL.md',
      directory: null,
      record: recordOf(),
    })).rejects.toThrow(/Repair or remove/);
    expect(readRaw()).toBe('{ broken');
  });

  test('reports an unknown schema format as unreadable', () => {
    fs.writeFileSync(storePath(), JSON.stringify({ version: 2, user: {}, projects: {} }));
    const store = createSkillSourcesStore({ dataDir: root });
    expect(store.snapshot()).toMatchObject({ status: 'unreadable' });
    expect(store.snapshot().error).toContain('unknown format');
  });

  test('refuses a symbolic link in place of the store', async () => {
    const target = path.join(root, 'elsewhere.json');
    fs.writeFileSync(target, JSON.stringify({ version: 1, user: {}, projects: {} }));
    const before = fs.readFileSync(target, 'utf8');
    fs.symlinkSync(target, storePath());
    const store = createSkillSourcesStore({ dataDir: root });

    expect(store.snapshot()).toMatchObject({ status: 'unreadable' });
    await expect(store.upsert({
      id: 'user:skills/review/SKILL.md',
      directory: null,
      record: recordOf(),
    })).rejects.toThrow();
    expect(fs.readFileSync(target, 'utf8')).toBe(before);
  });

  test('serializes concurrent writes without losing a record', async () => {
    const store = createSkillSourcesStore({ dataDir: root });
    await Promise.all([
      store.upsert({ id: 'user:skills/a/SKILL.md', directory: null, record: recordOf({ repoPath: 'a' }) }),
      store.upsert({ id: 'user:skills/b/SKILL.md', directory: null, record: recordOf({ repoPath: 'b' }) }),
      store.upsert({ id: 'user:skills/c/SKILL.md', directory: null, record: recordOf({ repoPath: 'c' }) }),
    ]);
    expect(store.entries(null).map((entry) => entry.id).sort()).toEqual([
      'user:skills/a/SKILL.md',
      'user:skills/b/SKILL.md',
      'user:skills/c/SKILL.md',
    ]);
  });
});

describe('hashSkillDirectory', () => {
  test('is stable across runs and changes with file content', () => {
    const skill = path.join(root, 'skill');
    fs.mkdirSync(path.join(skill, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: review\n---\n');
    fs.writeFileSync(path.join(skill, 'nested', 'note.txt'), 'one');

    const first = hashSkillDirectory(skill);
    expect(first).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(hashSkillDirectory(skill)).toBe(first);

    fs.writeFileSync(path.join(skill, 'nested', 'note.txt'), 'two');
    expect(hashSkillDirectory(skill)).not.toBe(first);
  });
});
