import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const packageDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(packageDir, '..', '..');
const webDir = path.join(repoRoot, 'packages', 'web');
const require = createRequire(import.meta.url);
const lockfilePath = path.join(repoRoot, 'bun.lock');
const cacheRoot = path.join(packageDir, '.cache', 'windows-cross-build');
const ripgrepOutputDir = path.join(packageDir, 'resources', 'ripgrep');
const targetPlatform = 'win32';
const targetArch = 'x64';

const fail = (message) => {
  throw new Error(message);
};

const run = (command, args) => {
  const result = spawnSync(command, args, { cwd: packageDir, stdio: 'inherit' });
  if (result.error) fail(`Could not run ${command}: ${result.error.message}`);
  if (result.status !== 0) fail(`${command} ${args.join(' ')} exited with ${result.status ?? result.signal}`);
};

const readLockPackage = (name) => {
  const prefix = `"${name}": `;
  const line = fs.readFileSync(lockfilePath, 'utf8').split('\n').find((entry) => entry.trim().startsWith(prefix));
  if (!line) fail(`bun.lock has no entry for ${name}`);
  const entry = JSON.parse(`{${line.trim().replace(/,$/, '')}}`)[name];
  const [specifier, , , integrity] = entry;
  const version = String(specifier).startsWith(`${name}@`) ? String(specifier).slice(name.length + 1) : '';
  if (!version || !String(integrity).startsWith('sha512-')) fail(`bun.lock entry for ${name} has no version or sha512`);
  return { version, integrity };
};

const archiveMatchesLock = (archivePath, integrity) => (
  fs.existsSync(archivePath)
  && `sha512-${crypto.createHash('sha512').update(fs.readFileSync(archivePath)).digest('base64')}` === integrity
);

const unpackLockedPackage = async (name) => {
  const { version, integrity } = readLockPackage(name);
  const slug = `${name.replace('/', '-')}-${version}`;
  const archiveName = `${name.split('/').pop()}-${version}.tgz`;
  const archivePath = path.join(cacheRoot, `${slug}.tgz`);

  if (archiveMatchesLock(archivePath, integrity)) {
    console.log(`[electron] using cached archive: ${archivePath}`);
  } else {
    const url = `https://registry.npmjs.org/${name}/-/${archiveName}`;
    console.log(`[electron] downloading ${name}@${version}`);
    const response = await fetch(url);
    if (!response.ok) fail(`Failed to download ${url}: ${response.status} ${response.statusText}`);
    fs.mkdirSync(cacheRoot, { recursive: true });
    fs.writeFileSync(archivePath, Buffer.from(await response.arrayBuffer()));
    if (!archiveMatchesLock(archivePath, integrity)) {
      fs.rmSync(archivePath, { force: true });
      fail(`Downloaded ${name}@${version} does not match the sha512 in bun.lock`);
    }
  }

  const unpackedDir = path.join(cacheRoot, slug);
  fs.rmSync(unpackedDir, { recursive: true, force: true });
  fs.mkdirSync(unpackedDir, { recursive: true });
  const tar = spawnSync('tar', ['-xzf', path.relative(unpackedDir, archivePath)], { cwd: unpackedDir, stdio: 'inherit' });
  if (tar.status !== 0) fail(`Could not unpack ${archivePath}`);
  return path.join(unpackedDir, 'package');
};

const resolvedPackageDir = (name) => path.dirname(require.resolve(`${name}/package.json`, { paths: [webDir] }));

const stageRipgrep = async () => {
  const unpacked = await unpackLockedPackage(`@vscode/ripgrep-${targetPlatform}-${targetArch}`);
  const binary = path.join(unpacked, 'bin', 'rg.exe');
  if (!fs.existsSync(binary)) fail(`${binary} is missing from the ripgrep package`);
  fs.mkdirSync(ripgrepOutputDir, { recursive: true });
  for (const entry of fs.readdirSync(ripgrepOutputDir)) {
    if (entry === '.gitkeep') continue;
    fs.rmSync(path.join(ripgrepOutputDir, entry), { recursive: true, force: true });
  }
  fs.copyFileSync(binary, path.join(ripgrepOutputDir, 'rg.exe'));
  console.log('[electron] staged resources/ripgrep/rg.exe');
};

const sherpaPackage = `sherpa-onnx-${targetPlatform === 'win32' ? 'win' : targetPlatform}-${targetArch}`;
let stagedSherpaDir = null;

const stageSherpa = async () => {
  const destination = path.join(resolvedPackageDir('sherpa-onnx-node'), 'node_modules', sherpaPackage);
  const unpacked = await unpackLockedPackage(sherpaPackage);
  if (!fs.existsSync(path.join(unpacked, 'sherpa-onnx.node'))) {
    fail(`${sherpaPackage} has no sherpa-onnx.node`);
  }
  stagedSherpaDir = destination;
  fs.rmSync(destination, { recursive: true, force: true });
  fs.cpSync(unpacked, destination, { recursive: true });
  console.log(`[electron] staged ${path.relative(repoRoot, destination)}`);
};

const removeStagedSherpa = () => {
  if (stagedSherpaDir) fs.rmSync(stagedSherpaDir, { recursive: true, force: true });
  stagedSherpaDir = null;
};

const nodePtyDir = resolvedPackageDir('node-pty');
const nodePtyBuildDir = path.join(nodePtyDir, 'build');
const nodePtyBackupDir = path.join(cacheRoot, 'node-pty-build');
let restoreNodePtyBuild = () => {};

const stageNodePty = () => {
  const prebuilds = path.join(nodePtyDir, 'prebuilds', `${targetPlatform}-${targetArch}`);
  if (!fs.existsSync(prebuilds)) fail(`${prebuilds} is missing`);
  if (fs.existsSync(path.join(nodePtyBuildDir, 'Release', 'pty.node'))) {
    fs.rmSync(nodePtyBackupDir, { recursive: true, force: true });
    fs.cpSync(nodePtyBuildDir, nodePtyBackupDir, { recursive: true });
  }
  const releaseDir = path.join(nodePtyBuildDir, 'Release');
  fs.rmSync(nodePtyBuildDir, { recursive: true, force: true });
  fs.mkdirSync(releaseDir, { recursive: true });
  fs.cpSync(prebuilds, releaseDir, { recursive: true });
  console.log('[electron] staged node-pty build/Release for win32-x64');
};

const restoreNodePty = () => {
  fs.rmSync(nodePtyBuildDir, { recursive: true, force: true });
  if (fs.existsSync(nodePtyBackupDir)) fs.cpSync(nodePtyBackupDir, nodePtyBuildDir, { recursive: true });
};

for (const [signal, exitCode] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(signal, () => {
    restoreNodePtyBuild();
    removeStagedSherpa();
    process.exit(exitCode);
  });
}

const main = async () => {
  if (process.platform !== 'darwin') fail('This script builds the Windows installer on macOS; on Windows, run "bun run package -- --win nsis --x64".');

  const version = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8')).version;

  const skipWebAssets = process.env.PIALO_SKIP_WEB_ASSETS === '1'
    && fs.existsSync(path.join(packageDir, 'resources', 'web-dist', 'index.html'))
    && fs.existsSync(path.join(packageDir, 'dist-bundle', 'entry.mjs'))
    && fs.existsSync(path.join(packageDir, 'dist-bundle', 'main.mjs'))
    && fs.existsSync(path.join(packageDir, 'dist-bundle', 'early-startup.mjs'));

  if (!skipWebAssets) {
    run('bun', ['run', 'build:web-assets']);
    run('bun', ['run', 'bundle:main']);
  }
  await stageRipgrep();

  restoreNodePtyBuild = restoreNodePty;
  try {
    await stageSherpa();
    stageNodePty();
    run(process.execPath, [path.join(__dirname, 'package.mjs'), '--win', 'nsis', `--${targetArch}`, '--publish=never']);
  } finally {
    restoreNodePty();
    restoreNodePtyBuild = () => {};
    removeStagedSherpa();
  }

  console.log(`[electron] built ${path.join(packageDir, 'dist', `Pialo-${version}-win-${targetArch}.exe`)}`);
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
