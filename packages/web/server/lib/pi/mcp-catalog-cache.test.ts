import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';

import type { CachedMcpCatalogEntry } from './mcp-catalog-cache.js';
import { createMcpCatalogCache, MCP_CATALOG_CACHE_FILE } from './mcp-catalog-cache.js';
import { computeMcpCatalogKey, resolveStdioStaticPlan } from './mcp-launch-config.js';

const HOUR = 60 * 60_000;
const WEEK = 7 * 24 * HOUR;
const FIVE_MINUTES = 5 * 60_000;

let root = '';
let dataDir = '';
let cacheFile = '';
let time = 0;
let warn = vi.fn<(message: string) => void>();

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-mcp-catalog-'));
  dataDir = path.join(root, 'data');
  cacheFile = path.join(dataDir, MCP_CATALOG_CACHE_FILE);
  time = 1_700_000_000_000;
  warn = vi.fn<(message: string) => void>();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const now = (): number => time;

const makeEntry = (overrides: Partial<CachedMcpCatalogEntry> = {}): CachedMcpCatalogEntry => ({
  key: 'key-a',
  serverName: 'srv-a',
  directory: '/projects/a',
  configFingerprint: 'fp-a',
  protocolVersion: '2025-11-25',
  serverInfo: { name: 'srv-a', version: '1.0.0' },
  capabilities: { tools: { listChanged: false } },
  tools: [{ name: 'echo', inputSchema: { type: 'object' } }],
  cachedAt: time,
  lastVerifiedAt: time,
  lastUsedAt: time,
  ...overrides,
});

const openCache = () => createMcpCatalogCache({ dataDir, now, log: { warn } });

const writeCacheFile = (content: string): void => {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(cacheFile, content);
};

const readRaw = (): string => fs.readFileSync(cacheFile, 'utf8');

const cacheFileSchema = z.object({
  version: z.literal(1),
  entries: z.array(z.object({ key: z.string() })),
});

const keysInFile = (): string[] => cacheFileSchema.parse(JSON.parse(readRaw())).entries.map((entry) => entry.key);

describe('MCP catalog cache', () => {
  test('a missing file is an empty cache that neither warns nor creates the directory', () => {
    const cache = openCache();
    expect(cache.get('key-a', 'local')).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    expect(fs.existsSync(dataDir)).toBe(false);
  });

  test('set writes a 0600 file that a new instance reads back', () => {
    const cache = openCache();
    const entry = makeEntry({ instructions: 'Use echo for demos.', tools: [] });
    cache.set(entry);
    expect(fs.statSync(cacheFile).mode & 0o777).toBe(0o600);
    expect(keysInFile()).toEqual(['key-a']);
    expect(openCache().get('key-a', 'local')).toEqual(entry);
    expect(warn).not.toHaveBeenCalled();
  });

  test('a resources-only server keeps its capabilities with an empty tool list', () => {
    const cache = openCache();
    cache.set(makeEntry({
      tools: [],
      capabilities: { resources: { subscribe: true, listChanged: true }, logging: {} },
    }));
    expect(openCache().get('key-a', 'local')).toMatchObject({
      tools: [],
      capabilities: { resources: { subscribe: true, listChanged: true }, logging: {} },
    });
  });

  test('a symlink in place of the cache file is ignored and never written through', () => {
    const target = path.join(root, 'elsewhere.json');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(target, JSON.stringify({ version: 1, entries: [makeEntry({ key: 'planted' })] }));
    fs.symlinkSync(target, cacheFile);
    const cache = openCache();
    expect(cache.get('planted', 'local')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('not a regular file'));
    cache.set(makeEntry({ key: 'mine' }));
    expect(warn).toHaveBeenCalledTimes(2);
    expect(fs.lstatSync(cacheFile).isSymbolicLink()).toBe(true);
    expect(JSON.parse(fs.readFileSync(target, 'utf8')).entries).toEqual([expect.objectContaining({ key: 'planted' })]);
  });

  test('a directory in place of the cache file is ignored and left alone', () => {
    fs.mkdirSync(cacheFile, { recursive: true });
    const cache = openCache();
    expect(cache.get('key-a', 'local')).toBeNull();
    cache.set(makeEntry());
    expect(warn).toHaveBeenCalledTimes(2);
    expect(fs.lstatSync(cacheFile).isDirectory()).toBe(true);
  });

  const corruptedFiles = [
    { name: 'truncated JSON', content: '{"version":1,"entries":[', message: 'not valid JSON' },
    { name: 'a wrong version', content: JSON.stringify({ version: 2, entries: [] }), message: 'unsupported format' },
    { name: 'a top-level array', content: '[]', message: 'unsupported format' },
    { name: 'entries that are not an array', content: JSON.stringify({ version: 1, entries: {} }), message: 'unsupported format' },
    {
      name: 'a string where a number belongs',
      content: JSON.stringify({ version: 1, entries: [{ ...makeEntry(), lastUsedAt: 'now' }] }),
      message: 'unsupported format',
    },
    {
      name: 'a tool without an input schema',
      content: JSON.stringify({ version: 1, entries: [{ ...makeEntry(), tools: [{ name: 'echo' }] }] }),
      message: 'unsupported format',
    },
  ];

  test.each(corruptedFiles)('$name starts empty with one warning and the next set repairs the file', ({ content, message }: { content: string; message: string }) => {
    writeCacheFile(content);
    const cache = openCache();
    expect(cache.get('key-a', 'local')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(message));
    cache.set(makeEntry({ key: 'fresh' }));
    expect(keysInFile()).toEqual(['fresh']);
    expect(openCache().get('fresh', 'local')).not.toBeNull();
  });

  test('a file that cannot be inspected or written never throws and the memory cache still works', () => {
    const notADirectory = path.join(root, 'plain-file');
    fs.writeFileSync(notADirectory, '');
    const cache = createMcpCatalogCache({ dataDir: notADirectory, now, log: { warn } });
    expect(cache.get('key-a', 'local')).toBeNull();
    expect(() => cache.set(makeEntry())).not.toThrow();
    expect(cache.get('key-a', 'local')).not.toBeNull();
    expect(cache.invalidateServer('srv-a')).toBe(1);
    expect(warn).toHaveBeenCalledTimes(3);
    expect(fs.readdirSync(root)).toEqual(['plain-file']);
  });

  test('an entry that does not match the format is refused without throwing', () => {
    const cache = openCache();
    const unchecked: CachedMcpCatalogEntry = JSON.parse('{"key":"broken","tools":"none"}');
    expect(() => cache.set(unchecked)).not.toThrow();
    expect(cache.get('broken', 'local')).toBeNull();
    expect(fs.existsSync(cacheFile)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test('local entries expire after an hour and package entries after a week', () => {
    const cache = openCache();
    cache.set(makeEntry({ key: 'local' }));
    cache.set(makeEntry({ key: 'package' }));
    time += HOUR - 1;
    expect(cache.get('local', 'local')).not.toBeNull();
    expect(cache.get('package', 'package')).not.toBeNull();
    time += 2;
    expect(cache.get('local', 'local')).toBeNull();
    expect(keysInFile()).toEqual(['package']);
    expect(cache.get('package', 'package')).not.toBeNull();
    time += WEEK;
    expect(cache.get('package', 'package')).toBeNull();
    expect(keysInFile()).toEqual([]);
    expect(openCache().get('local', 'local')).toBeNull();
  });

  test('the 257th entry evicts the least recently used one', () => {
    const cache = openCache();
    for (let index = 1; index <= 256; index += 1) {
      time = index;
      cache.set(makeEntry({ key: `k${index}`, cachedAt: index, lastVerifiedAt: index, lastUsedAt: index }));
    }
    time = 10_000;
    expect(cache.get('k1', 'local')?.lastUsedAt).toBe(10_000);
    time += 1;
    cache.set(makeEntry({ key: 'k257' }));
    expect(cache.get('k2', 'local')).toBeNull();
    expect(cache.get('k1', 'local')).not.toBeNull();
    expect(cache.get('k257', 'local')).not.toBeNull();
    expect(keysInFile()).toHaveLength(256);
    expect(keysInFile()).not.toContain('k2');
  });

  test('set writes immediately', () => {
    const cache = openCache();
    cache.set(makeEntry({ key: 'a' }));
    expect(keysInFile()).toEqual(['a']);
    cache.set(makeEntry({ key: 'b' }));
    expect(keysInFile()).toEqual(['a', 'b']);
  });

  test('a get rewrites the file only after five minutes since the last write', () => {
    time = 0;
    const cache = openCache();
    cache.set(makeEntry({ key: 'a' }));
    const written = readRaw();
    time = FIVE_MINUTES - 1;
    cache.get('a', 'local');
    expect(readRaw()).toBe(written);
    time = FIVE_MINUTES + 1;
    cache.get('a', 'local');
    expect(readRaw()).not.toBe(written);
    expect(JSON.parse(readRaw()).entries[0].lastUsedAt).toBe(FIVE_MINUTES + 1);
  });

  test('invalidateServer and invalidateDirectory remove only matching entries and persist', () => {
    const cache = openCache();
    cache.set(makeEntry({ key: 'a1', serverName: 'srv-a', directory: '/p1' }));
    cache.set(makeEntry({ key: 'a2', serverName: 'srv-a', directory: '/p2' }));
    cache.set(makeEntry({ key: 'b1', serverName: 'srv-b', directory: '/p1' }));
    expect(cache.invalidateServer('srv-none')).toBe(0);
    expect(cache.invalidateServer('srv-a')).toBe(2);
    expect(keysInFile()).toEqual(['b1']);
    expect(cache.invalidateDirectory('/p2')).toBe(0);
    expect(cache.invalidateDirectory('/p1')).toBe(1);
    expect(keysInFile()).toEqual([]);
    expect(openCache().get('b1', 'local')).toBeNull();
  });

  test('delete removes one key and invalidateAll empties the file, both at once', () => {
    const cache = openCache();
    cache.set(makeEntry({ key: 'a1', serverName: 'srv-a' }));
    cache.set(makeEntry({ key: 'b1', serverName: 'srv-b' }));
    expect(cache.delete('missing')).toBe(false);
    expect(cache.delete('a1')).toBe(true);
    expect(keysInFile()).toEqual(['b1']);
    expect(openCache().get('a1', 'local')).toBeNull();
    expect(cache.invalidateAll()).toBe(1);
    expect(keysInFile()).toEqual([]);
    expect(cache.get('b1', 'local')).toBeNull();
  });

  test('fields the entry format does not define never reach the file', () => {
    const cache = openCache();
    const entry = makeEntry({ key: 'a1', serverName: 'srv-a' });
    const oversized = { ...entry, env: { API_KEY: 'sk-live-0123456789-DO-NOT-PERSIST' }, commandOutput: 'token-xyz', server: { command: '!vault token' } };
    cache.set(oversized);
    const raw = readRaw();
    expect(raw).toContain('"a1"');
    for (const leak of ['API_KEY', 'sk-live-0123456789-DO-NOT-PERSIST', 'token-xyz', 'commandOutput', 'vault token', '"env"', '"server"']) {
      expect(raw).not.toContain(leak);
    }
  });

  test('the file never holds env values or command text', () => {
    const secret = 'sk-live-0123456789-DO-NOT-PERSIST';
    const plan = resolveStdioStaticPlan({
      name: 'srv',
      config: {
        command: 'node',
        args: ['server.js'],
        env: { API_KEY: secret, SESSION_TOKEN: '!vault token' },
      },
      baseCwd: root,
      env: {},
    });
    const key = computeMcpCatalogKey({
      serverName: 'srv',
      configFingerprint: plan.configFingerprint,
      resolvedCwd: plan.cwd,
      staticEnvHash: plan.staticEnvHash,
    });
    const cache = openCache();
    cache.set(makeEntry({ key, serverName: 'srv', directory: root, configFingerprint: plan.configFingerprint, tools: [] }));
    time += FIVE_MINUTES + 1;
    cache.get(key, 'local');
    const raw = readRaw();
    expect(raw).toContain(key);
    for (const plaintext of [secret, 'API_KEY', 'SESSION_TOKEN', 'vault token']) {
      expect(raw).not.toContain(plaintext);
    }
  });

  test('get returns a deep copy and set stores a copy of the caller entry', () => {
    const cache = openCache();
    const original = makeEntry({ tools: [{ name: 'echo', inputSchema: {} }] });
    cache.set(original);
    original.tools.push({ name: 'late', inputSchema: {} });
    original.serverInfo.name = 'changed';
    const first = cache.get('key-a', 'local');
    expect(first?.tools).toEqual([{ name: 'echo', inputSchema: {} }]);
    expect(first?.serverInfo.name).toBe('srv-a');
    first?.tools.push({ name: 'mutated', inputSchema: {} });
    if (first?.capabilities.tools) first.capabilities.tools.listChanged = true;
    const second = cache.get('key-a', 'local');
    expect(second?.tools).toEqual([{ name: 'echo', inputSchema: {} }]);
    expect(second?.capabilities.tools?.listChanged).toBe(false);
  });
});
