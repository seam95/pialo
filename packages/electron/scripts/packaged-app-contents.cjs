const fs = require('node:fs');
const path = require('node:path');
const { readBinaryArchitecture } = require('./binary-architecture.mjs');
const { SPEECH_NATIVE_PACKAGES, speechPlatformPackage } = require('./speech-native-packages.cjs');

const WEB_PACKAGE = 'node_modules/@pialo/web';
const conptyPath = (arch) => `${WEB_PACKAGE}/build/server/lib/terminal/conpty/win32-${arch}/conpty.node`;

const FORBIDDEN_DIRECTORIES = [`${WEB_PACKAGE}/dist`, `${WEB_PACKAGE}/server`, `${WEB_PACKAGE}/bin`];

const APP_FILES = [
  'dist-bundle/entry.mjs',
  'dist-bundle/main.mjs',
  'dist-bundle/early-startup.mjs',
  'dist-bundle/service.mjs',
  'dist-bundle/server-build.json',
  'preload.cjs',
  'package.json',
];

const REQUIRED_FILES = [
  ...APP_FILES,
  `${WEB_PACKAGE}/package.json`,
  `${WEB_PACKAGE}/build/server/index.js`,
  `${WEB_PACKAGE}/build/server/index.js.map`,
  `${WEB_PACKAGE}/build/bin/cli.js`,
];

const REQUIRED_ARCHIVE_PACKAGES = [
  {
    label: '@earendil-works/pi-coding-agent',
    pattern: /(?:^|\/)node_modules\/@earendil-works\/pi-coding-agent\/dist\/index\.js$/,
  },
  {
    label: '@earendil-works/pi-agent-core',
    pattern: /(?:^|\/)node_modules\/@earendil-works\/pi-agent-core\/dist\/index\.js$/,
  },
  {
    label: '@earendil-works/pi-ai',
    pattern: /(?:^|\/)node_modules\/@earendil-works\/pi-ai\/dist\/index\.js$/,
  },
  {
    label: 'pi-ai extension view',
    pattern: /(?:^|\/)node_modules\/@earendil-works\/pi-coding-agent\/dist\/core\/extensions\/pi-ai-extension-view\.js$/,
  },
  {
    label: 'pi-ai compat view',
    pattern: /(?:^|\/)node_modules\/@earendil-works\/pi-ai\/dist\/compat\.js$/,
  },
  {
    label: 'jiti',
    pattern: /(?:^|\/)node_modules\/jiti\/package\.json$/,
  },
  {
    label: 'typebox',
    pattern: /^node_modules\/typebox\/package\.json$/,
  },
  {
    label: 'TypeBox entrypoint',
    pattern: /^node_modules\/typebox\/build\/index\.mjs$/,
  },
  {
    label: '@pialo/contracts',
    pattern: /(?:^|\/)node_modules\/@pialo\/contracts\/dist\/index\.js$/,
  },
  {
    label: 'node-pty package',
    pattern: /(?:^|\/)node_modules\/node-pty\/package\.json$/,
    mayBeUnpacked: true,
  },
  {
    label: 'sherpa-onnx-node package',
    pattern: /(?:^|\/)node_modules\/sherpa-onnx-node\/package\.json$/,
    mayBeUnpacked: true,
  },
  {
    label: 'piper-phonemize-node package',
    pattern: /(?:^|\/)node_modules\/piper-phonemize-node\/package\.json$/,
    mayBeUnpacked: true,
  },
];

const RIPGREP_PLATFORM_PACKAGE = /(?:^|\/)node_modules\/@vscode\/ripgrep-[^/]+\//;
const SPEECH_PLATFORM_PACKAGE = /(?:^|\/)node_modules\/((?:sherpa-onnx|piper-phonemize)-(?:darwin|linux|win)-[^/]+)\//;

const BUILT_IN_SKILL_FILES = [
  'visualize/SKILL.md',
  'visualize/mockups.md',
  'visualize/maps.md',
  'visualize/technical-illustrations.md',
  'visualize/scripts/check-viz.mjs',
  'visualize/scripts/chart-validator.generated.mjs',
  'visualize/charts/annotations.md',
  'visualize/charts/area.md',
  'visualize/charts/bar.md',
  'visualize/charts/box-plot.md',
  'visualize/charts/cartesian-inputs.md',
  'visualize/charts/composition.md',
  'visualize/charts/controls.md',
  'visualize/charts/funnel.md',
  'visualize/charts/heatmap.md',
  'visualize/charts/histogram.md',
  'visualize/charts/instructions.md',
  'visualize/charts/line.md',
  'visualize/charts/pie.md',
  'visualize/charts/ranking.md',
  'visualize/charts/sankey.md',
  'visualize/charts/scatter.md',
  'visualize/charts/sparkline.md',
  'visualize/charts/waterfall.md',
  'visualize/widgets/calendar.md',
  'visualize/widgets/flamechart.md',
  'visualize/widgets/stacktrace.md',
  'visualize/widgets/waterfall.md',
];

const readVizAssetsVersion = () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'contracts', 'src', 'visualization.ts'), 'utf8');
  const match = /VIZ_ASSETS_VERSION = ['"]([^'"]+)['"]/.exec(source);
  if (match === null) throw new Error('packaged-app-contents: VIZ_ASSETS_VERSION is missing from contracts');
  return match[1];
};

const VIZ_ASSETS_VERSION = readVizAssetsVersion();

const VIZ_ASSET_FILES = [
  'charts.js',
  'shell.css',
  'shell-runtime.js',
  'standalone-host-bridge.js',
  'tailwind-browser.js',
  'tweak.js',
  'widgets-calendar.js',
  'widgets-flame-chart.js',
  'widgets-stack-trace.js',
  'widgets-waterfall.js',
];

const REQUIRED_UNPACKED_FILES = [
  `${WEB_PACKAGE}/build/server/lib/git/credential-helper.js`,
  `${WEB_PACKAGE}/build/server/lib/git/credential-helper-runtime.js`,
  `${WEB_PACKAGE}/build/server/lib/git/ssh-wrapper.js`,
  `${WEB_PACKAGE}/build/server/lib/git/ssh-wrapper-runtime.js`,
  'node_modules/piper-phonemize-node/espeak-ng-data/phontab',
];

const platformName = (platform) => (platform === 'win32' ? 'win' : platform);

const nodePtyRequirements = ({ platform, arch }, hasPath) => {
  const directories = ['build/Release', 'build/Debug', `prebuilds/${platform}-${arch}`].map((directory) => `node_modules/node-pty/${directory}`);
  if (platform === 'win32') {
    return ['conpty.node', 'conpty_console_list.node'].map((name) => ({
      label: `node-pty ${name} for win32-${arch}`,
      paths: directories.map((directory) => `${directory}/${name}`),
    }));
  }
  const requirements = [
    {
      label: `node-pty pty.node for ${platform}-${arch}`,
      paths: directories.map((directory) => `${directory}/pty.node`),
    },
  ];
  if (platform === 'darwin') {
    requirements.push({
      label: `node-pty spawn-helper for darwin-${arch}`,
      paths: [`${directories.find((directory) => hasPath(`${directory}/pty.node`)) ?? directories[0]}/spawn-helper`],
    });
  }
  return requirements;
};

const SHERPA_FILES = {
  darwin: [
    'sherpa-onnx.node',
    'libonnxruntime.dylib',
    'libsherpa-onnx-c-api.dylib',
  ],
  linux: [
    'sherpa-onnx.node',
    'libonnxruntime.so',
    'libsherpa-onnx-c-api.so',
  ],
  win32: [
    'sherpa-onnx.node',
    'onnxruntime.dll',
    'sherpa-onnx-c-api.dll',
  ],
};

const PIPER_FILES = {
  darwin: [
    'piper-phonemize.node',
    'libpiper_phonemize_core.dylib',
  ],
  linux: [
    'piper-phonemize.node',
    'libpiper_phonemize_core.so',
  ],
  win32: [
    'piper-phonemize.node',
    'piper_phonemize_core.dll',
  ],
};

const sherpaRequirements = ({ platform, arch }, hasPath) => {
  const files = SHERPA_FILES[platform];
  if (!files) return [];
  const packageDir = `sherpa-onnx-${platformName(platform)}-${arch}`;
  const directories = [
    `node_modules/${packageDir}`,
    `node_modules/sherpa-onnx-node/node_modules/${packageDir}`,
  ];
  const selected = directories.find((directory) => hasPath(`${directory}/sherpa-onnx.node`)) ?? directories[0];
  return files.map((file) => ({
    label: `${packageDir}/${file}`,
    paths: [`${selected}/${file}`],
  }));
};

const piperRequirements = ({ platform, arch }, hasPath) => {
  const files = PIPER_FILES[platform];
  if (!files) return [];
  const packageDir = `piper-phonemize-${platformName(platform)}-${arch}`;
  const directories = [
    `node_modules/${packageDir}`,
    `node_modules/piper-phonemize-node/node_modules/${packageDir}`,
  ];
  const selected = directories.find((directory) => hasPath(`${directory}/piper-phonemize.node`)) ?? directories[0];
  return files.map((file) => ({
    label: `${packageDir}/${file}`,
    paths: [`${selected}/${file}`],
  }));
};

const nativeRequirements = (target, hasPath = () => false) => {
  const requirements = [
    ...REQUIRED_UNPACKED_FILES.map((file) => ({ label: file, paths: [file] })),
    ...nodePtyRequirements(target, hasPath),
    ...sherpaRequirements(target, hasPath),
    ...piperRequirements(target, hasPath),
  ];
  if (target.platform === 'win32') {
    requirements.push({
      label: `7zip decoder for win32-${target.arch}`,
      paths: [`node_modules/7zip-bin/win/${target.arch}/7za.exe`],
    });
  }
  return requirements;
};

const readAsarFiles = (asarPath) => {
  const descriptor = fs.openSync(asarPath, 'r');
  try {
    const prefix = Buffer.alloc(16);
    fs.readSync(descriptor, prefix, 0, prefix.length, 0);
    const headerLength = prefix.readUInt32LE(12);
    const header = Buffer.alloc(headerLength);
    fs.readSync(descriptor, header, 0, headerLength, 16);
    const files = [];
    const visit = (node, prefixPath) => {
      for (const [name, entry] of Object.entries(node.files)) {
        const entryPath = prefixPath ? `${prefixPath}/${name}` : name;
        if (entry.files) {
          visit(entry, entryPath);
        } else {
          files.push({ path: entryPath, unpacked: entry.unpacked === true });
        }
      }
    };
    visit(JSON.parse(header.toString('utf8')), '');
    return files;
  } finally {
    fs.closeSync(descriptor);
  }
};

const findPackagedAppContentProblems = (files, target = { platform: process.platform, arch: process.arch }) => {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const problems = [];
  for (const file of files) {
    if (
      file.path.startsWith(`${WEB_PACKAGE}/build/server/lib/terminal/conpty/`)
      && file.path.endsWith('/conpty.node')
      && (target.platform !== 'win32' || file.path !== conptyPath(target.arch))
    ) {
      problems.push(`Unexpected ConPTY binding: ${file.path}`);
    }
  }
  const strayAppFiles = files.filter((file) => !file.path.startsWith('node_modules/') && !APP_FILES.includes(file.path));
  if (strayAppFiles.length > 0) {
    const examples = strayAppFiles.slice(0, 5).map((file) => file.path).join(', ');
    problems.push(`${strayAppFiles.length} unexpected files outside node_modules (${examples})`);
  }
  for (const directory of FORBIDDEN_DIRECTORIES) {
    const count = files.filter((file) => file.path.startsWith(`${directory}/`)).length;
    if (count > 0) problems.push(`${directory} must not be packaged (${count} files found)`);
  }
  const platformPackageFiles = files.filter((file) => RIPGREP_PLATFORM_PACKAGE.test(file.path)).length;
  if (platformPackageFiles > 0) {
    problems.push(`@vscode/ripgrep platform packages must not be packaged (${platformPackageFiles} files found); the binary ships in Resources/ripgrep`);
  }
  const targetSpeechPackages = new Set(SPEECH_NATIVE_PACKAGES.map(({ prefix }) => speechPlatformPackage(prefix, target)));
  const foreignSpeechPackages = new Set(files
    .map((file) => SPEECH_PLATFORM_PACKAGE.exec(file.path)?.[1])
    .filter((name) => name && !targetSpeechPackages.has(name)));
  for (const name of foreignSpeechPackages) {
    problems.push(`${name} must not be packaged; the speech worker loads only the target's addons`);
  }
  for (const required of REQUIRED_FILES) {
    if (!byPath.has(required)) problems.push(`${required} is missing`);
  }
  for (const required of REQUIRED_ARCHIVE_PACKAGES) {
    const matches = files.filter((file) => required.pattern.test(file.path));
    if (matches.length === 0) {
      problems.push(`${required.label} is missing from the archive`);
    } else if (!required.mayBeUnpacked && matches.some((file) => file.unpacked)) {
      problems.push(`${required.label} must stay packed inside app.asar`);
    }
  }
  for (const requirement of nativeRequirements(target, (candidate) => byPath.has(candidate))) {
    const found = requirement.paths.find((candidate) => byPath.has(candidate));
    if (!found) {
      problems.push(`${requirement.label} is missing (checked ${requirement.paths.join(', ')})`);
    } else if (!byPath.get(found).unpacked) {
      problems.push(`${found} must be unpacked from the asar`);
    }
  }
  return problems;
};

const verifyPackagedAppContents = (resourcesPath, target = { platform: process.platform, arch: process.arch }) => {
  const asarPath = path.join(resourcesPath, 'app.asar');
  const files = readAsarFiles(asarPath);
  const problems = findPackagedAppContentProblems(files, target);
  const checkArchitecture = (file) => {
    try {
      const arch = readBinaryArchitecture(file, target.platform);
      if (arch !== target.arch) problems.push(`${file} is ${arch}, expected ${target.arch}`);
    } catch (error) {
      problems.push(error.message);
    }
  };
  const present = new Set(files.map((file) => file.path));
  if (target.platform === 'win32' && present.has(conptyPath(target.arch))) {
    const physical = path.join(`${asarPath}.unpacked`, conptyPath(target.arch));
    if (!fs.statSync(physical, { throwIfNoEntry: false })?.isFile()) {
      problems.push(`${conptyPath(target.arch)} is missing from app.asar.unpacked`);
    } else {
      checkArchitecture(physical);
      const { verifyBinding } = require('../../web/server/lib/terminal/conpty/loader.cjs');
      verifyBinding(physical, target.arch, require('../../web/package.json').dependencies['node-pty']);
    }
  }
  for (const requirement of nativeRequirements(target, (candidate) => present.has(candidate))) {
    const found = requirement.paths.find((candidate) => present.has(candidate));
    if (!found) continue;
    const physical = path.join(`${asarPath}.unpacked`, found);
    if (!fs.statSync(physical, { throwIfNoEntry: false })?.isFile()) {
      problems.push(`${found} is missing from app.asar.unpacked`);
    } else if (!REQUIRED_UNPACKED_FILES.includes(found)) {
      checkArchitecture(physical);
    }
  }
  const ripgrep = path.join(resourcesPath, 'ripgrep', target.platform === 'win32' ? 'rg.exe' : 'rg');
  if (!fs.statSync(ripgrep, { throwIfNoEntry: false })?.isFile()) {
    problems.push(`${ripgrep} is missing; run prepare:ripgrep before packaging`);
  } else checkArchitecture(ripgrep);
  for (const relative of BUILT_IN_SKILL_FILES) {
    const file = path.join(resourcesPath, 'built-in-skills', relative);
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
      problems.push(`${file} is missing; run build:web-assets before packaging`);
    }
  }
  const vizVersionDirectory = path.join(resourcesPath, 'web-dist', 'viz-assets', VIZ_ASSETS_VERSION);
  if (!fs.statSync(vizVersionDirectory, { throwIfNoEntry: false })?.isDirectory()) {
    problems.push(`${vizVersionDirectory} is missing; run build:web-assets before packaging`);
  } else {
    for (const name of VIZ_ASSET_FILES) {
      const file = path.join(vizVersionDirectory, name);
      if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
        problems.push(`${file} is missing; run build:web-assets before packaging`);
      }
    }
  }
  if (problems.length > 0) {
    throw new Error(`Packaged app contents check failed for ${asarPath}:\n- ${problems.join('\n- ')}`);
  }
};

module.exports = {
  findPackagedAppContentProblems,
  nativeRequirements,
  readAsarFiles,
  verifyPackagedAppContents,
};
