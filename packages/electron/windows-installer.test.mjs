import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const windows = { skip: process.platform !== 'win32' && 'Windows NSIS swap execution runs on Windows CI' };

test('Windows NSIS installer builds with atomic swap templates', windows, async () => {
  const require = createRequire(import.meta.url);
  const { build, Platform, Arch } = require('electron-builder');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-nsis-swap-'));
  const appDir = path.join(root, 'app');
  const outDir = path.join(root, 'dist');
  try {
    fs.mkdirSync(path.join(appDir, 'resources'), { recursive: true });
    fs.copyFileSync(process.execPath, path.join(appDir, 'Pialo Swap Test.exe'));
    fs.writeFileSync(path.join(appDir, 'resources', 'app.txt'), '1.0.0');
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
      name: 'pialo-swap-test', version: '1.0.0', description: 'Pialo Swap Test', author: 'Pialo', main: 'index.js',
    }));
    const nsis = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).build.nsis;
    await build({
      projectDir: root,
      prepackaged: appDir,
      targets: Platform.WINDOWS.createTarget('nsis', Arch[process.arch]),
      publish: 'never',
      config: {
        appId: 'dev.pialo.swaptest',
        productName: 'Pialo Swap Test',
        electronVersion: require('electron/package.json').version,
        directories: { output: outDir },
        nsis: {
          oneClick: nsis.oneClick,
          perMachine: nsis.perMachine,
          include: path.resolve(import.meta.dirname, 'resources/installer.nsh'),
          uninstallerIcon: path.resolve(import.meta.dirname, nsis.uninstallerIcon),
        },
      },
    });
    assert.ok(fs.readdirSync(outDir).some((name) => name.endsWith('.exe')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
