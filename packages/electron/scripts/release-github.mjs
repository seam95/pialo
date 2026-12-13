#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_GITHUB_RELEASE_SLUG,
  parseGitHubReleaseRepo,
} from '../updater-feed.mjs';
import { parseUpdateManifest, verifyUpdateManifest } from './verify-update-manifest.mjs';

const MAC_MINIMUM_DARWIN_VERSION = '22.0.0';
const WORKSPACE_PACKAGE_FILES = [
  'package.json',
  'packages/contracts/package.json',
  'packages/ui/package.json',
  'packages/web/package.json',
  'packages/electron/package.json',
];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const packageDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(packageDir, '..', '..');

const usageText = () => [
  'Usage: bun run release:github [options]',
  '',
  'Options:',
  '  --skip-build            Reuse existing artifacts in packages/electron/dist',
  '  --mac-only              Build and upload only macOS artifacts',
  '  --win-only              Build and upload only Windows x64 artifacts',
  '  --mac-arch <arch>       macOS architecture: arm64 or x64 (default: host arch)',
  '  --mac-sign <mode>       Offline macOS signing: auto, adhoc, or certificate name (default: auto)',
  '  --notes-file <path>     Markdown file for the GitHub Release body',
  '  --repo <owner/repo>     Target GitHub repository (default: seam95/pialo)',
  '  --draft                 Create the GitHub Release as a draft',
  '  --update-existing       Upload and overwrite assets on an existing release tag',
  '  --dry-run               Build and validate manifests without touching GitHub',
  '  -h, --help              Show this help',
].join('\n');

export const resolveNotesFilePath = (rawPath, { initCwd = process.env.INIT_CWD, cwd = process.cwd(), rootDir = repoRoot } = {}) => {
  if (path.isAbsolute(rawPath)) return rawPath;
  const bases = [initCwd, cwd, rootDir].filter(Boolean);
  for (const base of bases) {
    const candidate = path.resolve(base, rawPath);
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.resolve(bases[0] || rootDir, rawPath);
};

export const parseReleaseArgs = (argv, { hostArch = process.arch, initCwd = process.env.INIT_CWD, cwd = process.cwd(), rootDir = repoRoot } = {}) => {
  const options = {
    skipBuild: false,
    includeMac: true,
    includeWin: true,
    macArch: hostArch === 'arm64' ? 'arm64' : 'x64',
    macSign: 'auto',
    macSignExplicit: false,
    notesFile: null,
    repo: DEFAULT_GITHUB_RELEASE_SLUG,
    draft: false,
    updateExisting: false,
    dryRun: false,
    help: false,
  };

  let macOnly = false;
  let winOnly = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const readValue = (flag, { allowSingleDash = false } = {}) => {
      const value = argv[index + 1];
      if (!value || (value.startsWith('-') && !(allowSingleDash && value === '-'))) {
        throw new Error(`${flag} requires a value`);
      }
      index += 1;
      return value;
    };

    if (arg === '--skip-build') options.skipBuild = true;
    else if (arg === '--mac-only') macOnly = true;
    else if (arg === '--win-only') winOnly = true;
    else if (arg === '--draft') options.draft = true;
    else if (arg === '--update-existing') options.updateExisting = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '-h' || arg === '--help') options.help = true;
    else if (arg === '--mac-arch') {
      const value = readValue('--mac-arch');
      if (value !== 'arm64' && value !== 'x64') {
        throw new Error(`Unsupported --mac-arch value: ${value} (expected arm64 or x64)`);
      }
      options.macArch = value;
    } else if (arg === '--mac-sign') {
      options.macSign = readValue('--mac-sign', { allowSingleDash: true });
      options.macSignExplicit = true;
    } else if (arg === '--notes-file') {
      options.notesFile = resolveNotesFilePath(readValue('--notes-file'), { initCwd, cwd, rootDir });
    } else if (arg === '--repo') {
      const parsed = parseGitHubReleaseRepo(readValue('--repo'));
      if (!parsed) throw new Error('Invalid --repo value (expected owner/repo)');
      options.repo = parsed.slug;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (macOnly && winOnly) {
    throw new Error('--mac-only and --win-only cannot be combined');
  }
  if (macOnly) options.includeWin = false;
  if (winOnly) options.includeMac = false;

  return options;
};

export const ensureMacMinimumSystemVersion = (content, minimumSystemVersion = MAC_MINIMUM_DARWIN_VERSION) => {
  if (/^minimumSystemVersion:\s*/m.test(content)) {
    return content;
  }
  const normalized = String(content ?? '');
  if (!/^version:\s*\S+/m.test(normalized)) {
    return normalized;
  }
  return normalized.replace(/^(version:\s*\S+\r?\n)/m, `$1minimumSystemVersion: ${minimumSystemVersion}\n`);
};

export const readAlignedWorkspaceVersion = (rootDir) => {
  const versions = new Map();
  for (const relativePath of WORKSPACE_PACKAGE_FILES) {
    const fullPath = path.join(rootDir, relativePath);
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    const version = String(parsed.version ?? '').trim();
    if (!version) throw new Error(`Missing version in ${relativePath}`);
    versions.set(relativePath, version);
  }
  const unique = new Set(versions.values());
  if (unique.size !== 1) {
    const summary = [...versions.entries()].map(([file, version]) => `${file}=${version}`).join(', ');
    throw new Error(`Workspace package versions are out of sync: ${summary}`);
  }
  return [...unique][0];
};

const addIfExists = (collection, filePath) => {
  if (fs.existsSync(filePath)) {
    collection.add(filePath);
  }
};

const decodeManifestFilename = (rawUrl) => {
  const decoded = decodeURIComponent(String(rawUrl ?? '').trim());
  if (!decoded || decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\')) {
    throw new Error(`Invalid artifact filename in update manifest: ${rawUrl}`);
  }
  return decoded;
};

export const collectValidatedReleaseAssets = ({
  distDir,
  version,
  includeMac = true,
  includeWin = true,
  macArch = 'arm64',
}) => {
  const assets = new Set();
  const manifests = [];

  if (includeMac) {
    const manifestPath = path.join(distDir, 'latest-mac.yml');
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Missing ${manifestPath}; build macOS artifacts first`);
    }
    const rawManifest = fs.readFileSync(manifestPath, 'utf8');
    const normalizedManifest = ensureMacMinimumSystemVersion(rawManifest);
    if (normalizedManifest !== rawManifest) {
      fs.writeFileSync(manifestPath, normalizedManifest);
    }
    const manifest = parseUpdateManifest(normalizedManifest);
    const listedNames = manifest.files.map((entry) => decodeManifestFilename(entry.url));
    const expectedZip = `Pialo-${version}-mac-${macArch}.zip`;
    if (!listedNames.includes(expectedZip)) {
      throw new Error(`latest-mac.yml does not list ${expectedZip} (found: ${listedNames.join(', ') || 'none'})`);
    }
    const listedPaths = listedNames.map((name) => path.join(distDir, name));
    verifyUpdateManifest({ manifestPath, artifactPaths: listedPaths, expectedVersion: version });

    assets.add(manifestPath);
    manifests.push('latest-mac.yml');
    for (const filePath of listedPaths) {
      assets.add(filePath);
      addIfExists(assets, `${filePath}.blockmap`);
    }
    const dmgPath = path.join(distDir, `Pialo-${version}-mac-${macArch}.dmg`);
    addIfExists(assets, dmgPath);
    addIfExists(assets, `${dmgPath}.blockmap`);
  }

  if (includeWin) {
    const manifestPath = path.join(distDir, 'latest.yml');
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Missing ${manifestPath}; build Windows artifacts first`);
    }
    const expectedExe = path.join(distDir, `Pialo-${version}-win-x64.exe`);
    if (!fs.existsSync(expectedExe)) {
      throw new Error(`Missing ${expectedExe}; build Windows artifacts first`);
    }
    verifyUpdateManifest({ manifestPath, artifactPaths: [expectedExe], expectedVersion: version });

    assets.add(manifestPath);
    manifests.push('latest.yml');
    assets.add(expectedExe);
    addIfExists(assets, `${expectedExe}.blockmap`);
  }

  return {
    assets: [...assets].sort(),
    manifests,
  };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const verifyPublishedManifests = async ({
  repo,
  version,
  tag = `v${version}`,
  checkLatest = true,
  manifests,
  fetchImpl = fetch,
  retries = 4,
  retryDelayMs = 3000,
}) => {
  const endpoints = [];
  for (const manifestName of manifests) {
    endpoints.push({
      manifestName,
      url: `https://github.com/${repo}/releases/download/${tag}/${manifestName}`,
    });
    if (checkLatest) {
      endpoints.push({
        manifestName,
        url: `https://github.com/${repo}/releases/latest/download/${manifestName}`,
      });
    }
  }
  const verified = [];
  for (const { manifestName, url } of endpoints) {
    let lastError = null;
    for (let attempt = 1; attempt <= retries; attempt += 1) {
      try {
        const response = await fetchImpl(url, {
          headers: { 'User-Agent': 'pialo-release-verify' },
          redirect: 'follow',
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const body = await response.text();
        const parsed = parseUpdateManifest(body);
        if (parsed.version !== version) {
          throw new Error(`expected version ${version}, got ${parsed.version || '(missing)'}`);
        }
        verified.push({ manifestName, url, version: parsed.version });
        lastError = null;
        break;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        if (attempt < retries) {
          await sleep(retryDelayMs);
        }
      }
    }
    if (lastError) {
      throw new Error(`Published manifest check failed for ${url}: ${lastError.message}`);
    }
  }
  return verified;
};

const runChecked = (command, args, { cwd = packageDir, env = process.env, capture = false } = {}) => {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const details = capture ? `${result.stderr || result.stdout || ''}`.trim() : '';
    throw new Error(`${command} ${args.join(' ')} failed (${result.status ?? result.signal})${details ? `: ${details}` : ''}`);
  }
  return result;
};

const resolveReleaseNotes = ({ version, notesFile }) => {
  if (notesFile) {
    if (!fs.existsSync(notesFile)) {
      throw new Error(`Release notes file not found: ${notesFile}`);
    }
    return {
      title: `Pialo v${version}`,
      notesFile,
      cleanup: () => {},
    };
  }

  const changelogFile = path.join(repoRoot, 'changelog', `${version}.md`);
  if (fs.existsSync(changelogFile)) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-release-notes-'));
    const outputFile = path.join(tempDir, 'release-notes.md');
    const result = runChecked(process.execPath, [
      path.join(repoRoot, 'scripts', 'changelog', 'release-notes.mjs'),
      version,
      outputFile,
    ], { cwd: repoRoot, capture: true });
    const titleSuffix = result.stdout.trim();
    return {
      title: titleSuffix ? `Pialo v${version}: ${titleSuffix}` : `Pialo v${version}`,
      notesFile: outputFile,
      cleanup: () => fs.rmSync(tempDir, { recursive: true, force: true }),
    };
  }

  return {
    title: `Pialo v${version}`,
    notesFile: null,
    cleanup: () => {},
  };
};

const hasFullAppleNotarizeEnv = (env = process.env) => Boolean(
  env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID,
);

const buildArtifacts = ({ includeMac, includeWin, macArch, macSign, macSignExplicit }) => {
  if (includeMac) {
    if (process.platform !== 'darwin') {
      throw new Error('Building macOS artifacts requires macOS. Pass --win-only or --skip-build on other platforms.');
    }
    const buildEnv = { ...process.env };
    if (macSignExplicit || !hasFullAppleNotarizeEnv(buildEnv)) {
      buildEnv.PIALO_DISABLE_NOTARIZE = '1';
      buildEnv.PIALO_MAC_SIGN_IDENTITY = macSign;
    }
    runChecked('bun', ['run', 'package', '--', '--mac', `--${macArch}`, '--publish=never'], {
      cwd: packageDir,
      env: buildEnv,
    });
    const macManifestPath = path.join(packageDir, 'dist', 'latest-mac.yml');
    if (fs.existsSync(macManifestPath)) {
      const updated = ensureMacMinimumSystemVersion(fs.readFileSync(macManifestPath, 'utf8'));
      fs.writeFileSync(macManifestPath, updated);
    }
  }

  if (includeWin) {
    if (process.platform === 'darwin') {
      const winEnv = { ...process.env };
      if (includeMac) winEnv.PIALO_SKIP_WEB_ASSETS = '1';
      runChecked(process.execPath, [path.join(__dirname, 'package-windows-on-macos.mjs')], {
        cwd: packageDir,
        env: winEnv,
      });
    } else if (process.platform === 'win32') {
      runChecked('bun', ['run', 'package', '--', '--win', 'nsis', '--x64', '--publish=never'], {
        cwd: packageDir,
      });
    } else {
      throw new Error('Building Windows artifacts requires macOS (cross-build) or Windows. Pass --skip-build or --mac-only.');
    }
  }
};

const inspectExistingRelease = ({ tag, repo }) => {
  const result = spawnSync('gh', ['release', 'view', tag, '-R', repo, '--json', 'isDraft,isLatest,isPrerelease'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.status !== 0) return null;
  try {
    return JSON.parse(result.stdout);
  } catch {
    return { isDraft: false, isLatest: false, isPrerelease: false };
  }
};

const main = async () => {
  const options = parseReleaseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usageText());
    return;
  }

  const version = readAlignedWorkspaceVersion(repoRoot);
  const tag = `v${version}`;
  const distDir = path.join(packageDir, 'dist');

  if (!options.skipBuild) {
    buildArtifacts(options);
  }

  const { assets, manifests } = collectValidatedReleaseAssets({
    distDir,
    version,
    includeMac: options.includeMac,
    includeWin: options.includeWin,
    macArch: options.macArch,
  });

  console.log(`[release] validated ${assets.length} release files for ${tag} (${options.repo}):`);
  for (const filePath of assets) {
    const sizeMb = (fs.statSync(filePath).size / (1024 * 1024)).toFixed(2);
    console.log(`  - ${path.basename(filePath)} (${sizeMb} MB)`);
  }

  if (options.dryRun) {
    console.log('[release] dry run complete; GitHub Release was not modified.');
    return;
  }

  runChecked('gh', ['auth', 'status'], { cwd: repoRoot, capture: true });

  const existing = inspectExistingRelease({ tag, repo: options.repo });
  if (existing && !options.updateExisting) {
    throw new Error(`Release ${tag} already exists on ${options.repo}. Bump the version or pass --update-existing to overwrite assets.`);
  }

  let isDraftRelease = options.draft;
  let shouldCheckLatest = !options.draft;

  if (existing) {
    isDraftRelease = Boolean(existing.isDraft);
    shouldCheckLatest = Boolean(existing.isLatest) && !existing.isDraft && !existing.isPrerelease;
    runChecked('gh', ['release', 'upload', tag, '-R', options.repo, '--clobber', ...assets], {
      cwd: repoRoot,
    });
  } else {
    const notes = resolveReleaseNotes({ version, notesFile: options.notesFile });
    try {
      const createArgs = ['release', 'create', tag, '-R', options.repo, '--title', notes.title];
      if (options.draft) createArgs.push('--draft');
      if (notes.notesFile) {
        createArgs.push('--notes-file', notes.notesFile);
      } else {
        createArgs.push('--notes', `Pialo ${tag}`);
      }
      runChecked('gh', [...createArgs, ...assets], { cwd: repoRoot });
    } finally {
      notes.cleanup();
    }
  }

  if (!isDraftRelease) {
    const verified = await verifyPublishedManifests({
      repo: options.repo,
      version,
      tag,
      checkLatest: shouldCheckLatest,
      manifests,
    });
    for (const item of verified) {
      console.log(`[release] verified live manifest: ${item.url} (version ${item.version})`);
    }
  }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[release] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
