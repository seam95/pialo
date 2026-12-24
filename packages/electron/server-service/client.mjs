import fs from 'node:fs';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import {
  PROTOCOL_VERSION,
  attachLineReader,
  controlEndpoint,
  createRequester,
  newNonce,
  proofFor,
  proofMatches,
  sendMessage,
  serveRequest,
  serviceInfoSchema,
  serviceKeyPath,
} from './protocol.mjs';
import { endpointAnswers } from './control-server.mjs';

const HANDSHAKE_TIMEOUT_MS = 5_000;
const CONNECT_POLL_MS = 100;
const SHUTDOWN_REQUEST_TIMEOUT_MS = 5_000;
const STOP_DEADLINE_MS = 25_000;
const MAX_REPLACEMENTS = 2;
const ENDPOINT_RECHECKS = 3;

const UNREACHABLE_IDLE_STATUS = { state: 'busy', reasons: ['unreachable'] };

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
};

const killServiceTree = (pid) => {
  for (const target of process.platform === 'win32' ? [pid] : [-pid, pid]) {
    try {
      process.kill(target, 'SIGKILL');
    } catch {
      continue;
    }
  }
};

const handshake = (userDataDir, { handlers, onAttached, onEvent, onClose }) => new Promise((resolve, reject) => {
  const socket = net.connect(controlEndpoint(userDataDir));
  const requester = createRequester(socket);
  const clientNonce = newNonce();
  let key = null;
  let attached = null;
  const fail = (error) => {
    clearTimeout(timer);
    socket.destroy();
    reject(error);
  };
  const timer = setTimeout(() => fail(new Error('the server did not answer the handshake')), HANDSHAKE_TIMEOUT_MS);
  socket.on('error', (error) => {
    if (!attached) fail(error);
  });
  socket.on('close', () => {
    requester.failAll(new Error('the server closed the control channel'));
    if (attached) onClose(attached);
    else fail(new Error('the server closed the control channel'));
  });
  attachLineReader(socket, (message) => {
    if (attached) {
      if (message.t === 'res') requester.settle(message);
      else if (message.t === 'req') void serveRequest(socket, message, handlers);
      else if (message.t === 'event') onEvent(attached, message.name, message.data);
      return;
    }
    if (message.t === 'challenge') {
      try {
        key = fs.readFileSync(serviceKeyPath(userDataDir), 'utf8').trim();
      } catch (error) {
        fail(error);
        return;
      }
      sendMessage(socket, {
        t: 'hello',
        protocol: PROTOCOL_VERSION,
        nonce: clientNonce,
        proof: proofFor(key, 'client', message.nonce),
      });
    } else if (message.t === 'welcome') {
      if (!key || !proofMatches(key, 'server', clientNonce, message.proof)) {
        fail(new Error('the server failed to prove it belongs to this profile'));
        return;
      }
      const parsed = serviceInfoSchema.safeParse(message.info);
      if (!parsed.success) {
        fail(parsed.error);
        return;
      }
      clearTimeout(timer);
      attached = { socket, request: requester.request };
      onAttached(attached, parsed.data);
      resolve(attached);
    } else if (message.t === 'refused') {
      fail(new Error(`the server refused the connection: ${message.reason}`));
    }
  }, fail);
});

export const createServiceConnection = ({
  userDataDir,
  buildId,
  launchKey,
  spawnService,
  handlers = {},
  onNotification = () => {},
  onClosed,
  log,
}) => {
  let session = null;
  let info = null;
  let spawned = false;
  const changeWaiters = new Set();

  const notifyChange = () => {
    for (const waiter of changeWaiters) waiter();
    changeWaiters.clear();
  };

  const onAttached = (attached, initialInfo) => {
    if (session && session !== attached) session.socket.destroy();
    session = attached;
    info = initialInfo;
    notifyChange();
  };

  const onEvent = (attached, name, data) => {
    if (attached !== session) return;
    if (name === 'state') {
      const parsed = serviceInfoSchema.safeParse(data);
      if (!parsed.success) return;
      info = parsed.data;
      notifyChange();
    } else if (name === 'notification') {
      onNotification(data);
    }
  };

  const onClose = (closed) => {
    if (session !== closed) return;
    session = null;
    notifyChange();
    onClosed?.(info);
  };

  const tryAttach = () => handshake(userDataDir, { handlers, onAttached, onEvent, onClose }).then(() => true, () => false);

  const waitForChange = (deadline) => new Promise((resolve) => {
    const waiter = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      changeWaiters.delete(waiter);
      resolve();
    }, Math.max(0, deadline - Date.now()));
    changeWaiters.add(waiter);
  });

  const waitUntilGone = async (deadline) => {
    const pid = info?.pid;
    while (session && Date.now() < deadline) await waitForChange(deadline);
    if (pid && isAlive(pid)) {
      while (isAlive(pid) && Date.now() < deadline) await delay(CONNECT_POLL_MS);
    }
    if (pid && isAlive(pid)) {
      killServiceTree(pid);
      await delay(200);
    }
  };

  const request = (method, params, options) => {
    if (!session) return Promise.reject(new Error('not connected to the Pialo server'));
    return session.request(method, params, options);
  };

  const stop = async () => {
    if (!session) return;
    await request('shutdown', null, { timeoutMs: SHUTDOWN_REQUEST_TIMEOUT_MS }).catch(() => {});
    await waitUntilGone(Date.now() + STOP_DEADLINE_MS);
  };

  const isReplaceable = () => Boolean(
    info && (info.buildId !== buildId || info.launchKey !== launchKey),
  );

  const connectOrStart = async ({ timeoutMs = 45_000 } = {}) => {
    const deadline = Date.now() + timeoutMs;
    let started = false;
    let replacements = 0;
    for (;;) {
      let attached = await tryAttach();
      if (!attached && !started) {
        if (await endpointAnswers(controlEndpoint(userDataDir), { timeoutMs: 300 })) {
          await delay(CONNECT_POLL_MS);
          attached = await tryAttach();
        }
      }
      if (!attached) {
        if (!started) {
          spawned = true;
          started = true;
          await spawnService();
        }
        while (!attached && Date.now() < deadline) {
          await delay(CONNECT_POLL_MS);
          attached = await tryAttach();
        }
        if (!attached) {
          throw new Error('the Pialo server did not open its control channel');
        }
      }
      if (info.state === 'stopping') {
        await waitUntilGone(deadline);
        started = false;
      } else if (isReplaceable()) {
        if (++replacements > MAX_REPLACEMENTS) {
          throw new Error(`the Pialo server keeps coming back as another build (${info.buildId})`);
        }
        log?.warn?.(`[service] the running server (${info.buildId}) is not this app's (${buildId}); replacing it`);
        await stop().catch((error) => log?.warn?.('[service] could not stop the old server:', error?.message || error));
        started = false;
      } else {
        log?.info?.(`[service] ${started ? 'started' : 'attached to'} the server (pid ${info.pid}, ${info.state})`);
        break;
      }
    }
    while (session && info.state === 'starting' && Date.now() < deadline) {
      await waitForChange(deadline);
    }
    if (!session || info.state !== 'ready' || !info.port) {
      throw new Error(`the Pialo server did not start: ${info?.error || (session ? info?.state : 'it closed the control channel')}`);
    }
    return info;
  };

  return {
    connectOrStart,
    startedHere: () => spawned,
    info: () => info,
    getPort: () => info?.port ?? null,
    setHostState: (hostState) => request('setHostState', hostState).catch(() => false),
    getQuitRiskStatus: () => request('getQuitRiskStatus'),
    getUpdateIdleStatus: () => request('getUpdateIdleStatus', null, { timeoutMs: 15_000 })
      .then((value) => (value && (value.state === 'idle' || value.state === 'busy') ? value : UNREACHABLE_IDLE_STATUS))
      .catch(() => UNREACHABLE_IDLE_STATUS),
    mintOutsideFileGrant: (filePath, scopes) => request('mintOutsideFileGrant', { filePath, scopes }),
    getServiceStatus: () => request('getServiceStatus'),
    requestShutdown: () => request('shutdown', null, { timeoutMs: SHUTDOWN_REQUEST_TIMEOUT_MS }),
    stop,
    stopIfRunning: async () => {
      let attached = await tryAttach();
      for (let check = 0; !attached && check < ENDPOINT_RECHECKS; check += 1) {
        if (!(await endpointAnswers(controlEndpoint(userDataDir), { timeoutMs: 300 }))) return false;
        await delay(CONNECT_POLL_MS * 3);
        attached = await tryAttach();
      }
      if (!attached) {
        throw new Error('a Pialo server owns this profile but does not answer; quit it from Activity Monitor or Task Manager and open the app again');
      }
      log?.info?.(`[service] stopping the running server (pid ${info.pid}) before the app runs its own`);
      if (info.state !== 'stopping') {
        await stop().catch((error) => log?.warn?.('[service] could not stop the running server:', error?.message || error));
      }
      await waitUntilGone(Date.now() + STOP_DEADLINE_MS);
      if (session || await tryAttach()) {
        session?.socket.destroy();
        session = null;
        throw new Error('the running Pialo server did not stop; it still owns this profile');
      }
      return true;
    },
    detach: () => {
      session?.socket.destroy();
      session = null;
    },
  };
};
