import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { buildMacOpenFileSpecs, buildMacOpenProjectSpecs } from './macos-app-discovery.mjs';

const PROJECT = '/Users/dev/project';
const noSearchDirs = [];

test('the file manager reveals the file and opens the project directory', () => {
  assert.deepEqual(buildMacOpenProjectSpecs({ projectPath: PROJECT, appId: 'finder', appName: 'Finder' }), [
    { program: 'open', args: [PROJECT] },
  ]);
  assert.deepEqual(buildMacOpenFileSpecs({ filePath: '/Users/dev/project/a.ts', appId: 'finder', appName: 'Finder' }), [
    { program: 'open', args: ['-R', '/Users/dev/project/a.ts'] },
  ]);
});

test('every terminal gets the directory itself, and a file opens its folder', () => {
  for (const appId of ['terminal', 'ghostty', 'warp', 'wezterm', 'alacritty', 'kitty', 'tabby', 'hyper']) {
    const appName = appId === 'terminal' ? 'Terminal' : appId;
    assert.deepEqual(
      buildMacOpenProjectSpecs({ projectPath: PROJECT, appId, appName, searchDirs: noSearchDirs }),
      [{ program: 'open', args: ['-a', appName, PROJECT] }],
      appId,
    );
    assert.deepEqual(
      buildMacOpenFileSpecs({ filePath: '/Users/dev/project/a.ts', appId, appName, searchDirs: noSearchDirs }),
      [{ program: 'open', args: ['-a', appName, '/Users/dev/project'] }],
      appId,
    );
  }
});

test('iTerm2 still launches through its bundle name rather than its label', () => {
  assert.deepEqual(
    buildMacOpenProjectSpecs({ projectPath: PROJECT, appId: 'iterm2', appName: 'iTerm', searchDirs: noSearchDirs }),
    [{ program: 'open', args: ['-a', 'iTerm', PROJECT] }],
  );
});

test('Otty opens through the CLI in its bundle, because open -a cannot pass it a directory', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-otty-'));
  try {
    const bundle = path.join(root, 'Otty.app');
    const cliPath = path.join(bundle, 'Contents', 'MacOS', 'otty-cli');
    await fs.mkdir(path.dirname(cliPath), { recursive: true });
    await fs.writeFile(cliPath, '#!/bin/sh\n');

    assert.deepEqual(
      buildMacOpenProjectSpecs({ projectPath: PROJECT, appId: 'otty', appName: 'Otty', searchDirs: [root] }),
      [{ program: cliPath, args: ['open', PROJECT] }],
    );
    assert.deepEqual(
      buildMacOpenFileSpecs({ filePath: '/Users/dev/project/a.ts', appId: 'otty', appName: 'Otty', searchDirs: [root] }),
      [{ program: cliPath, args: ['open', '/Users/dev/project'] }],
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('Otty falls back to open -a when its bundle holds no CLI', () => {
  assert.deepEqual(
    buildMacOpenProjectSpecs({ projectPath: PROJECT, appId: 'otty', appName: 'Otty', searchDirs: noSearchDirs }),
    [{ program: 'open', args: ['-a', 'Otty', PROJECT] }],
  );
});

test('OpenIDEA takes the directory as a document, the same way as any other editor', () => {
  assert.deepEqual(
    buildMacOpenProjectSpecs({ projectPath: PROJECT, appId: 'openidea', appName: 'OpenIDEA' }),
    [{ program: 'open', args: ['-a', 'OpenIDEA', PROJECT] }],
  );
  assert.deepEqual(
    buildMacOpenFileSpecs({ filePath: '/Users/dev/project/a.ts', appId: 'openidea', appName: 'OpenIDEA' }),
    [{ program: 'open', args: ['-a', 'OpenIDEA', '/Users/dev/project/a.ts'] }],
  );
});

test('Winc takes the directory as a document, the same way as any other editor', () => {
  assert.deepEqual(
    buildMacOpenProjectSpecs({ projectPath: PROJECT, appId: 'winc', appName: 'winc' }),
    [{ program: 'open', args: ['-a', 'winc', PROJECT] }],
  );
  assert.deepEqual(
    buildMacOpenFileSpecs({ filePath: '/Users/dev/project/a.ts', appId: 'winc', appName: 'winc' }),
    [{ program: 'open', args: ['-a', 'winc', '/Users/dev/project/a.ts'] }],
  );
});

test('editors keep their CLI first, then the launch-services fallback', () => {
  assert.deepEqual(
    buildMacOpenProjectSpecs({ projectPath: PROJECT, appId: 'vscode', appName: 'Visual Studio Code' }),
    [
      { program: 'code', args: ['-n', PROJECT] },
      { program: 'open', args: ['-a', 'Visual Studio Code', PROJECT] },
    ],
  );
  assert.deepEqual(
    buildMacOpenProjectSpecs({ projectPath: PROJECT, appId: 'intellij', appName: 'IntelliJ IDEA' }),
    [
      { program: 'open', args: ['-na', 'IntelliJ IDEA', '--args', PROJECT] },
      { program: 'open', args: ['-a', 'IntelliJ IDEA', PROJECT] },
    ],
  );
});
