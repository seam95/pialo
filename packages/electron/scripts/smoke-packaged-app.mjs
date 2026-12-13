import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

const STARTUP_TIMEOUT_MS = 180_000;
const PROMPT_TIMEOUT_MS = 90_000;
const EXIT_TIMEOUT_MS = 20_000;
const FETCH_TIMEOUT_MS = 10_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const parsePlistUrlSchemes = (plist) => {
  if (!Array.isArray(plist)) return [];
  return plist.flatMap((entry) => {
    if (!Array.isArray(entry?.CFBundleURLSchemes)) return [];
    return entry.CFBundleURLSchemes.flatMap((scheme) => {
      const parsed = z.string().min(1).safeParse(scheme);
      return parsed.success ? [parsed.data] : [];
    });
  });
};

export const readDesktopLocalPort = (settings) => {
  const port = Number(settings?.desktopLocalPort);
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : null;
};

export const expectedLipoArchitecture = (arch) => (arch === 'x64' ? 'x86_64' : arch);

export const isolatedEnvironment = ({ home, data, piAgent, userData, tmp }) => ({
  HOME: home,
  TMPDIR: tmp,
  USER: os.userInfo().username,
  LOGNAME: os.userInfo().username,
  PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  LANG: 'en_US.UTF-8',
  LC_ALL: 'en_US.UTF-8',
  PIALO_DATA_DIR: data,
  PI_CODING_AGENT_DIR: piAgent,
  PIALO_DESKTOP_USER_DATA_DIR: userData,
  PIALO_DISABLE_UPDATER: '1',
  NO_PROXY: 'localhost,127.0.0.1',
  no_proxy: 'localhost,127.0.0.1',
});

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed (${result.status}): ${result.stderr || result.stdout}`);
  }
  return result;
};

const fetchJson = async (url, timeoutMs = FETCH_TIMEOUT_MS) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`${url} returned non-JSON (${response.status}): ${text.slice(0, 200)}`);
  }
  if (!response.ok) throw new Error(`${url} returned ${response.status}: ${text.slice(0, 200)}`);
  return body;
};

const waitFor = async (label, check, timeoutMs, child) => {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    if (child?.exitCode !== null && child?.exitCode !== undefined) {
      throw new Error(`${label}: app exited early with code ${child.exitCode}`);
    }
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(250);
  }
  throw new Error(`${label} timed out${lastError ? `: ${lastError.message}` : ''}`);
};

const findBuiltApp = () => {
  const explicit = process.env.PIALO_APP_PATH?.trim();
  if (explicit) return path.resolve(explicit);
  const electronRoot = path.resolve(import.meta.dirname, '..');
  const candidates = process.arch === 'arm64'
    ? ['dist/mac-arm64/Pialo.app', 'dist/mac/Pialo.app']
    : ['dist/mac/Pialo.app', 'dist/mac-arm64/Pialo.app'];
  const found = candidates.map((candidate) => path.join(electronRoot, candidate)).find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new Error(`No packaged Pialo.app under ${path.join(electronRoot, 'dist')}; run electron package -- --dir --publish never first`);
  }
  return found;
};

const copyApp = (source, destination) => {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  run('ditto', [source, destination]);
};

const verifyBundle = (appPath) => {
  const infoPlist = path.join(appPath, 'Contents', 'Info.plist');
  const executable = path.join(appPath, 'Contents', 'MacOS', 'Pialo');
  const schemes = parsePlistUrlSchemes(JSON.parse(run('plutil', ['-extract', 'CFBundleURLTypes', 'json', '-o', '-', infoPlist]).stdout));
  if (!schemes.includes('pialo')) throw new Error(`Info.plist has no pialo URL scheme (found: ${schemes.join(', ') || 'none'})`);

  const architecture = run('lipo', ['-archs', executable]).stdout.trim();
  if (!architecture.split(/\s+/).includes(expectedLipoArchitecture(process.arch))) {
    throw new Error(`App executable architecture ${architecture} does not match host ${process.arch}`);
  }

  const signature = run('codesign', ['-dv', '--verbose=4', appPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  run('codesign', ['--verify', '--strict', '--deep', appPath]);
  if (!`${signature.stdout}${signature.stderr}`.includes('Signature=adhoc')) {
    throw new Error(`App is not ad-hoc signed: ${signature.stderr || signature.stdout}`);
  }
  return { schemes, architecture };
};

const createFakeModelServer = async () => {
  const requests = [];
  const toolCallChunk = {
    id: 'chatcmpl-smoke-tool',
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: 'smoke-model',
    choices: [{
      index: 0,
      delta: {
        role: 'assistant',
        tool_calls: [{
          index: 0,
          id: 'call_packaged_ping',
          type: 'function',
          function: { name: 'packaged_ping', arguments: JSON.stringify({ text: 'smoke' }) },
        }],
      },
      finish_reason: null,
    }],
  };
  const textChunk = {
    id: 'chatcmpl-smoke-text',
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: 'smoke-model',
    choices: [{ index: 0, delta: { role: 'assistant', content: 'pong from smoke' }, finish_reason: null }],
  };
  const stopChunk = (id) => ({
    id,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: 'smoke-model',
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
  });
  const server = http.createServer((request, response) => {
    if (request.method !== 'POST' || !request.url?.endsWith('/chat/completions')) {
      response.writeHead(404).end();
      return;
    }
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        response.writeHead(400).end();
        return;
      }
      requests.push(body);
      const hasToolResult = Array.isArray(body.messages) && body.messages.some((message) => message?.role === 'tool');
      response.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      const send = (chunk) => response.write(`data: ${JSON.stringify(chunk)}\n\n`);
      if (hasToolResult) {
        send(textChunk);
        send({ ...stopChunk(textChunk.id), choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
      } else {
        send(toolCallChunk);
        send({ ...stopChunk(toolCallChunk.id), choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
      }
      response.write('data: [DONE]\n\n');
      response.end();
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  return {
    server,
    port: address.port,
    requests,
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(resolve);
    }),
  };
};

const writePiConfiguration = ({ piAgent, modelHost, modelPort }) => {
  const provider = {
    name: 'Smoke',
    baseUrl: `http://${modelHost}:${modelPort}/v1`,
    api: 'openai-completions',
    apiKey: 'smoke',
    models: [{
      type: 'chat',
      id: 'smoke-model',
      name: 'Smoke Model',
      reasoning: false,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 8192,
      maxTokens: 1024,
    }],
  };
  fs.writeFileSync(path.join(piAgent, 'models.json'), `${JSON.stringify({
    $schema: 'https://pi.dev/schemas/models.schema.json',
    providers: { smoke: provider },
  }, null, 2)}\n`);
  fs.writeFileSync(path.join(piAgent, 'settings.json'), `${JSON.stringify({
    defaultProvider: 'smoke',
    defaultModel: 'smoke-model',
  }, null, 2)}\n`);
  fs.mkdirSync(path.join(piAgent, 'extensions'), { recursive: true });
  fs.mkdirSync(path.join(piAgent, 'extensions', 'native'));
  fs.writeFileSync(path.join(piAgent, 'extensions', 'native', 'identity.mjs'), `export const importHostPackages = () => Promise.all([
  import('@earendil-works/pi-coding-agent'),
  import('@earendil-works/pi-ai'),
  import('@earendil-works/pi-agent-core'),
  import('typebox'),
]);
`);
  fs.writeFileSync(path.join(piAgent, 'extensions', 'packaged-smoke.ts'), `import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { defineTool, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Agent } from '@earendil-works/pi-agent-core';
import { Type } from '@sinclair/typebox';

const require = createRequire(import.meta.url);

const ping = defineTool({
  name: 'packaged_ping',
  label: 'Packaged Ping',
  description: 'Checks packaged module identity and answers with the given text.',
  parameters: Type.Object({ text: Type.String() }),
  async execute(_toolCallId, params) {
    const { importHostPackages } = require('./native/identity.mjs');
    const [pi, piAi, piAgentCore, nativeTypebox] = await importHostPackages();
    const requiredTypebox = require('typebox');
    const requiredSinclair = require('@sinclair/typebox');
    const identity = {
      defineTool: pi.defineTool === defineTool,
      typebox: nativeTypebox.Type === Type && requiredTypebox.Type === Type && requiredSinclair.Type === Type,
      piAiView: piAi.Type === Type,
      piAgentCore: piAgentCore.Agent === Agent,
    };
    writeFileSync(
      path.join(process.env.PI_CODING_AGENT_DIR as string, 'packaged-ping.json'),
      JSON.stringify({ params, identity }),
    );
    return {
      content: [{ type: 'text' as const, text: \`pong:\${params.text}\` }],
      details: { identity },
    };
  },
});

export default function (pi: ExtensionAPI) {
  pi.registerTool(ping);
}
`);
};

const createGitProject = (project) => {
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'README.md'), 'smoke-token packaged app fixture\n');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1' };
  run('git', ['init', '-q', '-b', 'main', project], { env });
  run('git', ['-C', project, 'add', 'README.md'], { env });
  run('git', ['-C', project, '-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.test', 'commit', '-q', '-m', 'init'], { env });
};

const openWebSocket = (port) => new Promise((resolve, reject) => {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/pi/ws?client=smoke&protocol=1`);
  const timer = setTimeout(() => {
    socket.close();
    reject(new Error('WebSocket welcome timed out'));
  }, 15_000);
  const messages = [];
  const waiters = [];
  socket.addEventListener('message', (event) => {
    let frame;
    try {
      frame = JSON.parse(String(event.data));
    } catch {
      return;
    }
    messages.push(frame);
    for (const waiter of waiters.splice(0)) waiter(frame);
  });
  socket.addEventListener('error', () => {
    clearTimeout(timer);
    reject(new Error('WebSocket connection failed'));
  });
  socket.addEventListener('open', () => {
    const welcome = messages.find((frame) => frame.channel === 'server.welcome');
    if (welcome) {
      clearTimeout(timer);
      resolve({ socket, welcome, messages, waiters });
      return;
    }
    waiters.push((frame) => {
      if (frame.channel !== 'server.welcome') return;
      clearTimeout(timer);
      resolve({ socket, welcome: frame, messages, waiters });
    });
  });
});

const nextFrame = (connection, predicate, timeoutMs, label) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs);
  const waiter = (frame) => {
    if (!predicate(frame)) {
      connection.waiters.push(waiter);
      return;
    }
    clearTimeout(timer);
    resolve(frame);
  };
  connection.waiters.push(waiter);
});

const rpc = async (connection, method, params) => {
  const id = `smoke-${Math.random().toString(36).slice(2)}`;
  const reply = nextFrame(connection, (frame) => frame.id === id, 30_000, `${method} reply`);
  connection.socket.send(JSON.stringify({ id, method, params }));
  const frame = await reply;
  if (!frame.ok) throw new Error(`${method} failed: ${frame.error ?? 'unknown error'}`);
  return frame.result;
};

const runNativeFixture = ({ appPath, home, tmp, project }) => {
  const fixturePath = path.join(tmp, 'native-fixture.mjs');
  fs.writeFileSync(fixturePath, `import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const asar = process.env.SMOKE_ASAR;
const require = createRequire(path.join(asar, 'node_modules/@pialo/web/package.json'));
const nodePty = require('node-pty');
const pty = nodePty.spawn('/bin/sh', ['-c', 'printf smoke-pty'], {
  name: 'xterm-color',
  cols: 80,
  rows: 24,
  cwd: process.env.SMOKE_PROJECT,
  env: process.env,
});
let output = '';
pty.onData((data) => {
  output += data;
});
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('node-pty produced no data')), 10_000);
  pty.onExit(() => {
    clearTimeout(timer);
    resolve();
  });
});
if (!output.includes('smoke-pty')) throw new Error(\`node-pty output missing: \${output}\`);

const sherpa = require('sherpa-onnx-node');
if (typeof sherpa.version !== 'string' || sherpa.version.length === 0) {
  throw new Error('sherpa-onnx-node did not load its native addon');
}
const loaderUrl = pathToFileURL(path.join(asar, 'node_modules/@pialo/web/build/server/lib/dictation/local/sherpa-loader.js')).href;
const loader = await import(loaderUrl);
const loaded = loader.loadSherpaOnnxNode();
if (typeof loaded.version !== 'string') throw new Error('dictation sherpa loader failed');

const workerPath = path.join(asar, 'node_modules/@pialo/web/build/server/lib/dictation/local/worker-process.js');
const { fork } = await import('node:child_process');
const worker = fork(workerPath, [], {
  execPath: process.env.SMOKE_ELECTRON_BINARY,
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  windowsHide: true,
});
const workerExited = new Promise((resolve) => worker.once('exit', resolve));
try {
  const reply = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('dictation worker did not answer')), 15_000);
    worker.once('message', (message) => { clearTimeout(timer); resolve(message); });
    worker.once('error', (error) => { clearTimeout(timer); reject(error); });
    worker.once('exit', (code) => { clearTimeout(timer); reject(new Error(\`dictation worker exited early: \${code}\`)); });
    worker.send({ type: 'native.version', requestId: 'smoke' });
  });
  if (reply.ok !== true || reply.requestId !== 'smoke' || reply.result?.version !== sherpa.version) {
    throw new Error(\`dictation worker did not load the native addon: \${JSON.stringify(reply)}\`);
  }
} finally {
  if (worker.connected) worker.disconnect();
}
if (await workerExited !== 0) throw new Error('Dictation worker did not exit cleanly');
console.log(JSON.stringify({ nodePty: true, sherpa: sherpa.version, dictationWorker: true }));
`);
  const result = spawnSync(path.join(appPath, 'Contents', 'MacOS', 'Pialo'), [fixturePath], {
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...isolatedEnvironment({
        home,
        data: path.join(home, 'native-data'),
        piAgent: path.join(home, 'native-pi'),
        userData: path.join(home, 'native-user-data'),
        tmp,
      }),
      ELECTRON_RUN_AS_NODE: '1',
      SMOKE_ASAR: path.join(appPath, 'Contents', 'Resources', 'app.asar'),
      SMOKE_PROJECT: project,
      SMOKE_ELECTRON_BINARY: path.join(appPath, 'Contents', 'MacOS', 'Pialo'),
    },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Native fixture failed (${result.status}): ${result.stderr || result.stdout}`);
  return JSON.parse(result.stdout.trim().split('\n').at(-1));
};

const verifyRipgrep = (appPath, project) => {
  const binary = path.join(appPath, 'Contents', 'Resources', 'ripgrep', 'rg');
  const version = run(binary, ['--version']).stdout.trim();
  const matches = run(binary, ['--files-with-matches', '--fixed-strings', 'smoke-token', project]).stdout.trim();
  if (!matches.includes('README.md')) throw new Error(`Bundled ripgrep found no fixture match: ${matches}`);
  return version.split('\n')[0];
};

const verifyGitStatus = async (baseUrl, project) => {
  const status = await fetchJson(`${baseUrl}/api/git/status?directory=${encodeURIComponent(project)}`);
  if (status.current !== 'main' || status.isClean !== true) {
    throw new Error(`Git status did not describe the fixture repository: ${JSON.stringify(status).slice(0, 300)}`);
  }
  return status.current;
};

const waitForUpdaterDisabledLog = async (home) => {
  const logPath = path.join(home, 'Library', 'Logs', 'Pialo', 'main.log');
  return waitFor('updater disabled log', async () => {
    if (!fs.existsSync(logPath)) return null;
    const log = await fsp.readFile(logPath, 'utf8');
    return log.includes('updater disabled: PIALO_DISABLE_UPDATER=1') ? logPath : null;
  }, 20_000);
};

const stopChild = async (child) => {
  if (child.exitCode !== null || child.signalCode !== null) throw new Error('App exited before the SIGTERM check');
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
  if (!child.kill('SIGTERM')) throw new Error('Could not send SIGTERM to the app');
  const result = await Promise.race([exited, sleep(EXIT_TIMEOUT_MS).then(() => null)]);
  if (result === null) {
    child.kill('SIGKILL');
    throw new Error('App did not exit within 20 seconds after SIGTERM');
  }
  if (result.code !== 0) throw new Error(`App exited with code ${result.code} signal ${result.signal ?? 'none'} after SIGTERM`);
  return result.code;
};

const main = async () => {
  if (process.platform !== 'darwin') throw new Error('This cold-start smoke test runs on macOS only');
  const sourceApp = findBuiltApp();
  const root = fs.mkdtempSync(path.join(process.env.PIALO_SMOKE_TMPDIR || os.tmpdir(), 'pialo-packaged-smoke-'));
  const appPath = path.join(root, 'Pialo.app');
  const home = path.join(root, 'home');
  const data = path.join(root, 'data');
  const piAgent = path.join(root, 'pi-agent');
  const userData = path.join(root, 'electron-user-data');
  const tmp = path.join(root, 'tmp');
  const project = path.join(root, 'project');
  for (const directory of [home, data, piAgent, userData, tmp, project]) fs.mkdirSync(directory, { recursive: true });

  let child = null;
  let model = null;
  let connection = null;
  let keep = process.env.PIALO_SMOKE_KEEP === '1';
  try {
    copyApp(sourceApp, appPath);
    const bundle = verifyBundle(appPath);
    createGitProject(project);

    model = await createFakeModelServer();
    writePiConfiguration({ piAgent, modelHost: '127.0.0.1', modelPort: model.port });

    const output = [];
    child = spawn(path.join(appPath, 'Contents', 'MacOS', 'Pialo'), ['--background'], {
      env: isolatedEnvironment({ home, data, piAgent, userData, tmp }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk) => output.push(chunk.toString()));
    child.stderr.on('data', (chunk) => output.push(chunk.toString()));

    const settingsPath = path.join(data, 'settings.json');
    const port = await waitFor('desktopLocalPort', () => {
      if (!fs.existsSync(settingsPath)) return null;
      try {
        return readDesktopLocalPort(JSON.parse(fs.readFileSync(settingsPath, 'utf8')));
      } catch {
        return null;
      }
    }, STARTUP_TIMEOUT_MS, child);

    const baseUrl = `http://127.0.0.1:${port}`;
    const health = await fetchJson(`${baseUrl}/health`);
    if (health.status !== 'ok' || health.piHostReady !== true || health.runtime !== 'desktop') {
      throw new Error(`Unexpected /health: ${JSON.stringify(health)}`);
    }
    if (!/^\d+\.\d+\.\d+/.test(health.pialoVersion)) throw new Error(`Unexpected pialoVersion: ${health.pialoVersion}`);

    const version = await fetchJson(`${baseUrl}/api/version`);
    if (version.piProtocolVersion !== 1 || version.pialoVersion !== health.pialoVersion) {
      throw new Error(`Unexpected /api/version: ${JSON.stringify(version)}`);
    }

    connection = await openWebSocket(port);
    if (connection.welcome.data?.protocolVersion !== 1) {
      throw new Error(`Unexpected server.welcome: ${JSON.stringify(connection.welcome)}`);
    }

    const created = await rpc(connection, 'session.create', {
      directory: project,
      model: { provider: 'smoke', id: 'smoke-model' },
    });
    const sessionId = created?.session?.sessionId;
    if (!sessionId) throw new Error(`session.create returned no session: ${JSON.stringify(created)}`);

    await rpc(connection, 'session.prompt', { sessionId, text: 'Run packaged_ping with text smoke.' });
    const markerPath = path.join(piAgent, 'packaged-ping.json');
    await waitFor('packaged_ping execution', async () => {
      if (!fs.existsSync(markerPath)) return null;
      const marker = JSON.parse(await fsp.readFile(markerPath, 'utf8'));
      if (marker.params?.text !== 'smoke') throw new Error(`packaged_ping received unexpected params: ${JSON.stringify(marker.params)}`);
      const identity = marker.identity ?? {};
      const failed = Object.entries(identity).filter(([, value]) => value !== true).map(([key]) => key);
      if (failed.length > 0) throw new Error(`packaged_ping identity mismatch: ${failed.join(', ')}`);
      return marker;
    }, PROMPT_TIMEOUT_MS, child);

    await waitFor('packaged_ping transcript', async () => {
      const page = await rpc(connection, 'session.getMessages', { directory: project, sessionId, limit: 200 });
      const text = JSON.stringify(page);
      return text.includes('packaged_ping') && text.includes('pong:smoke') ? page : null;
    }, PROMPT_TIMEOUT_MS, child);

    const ripgrep = verifyRipgrep(appPath, project);
    const gitBranch = await verifyGitStatus(baseUrl, project);
    const native = runNativeFixture({ appPath, home, tmp, project });
    const updaterLog = await waitForUpdaterDisabledLog(home);

    connection.socket.close();
    connection = null;
    const exitCode = await stopChild(child);
    const code = exitCode;
    child = null;

    console.log(JSON.stringify({
      ok: true,
      app: sourceApp,
      copiedApp: appPath,
      schemes: bundle.schemes,
      architecture: bundle.architecture,
      port,
      pialoVersion: health.pialoVersion,
      ripgrep,
      gitBranch,
      updaterLog,
      native,
      exitCode: code,
    }, null, 2));
    if (!keep) fs.rmSync(root, { recursive: true, force: true });
  } catch (error) {
    keep = true;
    console.error(`[smoke-packaged-app] ${error.message}`);
    console.error(`[smoke-packaged-app] artifacts kept in ${root}`);
    throw error;
  } finally {
    connection?.socket.close();
    if (child && child.exitCode === null) {
      child.kill('SIGKILL');
    }
    await model?.close();
    if (!keep && fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
