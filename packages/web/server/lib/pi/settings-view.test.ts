import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { HostPiSettings } from '@pialo/contracts';

import {
  buildSessionSettings,
  createPiSettings,
  readCacheWarming,
  readDefaultModelSetting,
  readHostPiSettings,
  sameHostPiSettings,
  writeCacheWarming,
  writeDefaultModelSetting,
  writeHostPiSettings,
} from './settings-view.js';

let root = '';
let agentDir = '';
let projectDir = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-pi-settings-'));
  agentDir = path.join(root, 'agent');
  projectDir = path.join(root, 'project');
  fs.mkdirSync(agentDir, { recursive: true });
  fs.mkdirSync(path.join(projectDir, '.pi'), { recursive: true });
  process.env.PI_CODING_AGENT_DIR = agentDir;
});

afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('buildSessionSettings', () => {
  test('image auto resizing is off through reload and save', async () => {
    const settings = buildSessionSettings(projectDir, false);
    expect(settings.getImageAutoResize()).toBe(false);
    settings.setImageAutoResize(true);
    await settings.flush();
    await settings.reload();
    expect(settings.getImageAutoResize()).toBe(false);
  });

  test('cache warming defaults to streaming and honours an explicit setting', async () => {
    const unset = buildSessionSettings(projectDir, false);
    expect(unset.getCacheWarmingMode()).toBe('streaming');

    fs.writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ cacheWarming: 'off' }));
    const explicit = buildSessionSettings(projectDir, false);
    expect(explicit.getCacheWarmingMode()).toBe('off');
    await explicit.reload();
    expect(explicit.getCacheWarmingMode()).toBe('off');
  });

  test('a session follows a cache warming change written after it was built', async () => {
    const session = buildSessionSettings(projectDir, false);
    expect(session.getCacheWarmingMode()).toBe('streaming');
    await writeCacheWarming('idle');
    expect(session.getCacheWarmingMode()).toBe('idle');
    await writeCacheWarming('off');
    expect(session.getCacheWarmingMode()).toBe('off');
  });

  test('a project setting overrides the global value only through the global layer', async () => {
    fs.writeFileSync(
      path.join(projectDir, '.pi', 'settings.json'),
      JSON.stringify({ cacheWarming: 'idle' }),
    );
    const settings = buildSessionSettings(projectDir, true);
    expect(settings.getCacheWarmingMode()).toBe('streaming');
  });

  test('an invalid configured value falls back to streaming', () => {
    fs.writeFileSync(
      path.join(agentDir, 'settings.json'),
      JSON.stringify({ cacheWarming: 'nonsense' }),
    );
    const settings = buildSessionSettings(projectDir, false);
    expect(settings.getCacheWarmingMode()).toBe('streaming');
  });
});

test('global model defaults round-trip through Pi while preserving unrelated settings', async () => {
  const file = path.join(agentDir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ cacheWarming: 'off' }));
  const model = { provider: 'magpie-pialo', id: 'vendor/model' };
  expect(await writeDefaultModelSetting({ model, thinkingLevel: 'high' })).toEqual({ configured: true, model, thinkingLevel: 'high' });
  expect(createPiSettings(projectDir, agentDir, { packages: 'all' }).getDefaultModel()).toBe('vendor/model');
  expect(await writeDefaultModelSetting({ model: null, thinkingLevel: null })).toEqual({ configured: true, model: null, thinkingLevel: null });
  expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ cacheWarming: 'off', defaultProvider: '', defaultModel: '' });
});

test('malformed Pi settings cannot replace a known default with an empty result', () => {
  const file = path.join(agentDir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ defaultProvider: 'test', defaultModel: 'original' }));
  expect(readDefaultModelSetting().model).toEqual({ provider: 'test', id: 'original' });
  fs.writeFileSync(file, '{');
  expect(() => readDefaultModelSetting()).toThrow();
});

test('changing the legacy model preserves its thinking level when promoting it to Pi', async () => {
  const model = { provider: 'test', id: 'next' };
  const legacy = { model: { provider: 'legacy', id: 'old' }, thinkingLevel: 'high' } as const;
  expect(await writeDefaultModelSetting({ model, legacy })).toEqual({ configured: true, model, thinkingLevel: 'high' });
});

test('overlapping saves cannot promote the old model over a newer edit', async () => {
  const model = { provider: 'test', id: 'next' };
  const legacy = { model: { provider: 'legacy', id: 'old' }, thinkingLevel: 'high' } as const;
  await Promise.all([
    writeDefaultModelSetting({ model, legacy }),
    writeDefaultModelSetting({ thinkingLevel: 'low', legacy }),
  ]);
  expect(readDefaultModelSetting()).toEqual({ configured: true, model, thinkingLevel: 'low' });
});

test('Pi uses automatic selection if only the default provider is configured', () => {
  fs.writeFileSync(path.join(agentDir, 'settings.json'), JSON.stringify({ defaultProvider: 'test' }));
  expect(readDefaultModelSetting()).toEqual({ configured: true, model: null, thinkingLevel: null });
});

describe('createPiSettings', () => {
  test('the none view hides packages and refuses package writes', () => {
    fs.writeFileSync(
      path.join(agentDir, 'settings.json'),
      JSON.stringify({ packages: ['pkg-a', 'pkg-b'] }),
    );
    const settings = createPiSettings(projectDir, agentDir, { packages: 'none' });
    expect(settings.getGlobalSettings().packages).toEqual([]);
    expect(() => settings.setPackages([])).toThrow(/read-only for packages/);
  });

  test('the enabled view keeps what the resolver enables', () => {
    fs.writeFileSync(
      path.join(agentDir, 'settings.json'),
      JSON.stringify({ packages: ['pkg-a', 'pkg-b'] }),
    );
    const settings = createPiSettings(projectDir, agentDir, {
      packages: 'enabled',
      isPackageEnabled: (declaration) => declaration === 'pkg-b',
    });
    expect(settings.getGlobalSettings().packages).toEqual(['pkg-b']);
  });

  test('the all view leaves packages untouched and writable', async () => {
    fs.writeFileSync(
      path.join(agentDir, 'settings.json'),
      JSON.stringify({ packages: ['pkg-a'] }),
    );
    const settings = createPiSettings(projectDir, agentDir, { packages: 'all' });
    expect(settings.getGlobalSettings().packages).toEqual(['pkg-a']);
    settings.setPackages(['pkg-b']);
    await settings.flush();
    expect(
      JSON.parse(fs.readFileSync(path.join(agentDir, 'settings.json'), 'utf8')).packages,
    ).toEqual(['pkg-b']);
  });
});

describe('cache warming settings', () => {
  test('reports whether the value is explicit and writes it', async () => {
    expect(readCacheWarming()).toEqual({ mode: 'streaming', configured: false });
    const written = await writeCacheWarming('idle');
    expect(written).toEqual({ mode: 'idle', configured: true });
    expect(
      JSON.parse(fs.readFileSync(path.join(agentDir, 'settings.json'), 'utf8')).cacheWarming,
    ).toBe('idle');
    expect(readCacheWarming()).toEqual({ mode: 'idle', configured: true });
  });

  test('a settings file pi cannot parse fails the write loudly', async () => {
    fs.writeFileSync(path.join(agentDir, 'settings.json'), '{ not json');
    await expect(writeCacheWarming('idle')).rejects.toMatchObject({
      code: 'CACHE_WARMING_WRITE_FAILED',
    });
  });
});

describe('host Pi settings', () => {
  interface RawSettingsFile {
    theme?: string;
    extensions?: string[];
    retry?: { enabled?: string | boolean; baseDelayMs?: number };
    compaction?: {
      modelOverrides?: Record<string, { reserveTokens?: number }>;
    };
  }
  const settingsFile = () => path.join(agentDir, 'settings.json');
  const readRaw = (): RawSettingsFile =>
    // SAFETY: the test reads back the JSON this test wrote.
    JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) as RawSettingsFile;

  test('an absent settings file reads as the Pi defaults', () => {
    expect(readHostPiSettings()).toEqual({
      transport: 'auto',
      steeringMode: 'one-at-a-time',
      followUpMode: 'one-at-a-time',
      compaction: { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 },
      retry: { enabled: true, maxRetries: 3 },
      modelThinkingLevels: {},
      shellPath: null,
      npmCommand: null,
      codemodeEnabled: true,
    });
  });

  test('a full update round-trips and preserves fields it does not own', async () => {
    fs.writeFileSync(
      settingsFile(),
      JSON.stringify({
        theme: 'solarized',
        compaction: { modelOverrides: { 'anthropic/claude': { reserveTokens: 4096 } } },
        retry: { baseDelayMs: 999, provider: { maxRetryDelayMs: 1000 } },
        extensions: ['some-extension'],
      }),
    );
    const expected: HostPiSettings = {
      transport: 'websocket-cached',
      steeringMode: 'all',
      followUpMode: 'all',
      compaction: { enabled: false, reserveTokens: 1024, keepRecentTokens: 2048 },
      retry: { enabled: false, maxRetries: 5 },
      modelThinkingLevels: { 'openai/gpt-5': 'high' },
      shellPath: '/opt/my shell/zsh',
      npmCommand: ['/opt/my node/pnpm', '--silent'],
      codemodeEnabled: false,
    };

    expect(await writeHostPiSettings(expected)).toEqual(expected);
    expect(readHostPiSettings()).toEqual(expected);
    expect(readRaw()).toMatchObject({
      theme: 'solarized',
      compaction: {
        enabled: false,
        reserveTokens: 1024,
        keepRecentTokens: 2048,
        modelOverrides: { 'anthropic/claude': { reserveTokens: 4096 } },
      },
      retry: {
        enabled: false,
        maxRetries: 5,
        baseDelayMs: 999,
        provider: { maxRetryDelayMs: 1000 },
      },
    });
    expect(readRaw().extensions).toEqual(
      expect.arrayContaining(['some-extension', '-builtin:codemode']),
    );
  });

  test('model thinking levels merge by key and delete only the keys set to null', async () => {
    fs.writeFileSync(
      settingsFile(),
      JSON.stringify({ modelThinkingLevels: { 'anthropic/claude': 'low' } }),
    );

    await writeHostPiSettings({ modelThinkingLevels: { 'openai/gpt-5': 'high' } });
    expect(readHostPiSettings().modelThinkingLevels).toEqual({
      'anthropic/claude': 'low',
      'openai/gpt-5': 'high',
    });

    await writeHostPiSettings({ modelThinkingLevels: { 'openai/gpt-5': null } });
    expect(readHostPiSettings().modelThinkingLevels).toEqual({ 'anthropic/claude': 'low' });

    await writeHostPiSettings({ modelThinkingLevels: { 'anthropic/claude': null } });
    expect(readRaw()).not.toHaveProperty('modelThinkingLevels');
  });

  test('codemode writes the exclusion once and removing it clears extensions', async () => {
    await writeHostPiSettings({ codemodeEnabled: false });
    await writeHostPiSettings({ codemodeEnabled: false });
    expect(readRaw().extensions).toEqual(['-builtin:codemode']);
    expect(readHostPiSettings().codemodeEnabled).toBe(false);

    await writeHostPiSettings({ codemodeEnabled: true });
    expect(readRaw()).not.toHaveProperty('extensions');
    expect(readHostPiSettings().codemodeEnabled).toBe(true);
  });

  test('a glob exclusion is overridden by the explicit codemode include', async () => {
    fs.writeFileSync(settingsFile(), JSON.stringify({ extensions: ['!builtin:*'] }));
    expect(readHostPiSettings().codemodeEnabled).toBe(false);

    await writeHostPiSettings({ codemodeEnabled: true });
    expect(readRaw().extensions).toEqual(['!builtin:*', '+builtin:codemode']);
    expect(readHostPiSettings().codemodeEnabled).toBe(true);
  });

  test('empty shell and npm settings delete their keys; quoted args survive', async () => {
    await writeHostPiSettings({
      shellPath: '/bin/zsh',
      npmCommand: ['pnpm', '--silent'],
    });
    await writeHostPiSettings({ shellPath: '', npmCommand: [] });
    expect(readRaw()).not.toHaveProperty('shellPath');
    expect(readRaw()).not.toHaveProperty('npmCommand');
    expect(readHostPiSettings().shellPath).toBeNull();
    expect(readHostPiSettings().npmCommand).toBeNull();

    await writeHostPiSettings({ npmCommand: ['/opt/my node/pnpm', '--silent'] });
    expect(readHostPiSettings().npmCommand).toEqual(['/opt/my node/pnpm', '--silent']);
  });

  test('a valid file with a wrong-typed field keeps reads and unrelated writes working', async () => {
    fs.writeFileSync(
      settingsFile(),
      JSON.stringify({ theme: 'solarized', retry: { enabled: 'yes', baseDelayMs: 999 } }),
    );

    expect(readHostPiSettings().retry).toEqual({ enabled: true, maxRetries: 3 });
    await writeHostPiSettings({ transport: 'sse' });

    expect(readRaw()).toMatchObject({
      transport: 'sse',
      theme: 'solarized',
      retry: { enabled: 'yes', baseDelayMs: 999 },
    });
  });

  test('a malformed file fails reads and refuses writes without touching the file', async () => {
    const broken = '{ not json';
    fs.writeFileSync(settingsFile(), broken);

    expect(() => readHostPiSettings()).toThrow();
    await expect(writeHostPiSettings({ transport: 'sse' })).rejects.toMatchObject({
      code: 'PI_SETTINGS_WRITE_FAILED',
    });
    expect(fs.readFileSync(settingsFile(), 'utf8')).toBe(broken);
  });

  test('an unwritable target leaves the previous file intact', async () => {
    await writeHostPiSettings({ transport: 'auto' });
    const before = fs.readFileSync(settingsFile(), 'utf8');

    const lockedDir = path.join(root, 'locked');
    fs.mkdirSync(lockedDir);
    const lockedFile = path.join(lockedDir, 'settings.json');
    fs.writeFileSync(lockedFile, before);
    fs.rmSync(settingsFile());
    fs.symlinkSync(lockedFile, settingsFile());
    fs.chmodSync(lockedDir, 0o500);

    try {
      await expect(writeHostPiSettings({ transport: 'sse' })).rejects.toMatchObject({
        code: 'PI_SETTINGS_WRITE_FAILED',
      });
    } finally {
      fs.chmodSync(lockedDir, 0o700);
    }

    expect(fs.readFileSync(lockedFile, 'utf8')).toBe(before);
    expect(readHostPiSettings().transport).toBe('auto');
  });

  test('concurrent settings writes share one queue and keep every field', async () => {
    await Promise.all([
      writeHostPiSettings({ transport: 'sse' }),
      writeDefaultModelSetting({ model: { provider: 'test', id: 'model' } }),
      writeCacheWarming('off'),
    ]);

    expect(readHostPiSettings().transport).toBe('sse');
    expect(readDefaultModelSetting()).toMatchObject({ model: { provider: 'test', id: 'model' } });
    expect(readCacheWarming()).toEqual({ mode: 'off', configured: true });
  });

  test('an external change made before the lock is kept', async () => {
    await writeHostPiSettings({ transport: 'auto' });
    const raw = readRaw();
    raw.theme = 'solarized';
    fs.writeFileSync(settingsFile(), JSON.stringify(raw));

    await writeHostPiSettings({ transport: 'sse' });
    expect(readRaw().theme).toBe('solarized');
    expect(readHostPiSettings().transport).toBe('sse');
  });

  test('sameHostPiSettings compares nested settings by value', () => {
    const first = readHostPiSettings();
    expect(sameHostPiSettings(first, { ...first })).toBe(true);
    expect(
      sameHostPiSettings(first, { ...first, modelThinkingLevels: { 'a/b': 'high' } }),
    ).toBe(false);
    expect(
      sameHostPiSettings({ ...first, npmCommand: ['a'] }, { ...first, npmCommand: ['a'] }),
    ).toBe(true);
    expect(sameHostPiSettings(null, null)).toBe(true);
  });

  test('buildSessionSettings reserves 20% for large context windows unless compaction.reserveTokens is explicit', () => {
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-compact-proj-'));
    const makeModel = (id: string, contextWindow: number) => ({
      provider: 'fixture',
      id,
      name: id,
      api: 'openai-responses' as const,
      baseUrl: 'https://example.invalid',
      reasoning: false,
      input: ['text' as const],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow,
      maxTokens: 4096,
    });
    try {
      const defaults = buildSessionSettings(projectDir, false);
      expect(defaults.getCompactionReserveTokens(makeModel('million', 1_000_000))).toBe(200_000);
      expect(defaults.getCompactionReserveTokens(makeModel('small', 64_000))).toBe(16_384);

      fs.writeFileSync(
        settingsFile(),
        JSON.stringify({ compaction: { reserveTokens: 32_000 } }),
      );
      const explicitGlobal = buildSessionSettings(projectDir, false);
      expect(explicitGlobal.getCompactionReserveTokens(makeModel('million', 1_000_000))).toBe(32_000);

      fs.writeFileSync(
        settingsFile(),
        JSON.stringify({ compaction: { modelOverrides: { 'fixture/million': { reserveTokens: 50_000 } } } }),
      );
      const explicitModel = buildSessionSettings(projectDir, false);
      expect(explicitModel.getCompactionReserveTokens(makeModel('million', 1_000_000))).toBe(50_000);
      expect(explicitModel.getCompactionReserveTokens(makeModel('other', 1_000_000))).toBe(200_000);
    } finally {
      fs.rmSync(projectDir, { recursive: true, force: true });
    }
  });
});
