const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const {
  findPackagedAppContentProblems,
  nativeRequirements,
  readAsarFiles,
  verifyPackagedAppContents,
} = require('./packaged-app-contents.cjs');

const web = 'node_modules/@pialo/web';
const helpers = [
  `${web}/build/server/lib/git/credential-helper.js`,
  `${web}/build/server/lib/git/credential-helper-runtime.js`,
  `${web}/build/server/lib/git/ssh-wrapper.js`,
  `${web}/build/server/lib/git/ssh-wrapper-runtime.js`,
  'node_modules/piper-phonemize-node/espeak-ng-data/phontab',
];

const ARCHIVE_PACKAGES = [
  'node_modules/@earendil-works/pi-coding-agent/dist/index.js',
  'node_modules/@earendil-works/pi-agent-core/dist/index.js',
  'node_modules/@earendil-works/pi-ai/dist/index.js',
  'node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/pi-ai-extension-view.js',
  'node_modules/@earendil-works/pi-ai/dist/compat.js',
  'node_modules/jiti/package.json',
  'node_modules/typebox/package.json',
  'node_modules/typebox/build/index.mjs',
  'node_modules/@pialo/contracts/dist/index.js',
  'node_modules/node-pty/package.json',
  'node_modules/sherpa-onnx-node/package.json',
  'node_modules/piper-phonemize-node/package.json',
];

const target = (platform = process.platform, arch = process.arch) => ({ platform, arch });

const completeApp = (architecture = target()) => [
  ...['dist-bundle/entry.mjs', 'dist-bundle/main.mjs', 'dist-bundle/early-startup.mjs', 'dist-bundle/service.mjs', 'dist-bundle/server-build.json', 'preload.cjs', 'package.json'],
  `${web}/package.json`,
  `${web}/build/server/index.js`,
  `${web}/build/server/index.js.map`,
  `${web}/build/bin/cli.js`,
  ...ARCHIVE_PACKAGES,
  ...helpers,
].map((filePath) => ({ path: filePath, unpacked: false }))
  .concat(nativeRequirements(architecture).map((requirement) => ({
    path: requirement.paths[0],
    unpacked: true,
  })));

const without = (files, prefix) => files.filter((file) => !file.path.startsWith(prefix));

const writeAsar = (directory, header) => {
  const json = Buffer.from(JSON.stringify(header), 'utf8');
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(json.length + 8, 4);
  prefix.writeUInt32LE(json.length + 4, 8);
  prefix.writeUInt32LE(json.length, 12);
  const asarPath = path.join(directory, 'app.asar');
  fs.writeFileSync(asarPath, Buffer.concat([prefix, json]));
  return asarPath;
};

const asarHeader = (files) => {
  const root = { files: {} };
  for (const file of files) {
    const parts = file.path.split('/');
    let node = root;
    for (const part of parts.slice(0, -1)) {
      node.files[part] = node.files[part] || { files: {} };
      node = node.files[part];
    }
    node.files[parts.at(-1)] = { size: 1, unpacked: file.unpacked === true };
  }
  return root;
};

test('a complete app has no problems on every supported target', () => {
  for (const architecture of [
    target('darwin', 'arm64'),
    target('darwin', 'x64'),
    target('linux', 'x64'),
    target('linux', 'arm64'),
    target('win32', 'x64'),
    target('win32', 'arm64'),
  ]) {
    assert.deepEqual(findPackagedAppContentProblems(completeApp(architecture), architecture), [],
      `${architecture.platform}-${architecture.arch}`);
  }
});

test('macOS requires node-pty spawn-helper for the target architecture', () => {
  for (const arch of ['x64', 'arm64']) {
    const architecture = target('darwin', arch);
    const files = without(without(completeApp(architecture), 'node_modules/node-pty/build/'), 'node_modules/node-pty/prebuilds/')
      .concat([
        { path: `node_modules/node-pty/build/Release/pty.node`, unpacked: true },
        { path: `node_modules/node-pty/prebuilds/darwin-${arch}/pty.node`, unpacked: true },
        { path: `node_modules/node-pty/prebuilds/darwin-${arch}/spawn-helper`, unpacked: true },
      ]);
    assert.deepEqual(findPackagedAppContentProblems(files, architecture), [
      `node-pty spawn-helper for darwin-${arch} is missing (checked node_modules/node-pty/build/Release/spawn-helper)`,
    ]);
  }
});

test('Linux and Windows use the target node-pty binaries', () => {
  const linuxtarget = target('linux', 'arm64');
  assert.deepEqual(nativeRequirements(linuxtarget).map((requirement) => requirement.paths[0]), [
    ...helpers,
    'node_modules/node-pty/build/Release/pty.node',
    'node_modules/sherpa-onnx-linux-arm64/sherpa-onnx.node',
    'node_modules/sherpa-onnx-linux-arm64/libonnxruntime.so',
    'node_modules/sherpa-onnx-linux-arm64/libsherpa-onnx-c-api.so',
    'node_modules/piper-phonemize-linux-arm64/piper-phonemize.node',
    'node_modules/piper-phonemize-linux-arm64/libpiper_phonemize_core.so',
  ]);
  const windows = target('win32', 'x64');
  const windowsPaths = nativeRequirements(windows).map((requirement) => requirement.paths[0]);
  assert.equal(windowsPaths.includes('node_modules/node-pty/build/Release/conpty.node'), true);
  assert.equal(windowsPaths.includes('node_modules/node-pty/build/Release/conpty_console_list.node'), true);
  assert.equal(windowsPaths.some((file) => file.endsWith('spawn-helper')), false);
});

test('Windows arm64 packages require the arm64 speech addons and reject foreign ones', () => {
  const architecture = target('win32', 'arm64');
  assert.deepEqual(findPackagedAppContentProblems(completeApp(architecture), architecture), []);
  const withoutAddons = completeApp(architecture).filter((file) => (
    !file.path.endsWith('/sherpa-onnx.node') && !file.path.endsWith('/piper-phonemize.node')
  ));
  assert.deepEqual(findPackagedAppContentProblems(withoutAddons, architecture), [
    'sherpa-onnx-win-arm64/sherpa-onnx.node is missing (checked node_modules/sherpa-onnx-win-arm64/sherpa-onnx.node)',
    'piper-phonemize-win-arm64/piper-phonemize.node is missing (checked node_modules/piper-phonemize-win-arm64/piper-phonemize.node)',
  ]);
  const hostAddons = [
    { path: 'node_modules/sherpa-onnx-win-x64/sherpa-onnx.node', unpacked: true },
    { path: 'node_modules/piper-phonemize-win-x64/piper-phonemize.node', unpacked: true },
  ];
  assert.deepEqual(findPackagedAppContentProblems([...completeApp(architecture), ...hostAddons], architecture), [
    'sherpa-onnx-win-x64 must not be packaged; the speech worker loads only the target\'s addons',
    'piper-phonemize-win-x64 must not be packaged; the speech worker loads only the target\'s addons',
  ]);
});

test('Windows packages require an unpacked decoder for the target architecture', () => {
  for (const arch of ['x64', 'arm64']) {
    const architecture = target('win32', arch);
    const decoder = `node_modules/7zip-bin/win/${arch}/7za.exe`;
    const files = completeApp(architecture).filter((file) => !file.path.startsWith('node_modules/7zip-bin/'));
    assert.deepEqual(findPackagedAppContentProblems(files, architecture), [`7zip decoder for win32-${arch} is missing (checked ${decoder})`]);
    assert.deepEqual(findPackagedAppContentProblems([...files, { path: decoder, unpacked: false }], architecture), [`${decoder} must be unpacked from the asar`]);
    assert.deepEqual(findPackagedAppContentProblems([...files, { path: decoder, unpacked: true }], architecture), []);
  }
});

test('missing Pi, jiti, typebox or contracts archive entries are reported', () => {
  for (const filePath of ARCHIVE_PACKAGES) {
    const files = completeApp().filter((file) => file.path !== filePath);
    assert.equal(
      findPackagedAppContentProblems(files).some((problem) => problem.includes('is missing from the archive')),
      true,
      filePath,
    );
  }
});

test('the hook requires TypeBox at the host entry resolution depth', () => {
  const files = completeApp()
    .filter((file) => file.path !== 'node_modules/typebox/package.json')
    .concat([{ path: 'node_modules/@earendil-works/pi-coding-agent/node_modules/typebox/package.json', unpacked: false }]);
  assert.deepEqual(findPackagedAppContentProblems(files), ['typebox is missing from the archive']);
});

test('the TypeBox module must stay packed inside the archive', () => {
  const files = completeApp().map((file) => file.path === 'node_modules/typebox/build/index.mjs' ? { ...file, unpacked: true } : file);
  assert.deepEqual(findPackagedAppContentProblems(files), ['TypeBox entrypoint must stay packed inside app.asar']);
});

test('packaging keeps only the target Windows decoder and no decoders on macOS or Linux', () => {
  const builderPaths = [require.resolve('electron-builder')];
  const { getNodeModuleFileMatcher } = require(require.resolve('app-builder-lib/out/fileMatcher.js', { paths: builderPaths }));
  const { expandMacro } = require(require.resolve('app-builder-lib/out/util/macroExpander.js', { paths: builderPaths }));
  const { build } = require('../package.json');
  const appDir = path.resolve(__dirname, '..');
  for (const targetOs of ['win', 'mac', 'linux']) {
    for (const arch of ['x64', 'arm64']) {
      const matcher = getNodeModuleFileMatcher(appDir, appDir, (pattern) => (
        expandMacro(pattern, arch, {}, { os: targetOs })
      ), build[targetOs], { config: build, debugLogger: { isEnabled: false } });
      const filter = matcher.createFilter();
      for (const decoderOs of ['win', 'mac', 'linux']) {
        for (const decoderArch of ['ia32', 'x64', 'arm64']) {
          const decoder = `node_modules/7zip-bin/${decoderOs}/${decoderArch}/7za${decoderOs === 'win' ? '.exe' : ''}`;
          assert.equal(filter(path.join(appDir, decoder), { isDirectory: () => false }),
            targetOs === 'win' && decoderOs === 'win' && arch === decoderArch,
            `${targetOs}/${arch}: ${decoder}`);
        }
      }
      assert.equal(filter(path.join(appDir, 'node_modules/7zip-bin/index.js'), { isDirectory: () => false }), true);
      const expectedSpeechOs = targetOs === 'mac' ? 'darwin' : targetOs;
      for (const speechOs of ['win', 'darwin', 'linux']) {
        for (const speechArch of ['ia32', 'x64', 'arm64']) {
          for (const addon of [`sherpa-onnx-${speechOs}-${speechArch}/sherpa-onnx.node`, `piper-phonemize-${speechOs}-${speechArch}/piper-phonemize.node`]) {
            assert.equal(
              filter(path.join(appDir, 'node_modules', addon), { isDirectory: () => false }),
              speechOs === expectedSpeechOs && speechArch === arch,
              `${targetOs}/${arch}: ${addon}`,
            );
          }
        }
      }
      assert.equal(filter(path.join(appDir, 'node_modules/sherpa-onnx-node/addon.js'), { isDirectory: () => false }), true);
      assert.equal(filter(path.join(appDir, 'node_modules/piper-phonemize-node/addon.js'), { isDirectory: () => false }), true);
      for (const [file, included] of [
        [`${web}/build/server/index.js`, true],
        [`${web}/build/server/index.js.map`, true],
        [`${web}/build/server/index.d.ts`, false],
        [`${web}/server/index.js`, false],
        [`${web}/bin/cli.js`, false],
        ['node_modules/luxon/build/node/luxon.js.map', false],
        ['node_modules/@pialo/sdk/dist/index.js.map', false],
      ]) {
        assert.equal(filter(path.join(appDir, file), { isDirectory: () => false }), included, file);
      }
    }
  }
});

test('the web build output inside the archive is rejected', () => {
  const files = [...completeApp(), { path: `${web}/dist/assets/index.js`, unpacked: false }];
  assert.deepEqual(findPackagedAppContentProblems(files), [`${web}/dist must not be packaged (1 files found)`]);
});

test('ripgrep platform packages inside the archive are rejected', () => {
  const files = [...completeApp(), { path: 'node_modules/@vscode/ripgrep-darwin-arm64/bin/rg', unpacked: false }];
  assert.deepEqual(findPackagedAppContentProblems(files), [
    '@vscode/ripgrep platform packages must not be packaged (1 files found); the binary ships in Resources/ripgrep',
  ]);
  assert.deepEqual(findPackagedAppContentProblems([...completeApp(), { path: 'node_modules/@vscode/ripgrep/lib/index.js', unpacked: false }]), []);
});

test('files copied from outside the allowlist are rejected', () => {
  const files = [...completeApp(), ...['main.mjs', '.cache/stray.mjs'].map((filePath) => ({ path: filePath, unpacked: false }))];
  assert.deepEqual(findPackagedAppContentProblems(files), ['2 unexpected files outside node_modules (main.mjs, .cache/stray.mjs)']);
});

test('a missing server entry or a packed git helper is reported', () => {
  const files = completeApp()
    .filter((file) => file.path !== `${web}/build/server/index.js`)
    .map((file) => (file.path === helpers[0] ? { ...file, unpacked: false } : file));
  assert.deepEqual(findPackagedAppContentProblems(files), [
    `${web}/build/server/index.js is missing`,
    `${helpers[0]} must be unpacked from the asar`,
  ]);
});

test('a native module that stays packed is rejected', () => {
  const architecture = target();
  const ptyNode = nativeRequirements(architecture).find((requirement) => requirement.label.includes('.node'))?.paths[0];
  assert.ok(ptyNode);
  const files = completeApp(architecture).map((file) => (
    file.path === ptyNode ? { ...file, unpacked: false } : file
  ));
  assert.deepEqual(findPackagedAppContentProblems(files, architecture), [
    `${ptyNode} must be unpacked from the asar`,
  ]);
});

test('reads nested files and the unpacked flag from an asar header', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-asar-'));
  try {
    const asarPath = writeAsar(directory, {
      files: {
        'preload.cjs': { size: 1, offset: '0' },
        node_modules: { files: { pkg: { files: { 'index.js': { size: 1, unpacked: true } } } } },
      },
    });
    assert.deepEqual(readAsarFiles(asarPath), [
      { path: 'preload.cjs', unpacked: false },
      { path: 'node_modules/pkg/index.js', unpacked: true },
    ]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the physical check requires every unpacked native asset beside the archive', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-asar-'));
  try {
    const resources = path.join(directory, 'Resources');
    fs.mkdirSync(resources, { recursive: true });
    const architecture = target('darwin', 'arm64');
    writeAsar(resources, asarHeader(completeApp(architecture)));
    fs.mkdirSync(path.join(resources, 'ripgrep'), { recursive: true });
    const x64Binary = Buffer.alloc(8);
    x64Binary.writeUInt32LE(0xfeedfacf, 0);
    x64Binary.writeUInt32LE(0x01000007, 4);
    fs.writeFileSync(path.join(resources, 'ripgrep', 'rg'), x64Binary);
    assert.throws(
      () => verifyPackagedAppContents(resources, architecture),
      (error) => {
        assert.match(error.message, /is missing from app\.asar\.unpacked/);
        assert.match(error.message, /is x64, expected arm64/);
        assert.match(error.message, /built-in-skills\/visualize\/SKILL\.md is missing/);
        assert.match(error.message, /built-in-skills\/visualize\/scripts\/chart-validator\.generated\.mjs is missing/);
        assert.match(error.message, /built-in-skills\/visualize\/charts\/box-plot\.md is missing/);
        assert.match(error.message, /built-in-skills\/visualize\/widgets\/flamechart\.md is missing/);
        assert.match(error.message, /web-dist\/viz-assets[^ ]* is missing/);
        for (const helper of helpers) assert.equal(error.message.includes(helper), true, helper);
        return true;
      },
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

const VIZ_ASSETS_VERSION = /VIZ_ASSETS_VERSION = ['"]([^'"]+)['"]/.exec(
  fs.readFileSync(path.join(__dirname, '..', '..', 'contracts', 'src', 'visualization.ts'), 'utf8'),
)[1];

const shippedAssets = [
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

const writeShippedAssets = (resources, version, present = shippedAssets) => {
  const directory = path.join(resources, 'web-dist', 'viz-assets', version);
  fs.mkdirSync(directory, { recursive: true });
  for (const name of present) fs.writeFileSync(path.join(directory, name), 'x');
};

const packagedResources = (architecture) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-asar-'));
  const resources = path.join(directory, 'Resources');
  fs.mkdirSync(resources, { recursive: true });
  writeAsar(resources, asarHeader(completeApp(architecture)));
  fs.mkdirSync(path.join(resources, 'ripgrep'), { recursive: true });
  const arm64 = Buffer.alloc(8);
  arm64.writeUInt32LE(0xfeedfacf, 0);
  arm64.writeUInt32LE(0x0100000c, 4);
  fs.writeFileSync(path.join(resources, 'ripgrep', 'rg'), arm64);
  return { directory, resources };
};

test('the packaged viz assets must carry the version the server requests', () => {
  const architecture = target('darwin', 'arm64');
  const { directory, resources } = packagedResources(architecture);
  try {
    writeShippedAssets(resources, '1.0.0');
    assert.throws(
      () => verifyPackagedAppContents(resources, architecture),
      (error) => {
        assert.match(error.message, new RegExp(`viz-assets[\\\\/]${VIZ_ASSETS_VERSION.replaceAll('.', '\\.')} is missing`));
        return true;
      },
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the current viz asset version must hold every shipped file', () => {
  const architecture = target('darwin', 'arm64');
  const { directory, resources } = packagedResources(architecture);
  try {
    writeShippedAssets(resources, VIZ_ASSETS_VERSION, shippedAssets.filter((name) => name !== 'charts.js'));
    assert.throws(
      () => verifyPackagedAppContents(resources, architecture),
      (error) => {
        assert.match(error.message, /charts\.js is missing/);
        return true;
      },
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('rejects foreign or non-Windows conpty.node bindings under terminal/conpty', () => {
  const winX64 = target('win32', 'x64');
  const wrongArch = `${web}/build/server/lib/terminal/conpty/win32-arm64/conpty.node`;
  assert.deepEqual(
    findPackagedAppContentProblems(completeApp(winX64).concat([{ path: wrongArch, unpacked: true }]), winX64),
    [`Unexpected ConPTY binding: ${wrongArch}`],
  );
  const rightArch = `${web}/build/server/lib/terminal/conpty/win32-x64/conpty.node`;
  assert.deepEqual(
    findPackagedAppContentProblems(completeApp(winX64).concat([{ path: rightArch, unpacked: true }]), winX64),
    [],
  );
  const mac = target('darwin', 'arm64');
  assert.deepEqual(
    findPackagedAppContentProblems(completeApp(mac).concat([{ path: rightArch, unpacked: true }]), mac),
    [`Unexpected ConPTY binding: ${rightArch}`],
  );
});
