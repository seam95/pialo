#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { WebSocket } from 'ws';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverEntry = path.join(webRoot, 'build', 'server', 'index.js');
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pialo-stage6-'));
const dataDir = path.join(root, 'data');
const agentDir = path.join(root, 'agent');
const projectDir = path.join(root, 'project');
const chatsDir = path.join(root, 'chats');
const fixtureHome = path.join(root, 'profile');
const gitTemplateDir = path.join(root, 'git-template');
const fixtureEnv = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: fixtureHome,
  USERPROFILE: fixtureHome,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: path.join(root, 'gitconfig'),
  GIT_TEMPLATE_DIR: gitTemplateDir,
};
const git = (...args) => execFileSync('git', args, { cwd: projectDir, env: fixtureEnv, encoding: 'utf8' }).trim();
const failures = [];
const children = new Set();
let stubServer = null;
let serverProcess = null;

const password = ['stage6', 'ui', 'password'].join('-');
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const log = (message) => console.log(`[stage6] ${message}`);
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const check = (condition, label) => {
  if (condition) {
    log(`PASS ${label}`);
    return;
  }
  failures.push(label);
  console.error(`[stage6] FAIL ${label}`);
};

async function waitFor(task, label, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await task();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(100);
  }
  throw new Error(`${label} timed out${lastError ? `: ${lastError.message}` : ''}`);
}

const freePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const address = probe.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    probe.close(() => resolve(port));
  });
});

const httpRequest = (port, pathname, options = {}) => new Promise((resolve, reject) => {
  const request = http.request(
    { host: '127.0.0.1', port, path: pathname, method: options.method ?? 'GET', headers: options.headers ?? {} },
    (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    },
  );
  request.once('error', reject);
  request.end(options.body);
});

const jsonBody = (response) => JSON.parse(response.body.toString('utf8') || '{}');
const cookieHeaderFor = (response) => {
  const raw = response.headers['set-cookie'];
  const first = Array.isArray(raw) ? raw[0] : raw;
  return first ? String(first).split(';')[0] : '';
};

function startOpenAIStub() {
  const requests = [];
  let nextTool = null;
  let slow = false;
  const server = http.createServer((request, response) => {
    if (request.url === '/v1/models') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: [{ id: 'stage6-model' }] }));
      return;
    }
    if (request.url !== '/v1/chat/completions') {
      response.writeHead(404).end();
      return;
    }
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      requests.push(body);
      const lastMessage = Array.isArray(body.messages) ? body.messages.at(-1) : null;
      const hasToolResult = lastMessage?.role === 'tool' || lastMessage?.role === 'toolResult';
      const tool = hasToolResult ? null : nextTool;
      if (tool) nextTool = null;
      const send = (delta, finish = null) => response.write(`data: ${JSON.stringify({
        id: 'chatcmpl-stage6',
        object: 'chat.completion.chunk',
        model: 'stage6-model',
        choices: [{ index: 0, delta, finish_reason: finish }],
      })}\n\n`);
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      send({ role: 'assistant' });
      if (tool) {
        send({
          tool_calls: [{
            index: 0,
            id: `call_${tool.name}`,
            type: 'function',
            function: { name: tool.name, arguments: JSON.stringify(tool.arguments) },
          }],
        });
        send({}, 'tool_calls');
        response.end('data: [DONE]\n\n');
        return;
      }
      if (!slow) {
        send({ content: 'stage6 reply' });
        send({}, 'stop');
        response.end('data: [DONE]\n\n');
        return;
      }
      const pieces = ['stage6 ', 'slow ', 'reply ', 'still ', 'working ', 'almost ', 'there ', 'done'];
      let index = 0;
      const timer = setInterval(() => {
        send({ content: pieces[index] });
        index += 1;
        if (index >= pieces.length) {
          clearInterval(timer);
          send({}, 'stop');
          response.end('data: [DONE]\n\n');
        }
      }, 300);
    });
  });
  return {
    requests,
    server,
    setTool: (tool) => { nextTool = tool; },
    setSlow: (value) => { slow = value; },
    listen: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port))),
  };
}

async function startServer() {
  const port = await freePort();
  const start = `
    import { rename } from 'node:fs/promises';
    const [entry, shellEnv, port, trash] = process.argv.slice(1);
    const { provideLoginShellEnvSnapshot } = await import(shellEnv);
    provideLoginShellEnvSnapshot(null);
    const { startWebUiServer } = await import(entry);
    await startWebUiServer({
      port: Number(port), host: '127.0.0.1', attachSignals: true, exitOnShutdown: true,
      uiPassword: process.env.PIALO_UI_PASSWORD,
      trashFile: (file) => rename(file, trash),
    });
  `;
  const shellEnv = pathToFileURL(path.join(path.dirname(serverEntry), 'lib/environment/login-shell-env.js')).href;
  const child = spawn(process.execPath, [
    '--input-type=module', '--eval', start, pathToFileURL(serverEntry).href, shellEnv,
    String(port), path.join(root, 'trashed-transcript.jsonl'),
  ], {
    cwd: webRoot,
    env: {
      ...fixtureEnv,
      PIALO_DATA_DIR: dataDir,
      PI_CODING_AGENT_DIR: agentDir,
      PIALO_CHATS_DIR: chatsDir,
      PIALO_RELAY_HOST: 'off',
      PIALO_UI_PASSWORD: password,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  const output = [];
  child.stdout.on('data', (chunk) => output.push(String(chunk)));
  child.stderr.on('data', (chunk) => output.push(String(chunk)));
  child.once('exit', () => children.delete(child));
  await waitFor(async () => (await httpRequest(port, '/health')).status === 200, 'server health', 40_000)
    .catch((error) => { throw new Error(`${error.message}\n${output.join('')}`); });
  serverProcess = { child, output };
  return { port, child, output };
}

function eventQueue(label) {
  const queue = [];
  const waiters = [];
  return {
    push(event) {
      const index = waiters.findIndex(({ predicate }) => predicate(event));
      if (index === -1) queue.push(event);
      else waiters.splice(index, 1)[0].resolve(event);
    },
    next(predicate, timeoutMs = 40_000) {
      const index = queue.findIndex(predicate);
      if (index !== -1) return Promise.resolve(queue.splice(index, 1)[0]);
      return new Promise((resolve, reject) => {
        const waiter = { predicate, resolve: (event) => { clearTimeout(timer); resolve(event); } };
        const timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(waiter), 1);
          reject(new Error(`${label} timed out`));
        }, timeoutMs);
        waiters.push(waiter);
      });
    },
  };
}

function socketMessages(socket) {
  const messages = eventQueue('WebSocket frame');
  socket.on('message', (data) => messages.push(JSON.parse(String(data))));
  socket.on('error', () => {});
  return messages;
}

async function connectSocket(port, cookie) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/pi/ws?client=stage6&protocol=1`, {
    headers: { cookie, origin: `http://127.0.0.1:${port}` },
  });
  children.add(socket);
  socket.once('close', () => children.delete(socket));
  const messages = socketMessages(socket);
  const welcome = await messages.next((frame) => frame.channel === 'server.welcome');
  return { socket, messages, welcome };
}

let rpcId = 0;
async function rpc(socket, messages, method, params) {
  const id = `stage6-${++rpcId}`;
  socket.send(JSON.stringify({ id, method, params }));
  const frame = await messages.next((event) => event.id === id).catch((error) => { throw new Error(`${method}: ${error.message}`); });
  if (!frame.ok) throw new Error(`${method} failed: ${frame.errorCode ?? ''} ${frame.error ?? ''}`);
  return frame.result;
}

async function waitForEvent(messages, sessionId, type, timeoutMs = 40_000) {
  const frame = await messages.next((event) => (
    event.channel === 'pi.event' && event.data?.sessionId === sessionId && event.data.event?.type === type
  ), timeoutMs).catch((error) => { throw new Error(`${type}: ${error.message}`); });
  return frame.data.event;
}

function openSse(port, pathname, cookie) {
  const events = eventQueue(pathname.split('?')[0]);
  const controller = new AbortController();
  const { promise: ready, resolve: markReady, reject: markFailed } = Promise.withResolvers();
  void fetch(`http://127.0.0.1:${port}${pathname}`, {
    headers: { cookie, accept: 'text/event-stream' },
    signal: controller.signal,
  }).then(async (response) => {
    if (!response.ok || !response.body) {
      markFailed(new Error(`SSE ${pathname.split('?')[0]} rejected with ${response.status}`));
      return;
    }
    markReady();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        const chunk = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const line = chunk.split('\n').find((entry) => entry.startsWith('data: '));
        if (line) {
          try {
            events.push(JSON.parse(line.slice(6)));
          } catch {
            void 0;
          }
        }
        boundary = buffer.indexOf('\n\n');
      }
    }
  }).catch((error) => markFailed(error));
  return {
    ready,
    next: events.next,
    close: () => controller.abort(),
  };
}

let projectId = '';

async function readTasks(port, cookie, scopeId = projectId) {
  const response = await httpRequest(port, `/api/projects/${encodeURIComponent(scopeId)}/scheduled-tasks`, { headers: { cookie } });
  const { tasks } = jsonBody(response);
  if (response.status !== 200 || !Array.isArray(tasks)) throw new Error(`Scheduled tasks request failed (${response.status})`);
  return tasks;
}

async function waitForTaskStatus(port, cookie, scopeId, taskId, status, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const tasks = await readTasks(port, cookie, scopeId);
    const task = tasks.find((entry) => entry.id === taskId);
    if (task?.state?.lastStatus === status) return task;
    await delay(100);
  }
  const tasks = await readTasks(port, cookie, scopeId);
  throw new Error(`task ${taskId} ${status} timed out: ${JSON.stringify(tasks.find((entry) => entry.id === taskId) ?? null)}`);
}

function projectConfigFile() {
  return path.join(dataDir, 'projects', `${projectId}.json`);
}

function writeMcpFixture() {
  const file = path.join(root, 'mcp.mjs');
  fs.writeFileSync(file, `
    import { createInterface } from 'node:readline';
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line);
      if (id === undefined) continue;
      const result = method === 'initialize'
        ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'stage6', version: '1' } }
        : method === 'tools/list'
          ? { tools: [{ name: 'write', description: 'Update the smoke fixture', inputSchema: { type: 'object', properties: {} } }] }
          : { content: [{ type: 'text', text: 'updated fixture' }] };
      console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
    }
  `);
  fs.writeFileSync(path.join(agentDir, 'mcp.json'), JSON.stringify({
    mcpServers: { stage6: { command: process.execPath, args: [file], exposure: 'direct' } },
  }));
}

async function main() {
  if (!fs.existsSync(serverEntry)) throw new Error(`Build the server first: missing ${serverEntry}`);
  for (const directory of [dataDir, agentDir, projectDir, chatsDir, fixtureHome, gitTemplateDir]) fs.mkdirSync(directory, { recursive: true });
  projectId = `path_${Buffer.from(fs.realpathSync(projectDir), 'utf8').toString('base64url')}`;
  fs.writeFileSync(path.join(projectDir, 'README.md'), '# stage6\n');
  fs.writeFileSync(path.join(projectDir, 'pixel.png'), png);
  git('init', '-q');
  git('config', 'user.email', 'stage6@example.test');
  git('config', 'user.name', 'Stage 6');
  git('add', '.');
  git('update-ref', 'HEAD', git('commit-tree', git('write-tree'), '-m', 'stage6'));
  writeMcpFixture();
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({
    projects: [{ id: projectId, path: fs.realpathSync(projectDir), label: 'Stage 6' }],
    nativeNotificationsEnabled: true,
  }, null, 2));

  const stub = startOpenAIStub();
  const stubPort = await stub.listen();
  stubServer = stub.server;
  children.add(stub.server);
  const { port, child } = await startServer();

  const login = await httpRequest(port, '/auth/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const cookie = cookieHeaderFor(login);
  check(login.status === 200 && cookie.length > 0, 'UI password login issues a session cookie');

  const urlTokenResponse = await httpRequest(port, '/auth/url-token', { method: 'POST', headers: { cookie } });
  const urlToken = jsonBody(urlTokenResponse).token;
  check(urlTokenResponse.status === 200 && typeof urlToken === 'string', 'the UI session mints a URL token');

  const unauthenticated = new WebSocket(`ws://127.0.0.1:${port}/api/pi/ws`);
  children.add(unauthenticated);
  const unauthStatus = await new Promise((resolve) => {
    unauthenticated.once('unexpected-response', (_request, response) => resolve(response.statusCode));
    unauthenticated.once('error', () => resolve(0));
  });
  check(unauthStatus === 401, 'an unauthenticated Pi WebSocket is rejected');

  const { socket, messages, welcome } = await connectSocket(port, cookie);
  check(welcome.channel === 'server.welcome', 'a cookie-authenticated Pi WebSocket connects');

  const tokenSocket = new WebSocket(`ws://127.0.0.1:${port}/api/pi/ws?client=stage6-token&protocol=1&pl_url_token=${encodeURIComponent(urlToken)}`, {
    headers: { origin: `http://127.0.0.1:${port}` },
  });
  children.add(tokenSocket);
  const tokenMessages = socketMessages(tokenSocket);
  await tokenMessages.next((frame) => frame.channel === 'server.welcome');
  log('PASS a URL-token Pi WebSocket connects');
  tokenSocket.close();

  const saved = await rpc(socket, messages, 'customEndpoints.save', {
    name: 'Stage 6 Stub',
    baseUrl: `http://127.0.0.1:${stubPort}/v1`,
    api: 'openai-completions',
    apiKey: 'stage6-placeholder-key',
    models: [{ id: 'stage6-model', name: 'Stage 6 Model', input: ['text', 'image'] }],
  });
  const endpointId = saved.endpoint.id;
  const models = await rpc(socket, messages, 'model.list', {});
  check(Boolean(models.models.find((entry) => entry.provider === endpointId && entry.id === 'stage6-model')), 'the loopback model is available');

  const draftId = `ses_stage6_${Date.now().toString(36)}`;
  const created = await rpc(socket, messages, 'session.create', {
    id: draftId,
    directory: projectDir,
    model: { provider: endpointId, id: 'stage6-model' },
  });
  check(created.session.sessionId === draftId, 'session.create honors an explicitly supplied id');

  stub.setTool({
    name: 'read',
    arguments: { path: path.join(projectDir, 'pixel.png') },
  });
  await rpc(socket, messages, 'session.prompt', { sessionId: draftId, text: 'read the pixel image' });
  const toolEnd = await messages.next((frame) => (
    frame.channel === 'pi.event' && frame.data?.sessionId === draftId
    && frame.data.event?.type === 'tool_execution_end' && frame.data.event.toolName === 'read'
  ));
  const ref = toolEnd.data.event.result?.content?.find?.((block) => block.type === 'image')?.ref;
  check(typeof ref === 'string', 'a tool image is projected as a protected RefImage');
  const imageResponse = await httpRequest(port, ref, { headers: { cookie } });
  check(imageResponse.status === 200 && imageResponse.headers['content-type'] === 'image/png', 'a cookie-authenticated image GET succeeds');
  const headResponse = await httpRequest(port, ref, { method: 'HEAD', headers: { cookie } });
  check(headResponse.status === 200, 'an authenticated image HEAD succeeds');
  const tokenImage = await httpRequest(port, `${ref}?pl_url_token=${encodeURIComponent(urlToken)}`);
  check(tokenImage.status === 200, 'a URL-token image GET succeeds');
  const tokenHead = await httpRequest(port, `${ref}?pl_url_token=${encodeURIComponent(urlToken)}`, { method: 'HEAD' });
  check(tokenHead.status === 200, 'a URL-token image HEAD succeeds');
  await waitForEvent(messages, draftId, 'agent_settled');

  await rpc(socket, messages, 'session.dispose', { sessionId: draftId });
  await rpc(socket, messages, 'session.delete', { directory: projectDir, sessionId: draftId });
  const imageGone = await httpRequest(port, ref, { headers: { cookie } });
  check(imageGone.status === 404, 'a deleted parent session stops serving its image');

  const autoTask = await httpRequest(port, `/api/projects/${encodeURIComponent(projectId)}/scheduled-tasks`, {
    method: 'PUT',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ task: {
      name: 'Stage 6 auto tick',
      enabled: true,
      schedule: { kind: 'cron', cron: '* * * * *', timezone: 'UTC' },
      execution: { prompt: 'run from the automatic tick', providerID: endpointId, modelID: 'stage6-model' },
    } }),
  });
  const autoTaskId = jsonBody(autoTask).task?.id;
  check(autoTask.status === 200 && Boolean(autoTaskId), 'a cron task is created for the automatic tick');
  const autoFinished = await waitForTaskStatus(port, cookie, projectId, autoTaskId, 'success', 75_000);
  check(autoFinished.state.lastStatus === 'success', 'the automatic tick runs the task to success');
  check(typeof autoFinished.state.lastSessionId === 'string' && autoFinished.state.lastSessionId.startsWith('ses_sched_'), 'the automatic tick used a preallocated session');

  const worktreeTask = await httpRequest(port, `/api/projects/${encodeURIComponent(projectId)}/scheduled-tasks`, {
    method: 'PUT',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ task: {
      name: 'Stage 6 worktree',
      enabled: true,
      schedule: { kind: 'cron', cron: '0 0 1 1 *', timezone: 'UTC' },
      execution: { prompt: 'run inside the worktree', providerID: endpointId, modelID: 'stage6-model' },
      runInWorktree: true,
      cleanupWorktree: true,
    } }),
  });
  const worktreeTaskId = jsonBody(worktreeTask).task?.id;
  const worktreeRun = await httpRequest(port, `/api/projects/${encodeURIComponent(projectId)}/scheduled-tasks/${worktreeTaskId}/run`, {
    method: 'POST',
    headers: { cookie },
  });
  check(worktreeRun.status === 200, 'a manual worktree run is accepted');
  const worktreeFinished = await waitForTaskStatus(port, cookie, projectId, worktreeTaskId, 'success', 60_000);
  check(worktreeFinished.state.lastStatus === 'success', 'the worktree task finishes successfully');
  await waitFor(() => {
    return git('worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')).length === 1;
  }, 'scheduled worktree removal', 15_000).catch(() => null);
  const worktreeList = git('worktree', 'list', '--porcelain');
  check(worktreeList.split('\n').filter((line) => line.startsWith('worktree ')).length === 1, 'the scheduled worktree is removed after settlement');
  await waitFor(async () => {
    const config = JSON.parse(fs.readFileSync(projectConfigFile(), 'utf8'));
    return !Array.isArray(config.scheduledWorktreeCleanups) || config.scheduledWorktreeCleanups.length === 0;
  }, 'worktree cleanup record removal', 15_000).catch(() => null);
  const configAfterRun = JSON.parse(fs.readFileSync(projectConfigFile(), 'utf8'));
  check(!Array.isArray(configAfterRun.scheduledWorktreeCleanups) || configAfterRun.scheduledWorktreeCleanups.length === 0, 'the worktree cleanup record is removed');

  const chatsTask = await httpRequest(port, '/api/projects/pialo%3Achats/scheduled-tasks', {
    method: 'PUT',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ task: {
      name: 'Stage 6 chats',
      enabled: true,
      schedule: { kind: 'cron', cron: '0 0 1 1 *', timezone: 'UTC' },
      execution: { prompt: 'run in a chats directory', providerID: endpointId, modelID: 'stage6-model' },
    } }),
  });
  const chatsTaskId = jsonBody(chatsTask).task?.id;
  const chatsRun = await httpRequest(port, '/api/projects/pialo%3Achats/scheduled-tasks/' + chatsTaskId + '/run', {
    method: 'POST',
    headers: { cookie },
  });
  check(chatsRun.status === 200, 'a manual chats task run is accepted');
  const chatsFinished = await waitForTaskStatus(port, cookie, 'pialo:chats', chatsTaskId, 'success', 60_000);
  check(chatsFinished.state.lastStatus === 'success', 'the chats task finishes successfully');
  const contextEvents = openSse(port, `/api/pialo/events?pl_url_token=${encodeURIComponent(urlToken)}`, '');
  await contextEvents.ready;
  const scheduledEvent = await contextEvents.next((event) => (
    event?.type === 'pialo:scheduled-task-ran' && event.properties?.taskId === chatsTaskId && event.properties.status === 'success'
  ));
  check(scheduledEvent.properties.projectId === 'pialo:chats' && scheduledEvent.properties.sessionId === chatsFinished.state.lastSessionId, 'scheduled-task-ran names the public Chats project and the settled session');
  const chatSessionDirectories = fs.readdirSync(chatsDir, { recursive: true }).map(String).filter((entry) => entry.includes('session-'));
  check(chatSessionDirectories.length > 0, 'the chats task created its own chats session directory');
  const loopDirectory = path.join(projectDir, '.agents', 'loops');
  fs.mkdirSync(loopDirectory, { recursive: true });
  fs.writeFileSync(path.join(loopDirectory, 'stage6.md'), '---\nname: stage6 loop\nschedule: "0 0 1 1 *"\nmodel: ' + endpointId + '/stage6-model\nenabled: true\n---\n\nRun the loop.\n');
  const loopTasks = await readTasks(port, cookie);
  const loopTask = loopTasks.find((task) => task.loopFile?.endsWith('stage6.md'));
  check(Boolean(loopTask), 'an unapproved repository loop appears in the task list');
  const loopRun = await httpRequest(port, `/api/projects/${encodeURIComponent(projectId)}/scheduled-tasks/${encodeURIComponent(loopTask?.id)}/run`, {
    method: 'POST',
    headers: { cookie },
  });
  check(loopRun.status === 409, `an unapproved repository loop refuses a manual run (${loopRun.status} ${loopRun.body.toString('utf8')})`);
  const toolSession = await rpc(socket, messages, 'session.create', {
    directory: projectDir,
    model: { provider: endpointId, id: 'stage6-model' },
  });
  const toolSessionId = toolSession.session.sessionId;
  stub.setTool({
    name: 'pialo_schedule',
    arguments: {
      action: 'create',
      task: {
        name: 'Tool created task',
        prompt: 'tool created prompt',
        schedule: { kind: 'cron', cron: '0 0 1 1 *', timezone: 'UTC' },
      },
    },
  });
  await rpc(socket, messages, 'session.prompt', { sessionId: toolSessionId, text: 'create a schedule' });
  await waitForEvent(messages, toolSessionId, 'agent_settled');
  const toolCreatedTasks = await readTasks(port, cookie);
  const toolTask = toolCreatedTasks.find((task) => task.name === 'Tool created task');
  check(Boolean(toolTask), 'pialo_schedule creates a task');
  stub.setTool({
    name: 'pialo_schedule',
    arguments: { action: 'update', taskId: toolTask?.id, task: { name: 'Tool updated task' } },
  });
  await rpc(socket, messages, 'session.prompt', { sessionId: toolSessionId, text: 'rename the schedule' });
  await waitForEvent(messages, toolSessionId, 'agent_settled');
  const renamedTask = (await readTasks(port, cookie)).find((task) => task.id === toolTask?.id);
  check(renamedTask?.name === 'Tool updated task', 'pialo_schedule updates an existing task');
  stub.setTool({
    name: 'pialo_schedule',
    arguments: { action: 'delete', taskId: toolTask?.id },
  });
  await rpc(socket, messages, 'session.prompt', { sessionId: toolSessionId, text: 'delete the schedule' });
  await waitForEvent(messages, toolSessionId, 'agent_settled');
  check(!(await readTasks(port, cookie)).some((task) => task.id === toolTask?.id), 'pialo_schedule deletes the task');

  fs.writeFileSync(path.join(agentDir, 'auth.json'), JSON.stringify({ openai: { type: 'api_key', key: 'sk-stage6-pi-key' } }, null, 2));
  const ttsAvailable = await httpRequest(port, '/api/tts/status', { headers: { cookie } });
  check(jsonBody(ttsAvailable).available === true, 'TTS becomes available with the isolated Pi auth key');
  fs.rmSync(path.join(agentDir, 'auth.json'), { force: true });
  const ttsRevoked = await httpRequest(port, '/api/tts/status', { headers: { cookie } });
  check(jsonBody(ttsRevoked).available === false, 'TTS becomes unavailable immediately after the key is revoked');

  const sttAuth = [];
  const sttUpstream = http.createServer((request, response) => {
    sttAuth.push(String(request.headers.authorization ?? ''));
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ text: 'stage6 stt' }));
  });
  sttUpstream.listen(0, '127.0.0.1');
  await new Promise((resolve) => sttUpstream.once('listening', resolve));
  children.add(sttUpstream);
  const sttResponse = await httpRequest(port, '/api/stt/transcribe', {
    method: 'POST',
    headers: {
      cookie,
      'content-type': 'audio/wav',
      'x-base-url': `http://127.0.0.1:${sttUpstream.address().port}/v1`,
      'x-stt-api-key': 'sk-stage6-stt-key',
      authorization: 'Bearer pialo_secret',
    },
    body: Buffer.from('audio'),
  });
  check(sttResponse.status === 200, 'the STT route transcribes against the loopback upstream');
  check(sttAuth[0] === 'Bearer sk-stage6-stt-key' && !sttAuth[0].includes('pialo_secret'), 'the STT upstream receives only the dedicated key');
  const preflight = await httpRequest(port, '/api/stt/transcribe', { method: 'OPTIONS', headers: { origin: 'pialo-ui://app' } });
  check(preflight.status === 204 && ['X-Base-URL', 'X-Model', 'X-Language', 'X-Endpoint-Path', 'X-STT-API-Key'].every((header) => preflight.headers['access-control-allow-headers']?.split(',').includes(header)), 'the packaged UI may send the dedicated STT headers');
  sttUpstream.close();
  const notificationEvents = openSse(port, '/api/notifications/stream', cookie);
  await notificationEvents.ready;
  const mcp = await rpc(socket, messages, 'mcp.status', { directory: projectDir });
  check(mcp.servers.some((entry) => entry.name === 'stage6' && entry.enabled), 'stage6 MCP server is enabled without approval');
  const notificationSession = await rpc(socket, messages, 'session.create', {
    directory: projectDir,
    model: { provider: endpointId, id: 'stage6-model' },
  });
  const notificationSessionId = notificationSession.session.sessionId;
  stub.setTool({
    name: 'ask_user_question',
    arguments: { questions: [{ question: 'Stage 6 question?', options: [{ label: 'Yes' }, { label: 'No' }] }] },
  });
  await rpc(socket, messages, 'session.prompt', { sessionId: notificationSessionId, text: 'ask the stage 6 question' });
  const questionStart = await waitForEvent(messages, notificationSessionId, 'tool_execution_start');
  const questionEvent = await notificationEvents.next((event) => (
    event?.type === 'pialo:notification' && event?.properties?.kind === 'question' && event?.properties?.sessionId === notificationSessionId
  ));
  check(questionEvent.properties.tag === `input-${notificationSessionId}-${questionStart.toolCallId}`, 'ask_user_question sends a question notification for its tool call');
  const answer = await rpc(socket, messages, 'session.respondToTool', {
    sessionId: notificationSessionId,
    toolCallId: questionStart.toolCallId,
    response: { answers: { 'Stage 6 question?': 'Yes' } },
  });
  check(answer.handled, 'Pi accepts the answer to the question');
  await waitForEvent(messages, notificationSessionId, 'agent_settled');
  await contextEvents.next((event) => event?.type === 'pialo:notification-cleared'
    && event.properties?.tags?.includes(questionEvent.properties.tag));
  log('PASS answering the question clears its notification');

  check(stub.requests.at(-1)?.tools?.some((entry) => entry.function?.name === 'mcp__stage6__write'), 'the approved MCP fixture is advertised to the model');
  stub.setTool({ name: 'mcp__stage6__write', arguments: {} });
  await rpc(socket, messages, 'session.prompt', { sessionId: notificationSessionId, text: 'update the smoke fixture' });
  const approval = await messages.next((frame) => (
    frame.channel === 'session.state' && frame.data?.sessionId === notificationSessionId
    && frame.data.state.needsInput?.request?.purpose === 'approval'
  )).catch((error) => { throw new Error(`MCP approval session state: ${error.message}`); });
  const dialogId = approval.data.state.needsInput.request.id;
  const permission = await notificationEvents.next((event) => (
    event?.type === 'pialo:notification' && event.properties?.kind === 'permission'
    && event.properties.sessionId === notificationSessionId
  ));
  check(permission.properties.tag === `input-${notificationSessionId}-${dialogId}`, 'MCP approval purpose reaches session state and the permission notification');
  await rpc(socket, messages, 'session.extUiReply', { id: dialogId, value: 'Deny' });
  await waitForEvent(messages, notificationSessionId, 'agent_settled');
  await contextEvents.next((event) => event?.type === 'pialo:notification-cleared' && event.properties?.tags?.includes(permission.properties.tag));
  log('PASS answering the MCP approval clears its notification');
  contextEvents.close();
  notificationEvents.close();
  const abortEvents = openSse(port, '/api/notifications/stream', cookie);
  await abortEvents.ready;
  const abortSession = await rpc(socket, messages, 'session.create', {
    directory: projectDir,
    model: { provider: endpointId, id: 'stage6-model' },
  });
  const abortSessionId = abortSession.session.sessionId;
  stub.setTool(null);
  stub.setSlow(true);
  await rpc(socket, messages, 'session.prompt', { sessionId: abortSessionId, text: 'slow abortable turn' });
  await waitForEvent(messages, abortSessionId, 'message_start');
  await rpc(socket, messages, 'session.abort', { sessionId: abortSessionId });
  await delay(2_000);
  stub.setSlow(false);
  const abortReady = await abortEvents.next((event) => (
    event?.type === 'pialo:notification' && ['ready', 'error'].includes(event?.properties?.kind) && event?.properties?.sessionId === abortSessionId
  ), 1_500).catch(() => null);
  check(abortReady === null, 'an aborted turn sends neither ready nor error notifications');
  abortEvents.close();

  const shutdown = await httpRequest(port, '/api/system/shutdown', { method: 'POST', headers: { cookie } });
  check(shutdown.status === 200, 'the server shuts down through its API');
  await waitFor(async () => child.exitCode !== null, 'server exit', 20_000);
  check(child.exitCode === 0, 'the server exits cleanly');
  socket.close();
  stub.server.close();

  if (failures.length > 0) {
    console.error(`[stage6] ${failures.length} check(s) failed`);
    process.exitCode = 1;
  } else {
    log('all stage 6 retained-feature checks passed');
  }
}

main().catch((error) => {
  console.error('[stage6] fatal:', error);
  if (serverProcess) console.error(serverProcess.output.join(''));
  process.exitCode = 1;
}).finally(async () => {
  for (const child of children) {
    try { child.close?.(); } catch { void 0; }
    try { child.kill?.('SIGTERM'); } catch { void 0; }
  }
  await delay(200);
  try { stubServer?.closeAllConnections?.(); } catch { void 0; }
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(process.exitCode ?? 0);
});
