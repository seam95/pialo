import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import {
  createMacLoginAgent,
  findAgentServiceName,
  readAgentLaunch,
  reconcileMacLoginItems,
  writeAgentLaunch,
} from './login-agent.mjs';

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const makeBundle = (root, name, bundleId) => {
  const contents = path.join(root, `${name}.app`, 'Contents');
  fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(contents, 'Library', 'LaunchAgents'), { recursive: true });
  fs.writeFileSync(path.join(contents, 'Info.plist'), `<plist><dict><key>CFBundleIdentifier</key>\n<string>${bundleId}</string></dict></plist>`);
  fs.writeFileSync(path.join(contents, 'Library', 'LaunchAgents', `${bundleId}.server.plist`), '<plist/>');
  return {
    contents,
    main: path.join(contents, 'MacOS', name),
    helper: path.join(contents, 'Frameworks', `${name} Helper.app`, 'Contents', 'MacOS', `${name} Helper`),
  };
};

const launchFor = (resourcesPath, userDataDir) => ({
  userDataDir,
  settingsPath: path.join(userDataDir, 'settings.json'),
  resourcesPath,
  webDistDir: path.join(resourcesPath, 'web-dist'),
  builtInSkillsDir: path.join(resourcesPath, 'built-in-skills'),
});

test('readAgentLaunch isolates records by bundle identifier and strips unrelated env', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-agent-'));
  roots.push(root);
  const home = path.join(root, 'home');
  const real = makeBundle(path.join(root, 'apps'), 'Pialo', 'dev.pialo.desktop');
  const other = makeBundle(path.join(root, 'test'), 'Pialo', 'dev.pialo.test');
  writeAgentLaunch({
    mainExecutable: real.main,
    launch: launchFor(path.join(real.contents, 'Resources'), '/real/profile'),
    logsDir: '/real/logs',
    home,
    env: { PIALO_DATA_DIR: '/real/data', XDG_DATA_HOME: '/real/xdg', OPENAI_API_KEY: 'sk-secret' },
  });

  assert.equal(readAgentLaunch({ helperExecutable: other.helper, home }), null);
  const launch = readAgentLaunch({ helperExecutable: real.helper, home });
  assert.equal(launch?.userDataDir, '/real/profile');
  assert.deepEqual(launch?.env, { PIALO_DATA_DIR: '/real/data', XDG_DATA_HOME: '/real/xdg' });
  assert.equal(launch?.entryPath, path.join(real.contents, 'Resources', 'app.asar', 'dist-bundle', 'service.mjs'));
});

test('readAgentLaunch rebases bundle paths and stores launch file with 0600 permissions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-agent-'));
  roots.push(root);
  const home = path.join(root, 'home');
  const moved = makeBundle(path.join(root, 'moved'), 'Pialo', 'dev.pialo.desktop');
  writeAgentLaunch({
    mainExecutable: moved.main,
    launch: launchFor('/Applications/Pialo.app/Contents/Resources', '/profile'),
    logsDir: '/logs',
    home,
  });
  const launch = readAgentLaunch({ helperExecutable: moved.helper, home });
  const resources = path.join(moved.contents, 'Resources');
  assert.equal(launch?.webDistDir, path.join(resources, 'web-dist'));
  assert.equal(launch?.builtInSkillsDir, path.join(resources, 'built-in-skills'));
  if (process.platform !== 'win32') {
    const mode = fs.statSync(path.join(home, 'Library', 'Application Support', 'dev.pialo.desktop', 'server-agent.json')).mode & 0o777;
    assert.equal(mode, 0o600);
  }
});

test('createMacLoginAgent registers bundled agent and clears the app login item', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-agent-'));
  roots.push(root);
  const bundle = makeBundle(root, 'Pialo', 'dev.pialo.desktop');
  assert.equal(findAgentServiceName(bundle.contents), 'dev.pialo.desktop.server.plist');
  const calls = [];
  let status = 'not-registered';
  const app = {
    setLoginItemSettings: (options) => {
      calls.push(options);
      if (options.type === 'agentService') status = options.openAtLogin ? 'enabled' : 'not-registered';
    },
    getLoginItemSettings: () => ({ status }),
  };
  const agent = createMacLoginAgent({ app, mainExecutable: bundle.main });
  assert.equal(agent.set(true), true);
  assert.deepEqual(calls, [
    { type: 'agentService', serviceName: 'dev.pialo.desktop.server.plist', openAtLogin: true },
    { openAtLogin: false },
  ]);
  assert.equal(agent.enabled(), true);
  assert.equal(agent.set(false), false);
});

const reconcileWith = ({ agentOn = false, appOn = false, agentRegisters = true } = {}, wantsAgent) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-agent-'));
  roots.push(root);
  const bundle = makeBundle(root, 'Pialo', 'dev.pialo.desktop');
  const items = { agent: agentOn, app: appOn, appArgs: [] };
  const app = {
    setLoginItemSettings: (options) => {
      if (options.type === 'agentService') items.agent = options.openAtLogin && agentRegisters;
      else {
        items.app = options.openAtLogin;
        items.appArgs = options.args ?? [];
      }
    },
    getLoginItemSettings: (options) => (
      options?.type === 'agentService'
        ? { status: items.agent ? 'enabled' : 'not-registered' }
        : { openAtLogin: items.app }
    ),
  };
  reconcileMacLoginItems({
    app,
    agent: createMacLoginAgent({ app, mainExecutable: bundle.main }),
    wantsAgent,
    backgroundArg: '--background',
  });
  return items;
};

test('reconcileMacLoginItems keeps one login item and falls back if agent registration fails', () => {
  assert.deepEqual(reconcileWith({ appOn: true }, true), { agent: true, app: false, appArgs: [] });
  assert.deepEqual(reconcileWith({ agentOn: true, appOn: true }, true), { agent: true, app: false, appArgs: [] });
  assert.deepEqual(reconcileWith({ agentOn: true }, false), { agent: false, app: true, appArgs: ['--background'] });
  assert.deepEqual(reconcileWith({ appOn: true, agentRegisters: false }, true), { agent: false, app: true, appArgs: [] });
  assert.deepEqual(reconcileWith({}, true), { agent: false, app: false, appArgs: [] });
});
