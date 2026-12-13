import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  collectValidatedReleaseAssets,
  ensureMacMinimumSystemVersion,
  parseReleaseArgs,
  readAlignedWorkspaceVersion,
  resolveNotesFilePath,
  verifyPublishedManifests,
} from './release-github.mjs';

const writeHashedArtifact = (dir, name, content) => {
  const filePath = path.join(dir, name);
  const buffer = Buffer.from(content);
  fs.writeFileSync(filePath, buffer);
  return {
    filePath,
    size: buffer.length,
    sha512: crypto.createHash('sha512').update(buffer).digest('base64'),
  };
};

test('parses release CLI flags and rejects conflicting or invalid values', () => {
  assert.deepEqual(parseReleaseArgs([], { hostArch: 'arm64' }), {
    skipBuild: false,
    includeMac: true,
    includeWin: true,
    macArch: 'arm64',
    macSign: 'auto',
    macSignExplicit: false,
    notesFile: null,
    repo: 'seam95/pialo',
    draft: false,
    updateExisting: false,
    dryRun: false,
    help: false,
  });

  const parsed = parseReleaseArgs([
    '--skip-build',
    '--mac-only',
    '--mac-arch', 'x64',
    '--mac-sign', '-',
    '--repo', 'acme/pialo',
    '--draft',
    '--update-existing',
    '--dry-run',
  ]);
  assert.equal(parsed.skipBuild, true);
  assert.equal(parsed.includeMac, true);
  assert.equal(parsed.includeWin, false);
  assert.equal(parsed.macArch, 'x64');
  assert.equal(parsed.macSign, '-');
  assert.equal(parsed.macSignExplicit, true);
  assert.equal(parsed.repo, 'acme/pialo');
  assert.equal(parsed.draft, true);
  assert.equal(parsed.updateExisting, true);
  assert.equal(parsed.dryRun, true);

  assert.throws(() => parseReleaseArgs(['--mac-only', '--win-only']), /cannot be combined/);
  assert.throws(() => parseReleaseArgs(['--mac-arch', 'ppc']), /Unsupported --mac-arch/);
  assert.throws(() => parseReleaseArgs(['--repo', 'not-a-slug']), /Invalid --repo/);
  assert.throws(() => parseReleaseArgs(['--unknown']), /Unknown option/);
});

test('resolves relative --notes-file against caller INIT_CWD or repo root', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-release-notes-path-'));
  try {
    const notesPath = path.join(root, 'changelog', '0.2.4.md');
    fs.mkdirSync(path.dirname(notesPath), { recursive: true });
    fs.writeFileSync(notesPath, 'notes');
    const nestedCwd = path.join(root, 'packages', 'electron');
    fs.mkdirSync(nestedCwd, { recursive: true });

    assert.equal(
      resolveNotesFilePath('changelog/0.2.4.md', { initCwd: root, cwd: nestedCwd, rootDir: root }),
      notesPath,
    );
    assert.equal(
      resolveNotesFilePath('changelog/0.2.4.md', { initCwd: undefined, cwd: nestedCwd, rootDir: root }),
      notesPath,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('adds minimumSystemVersion to latest-mac.yml once without duplicating it', () => {
  const input = 'version: 0.2.4\nfiles:\n  - url: Pialo-0.2.4-mac-arm64.zip\n';
  const updated = ensureMacMinimumSystemVersion(input);
  assert.equal(
    updated,
    'version: 0.2.4\nminimumSystemVersion: 22.0.0\nfiles:\n  - url: Pialo-0.2.4-mac-arm64.zip\n',
  );
  assert.equal(ensureMacMinimumSystemVersion(updated), updated);
});

test('checks that all workspace manifests share the same version', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-release-version-'));
  try {
    for (const rel of [
      'package.json',
      'packages/contracts/package.json',
      'packages/ui/package.json',
      'packages/web/package.json',
      'packages/electron/package.json',
    ]) {
      const target = path.join(root, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, JSON.stringify({ version: '0.2.4' }));
    }
    assert.equal(readAlignedWorkspaceVersion(root), '0.2.4');

    fs.writeFileSync(path.join(root, 'packages/electron/package.json'), JSON.stringify({ version: '0.2.5' }));
    assert.throws(() => readAlignedWorkspaceVersion(root), /out of sync/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('validates macOS and Windows release manifests and collects installers, manifests, and blockmaps', () => {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-release-dist-'));
  try {
    const zip = writeHashedArtifact(distDir, 'Pialo-0.2.4-mac-arm64.zip', 'zip-bytes');
    const dmg = writeHashedArtifact(distDir, 'Pialo-0.2.4-mac-arm64.dmg', 'dmg-bytes');
    const exe = writeHashedArtifact(distDir, 'Pialo-0.2.4-win-x64.exe', 'exe-bytes');
    fs.writeFileSync(`${zip.filePath}.blockmap`, 'zip-blockmap');
    fs.writeFileSync(`${exe.filePath}.blockmap`, 'exe-blockmap');

    fs.writeFileSync(path.join(distDir, 'latest-mac.yml'), [
      'version: 0.2.4',
      'files:',
      `  - url: Pialo-0.2.4-mac-arm64.zip`,
      `    sha512: ${zip.sha512}`,
      `    size: ${zip.size}`,
      `  - url: Pialo-0.2.4-mac-arm64.dmg`,
      `    sha512: ${dmg.sha512}`,
      `    size: ${dmg.size}`,
      '',
    ].join('\n'));

    fs.writeFileSync(path.join(distDir, 'latest.yml'), [
      'version: 0.2.4',
      'files:',
      `  - url: Pialo-0.2.4-win-x64.exe`,
      `    sha512: ${exe.sha512}`,
      `    size: ${exe.size}`,
      '',
    ].join('\n'));

    const result = collectValidatedReleaseAssets({ distDir, version: '0.2.4', macArch: 'arm64' });
    assert.match(fs.readFileSync(path.join(distDir, 'latest-mac.yml'), 'utf8'), /^minimumSystemVersion: 22\.0\.0$/m);
    assert.deepEqual(result.manifests, ['latest-mac.yml', 'latest.yml']);
    assert.deepEqual(result.assets.map((entry) => path.basename(entry)), [
      'Pialo-0.2.4-mac-arm64.dmg',
      'Pialo-0.2.4-mac-arm64.zip',
      'Pialo-0.2.4-mac-arm64.zip.blockmap',
      'Pialo-0.2.4-win-x64.exe',
      'Pialo-0.2.4-win-x64.exe.blockmap',
      'latest-mac.yml',
      'latest.yml',
    ]);

    fs.writeFileSync(path.join(distDir, 'latest-mac.yml'), [
      'version: 0.2.4',
      'files:',
      '  - url: ..%2FPialo-0.2.4-mac-arm64.zip',
      `    sha512: ${zip.sha512}`,
      `    size: ${zip.size}`,
      '',
    ].join('\n'));
    assert.throws(
      () => collectValidatedReleaseAssets({ distDir, version: '0.2.4', includeWin: false, macArch: 'arm64' }),
      /Invalid artifact filename/,
    );

    fs.writeFileSync(exe.filePath, 'tampered-exe-bytes');
    assert.throws(
      () => collectValidatedReleaseAssets({ distDir, version: '0.2.4', includeMac: false, macArch: 'arm64' }),
      /size mismatch|sha512 mismatch/,
    );
  } finally {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});

test('verifies published manifests over HTTP for both tag and latest endpoints and fails on version mismatch', async () => {
  const calls = [];
  const verified = await verifyPublishedManifests({
    repo: 'seam95/pialo',
    version: '0.2.4',
    tag: 'v0.2.4',
    checkLatest: true,
    manifests: ['latest-mac.yml', 'latest.yml'],
    retryDelayMs: 0,
    fetchImpl: async (url) => {
      calls.push(url);
      return {
        ok: true,
        status: 200,
        text: async () => 'version: 0.2.4\nfiles:\n',
      };
    },
  });
  assert.equal(verified.length, 4);
  assert.deepEqual(calls, [
    'https://github.com/seam95/pialo/releases/download/v0.2.4/latest-mac.yml',
    'https://github.com/seam95/pialo/releases/latest/download/latest-mac.yml',
    'https://github.com/seam95/pialo/releases/download/v0.2.4/latest.yml',
    'https://github.com/seam95/pialo/releases/latest/download/latest.yml',
  ]);

  const tagOnlyCalls = [];
  await verifyPublishedManifests({
    repo: 'seam95/pialo',
    version: '0.2.3',
    tag: 'v0.2.3',
    checkLatest: false,
    manifests: ['latest.yml'],
    retryDelayMs: 0,
    fetchImpl: async (url) => {
      tagOnlyCalls.push(url);
      return { ok: true, status: 200, text: async () => 'version: 0.2.3\nfiles:\n' };
    },
  });
  assert.deepEqual(tagOnlyCalls, [
    'https://github.com/seam95/pialo/releases/download/v0.2.3/latest.yml',
  ]);

  await assert.rejects(
    verifyPublishedManifests({
      repo: 'seam95/pialo',
      version: '0.2.4',
      manifests: ['latest.yml'],
      retries: 1,
      retryDelayMs: 0,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        text: async () => 'version: 0.2.3\nfiles:\n',
      }),
    }),
    /expected version 0\.2\.4, got 0\.2\.3/,
  );
});
