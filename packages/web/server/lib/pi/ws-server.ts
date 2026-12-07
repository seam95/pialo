import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';

import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { z } from 'zod';
import {
  isWsMethodName,
  PI_WS_ROUTE,
  PROTOCOL_VERSION,
  WS_CHANNELS,
  WS_MAX_FRAME_BYTES,
  type ProviderLoginState,
  type ProviderStatusReport,
  type ServerWelcome,
  type SessionEventPayload,
  type SessionStateRecord,
  type SessionSummary,
  type WsChannel,
  type WsErrorCode,
  type WsMethodName,
  type WsPushData,
  type WsResponse,
  type WireJson,
} from '@pialo/contracts';

import type { SecurityRequest } from '../security/request-security.js';
import { bindTunnelSocketLifetime } from '../security/tunnel-socket-lifetime.js';
import { authorizeWsUpgrade, type WsUpgradeTunnelAuth } from '../security/ws-upgrade-auth.js';
import { isRecord, isString } from '../shared/object-guards.js';
import { errorCodeOf, errorMessageOf, PiHostError } from './errors.js';
import { HeldSnapshots } from './held-snapshots.js';
import {
  RequestReplayCache,
  RequestReplayConflictError,
  RequestReplayOverflowError,
  RequestReplayUnretainedError,
} from './request-replay-cache.js';
import {
  isSlowConsumer,
  sendOrQuarantine,
  settleSlowConsumer,
  type SendOutcome,
  type SendTarget,
} from './socket-send.js';
import { fitJsonToBudget, utf8Bytes, WIRE_FRAME_BUDGET_BYTES, WIRE_TRUNCATION_MARKER } from './wire-frame-budget.js';

const DEFAULT_HEARTBEAT_INTERVAL_MS = 25_000;
const DEFAULT_RECONCILE_INTERVAL_MS = 1000;
const DEFAULT_CLIENT_RETENTION_MS = 60_000;
const SLOW_CONSUMER_GRACE_MS = 120_000;
const CLIENT_KEY = /^[A-Za-z0-9._-]{1,128}$/;

const requestFrameSchema = z.object({
  id: z.string().min(1).max(200),
  method: z.string().min(1).max(200),
  params: z.record(z.string(), z.unknown()).optional(),
  sessionId: z.string().min(1).max(200).optional(),
});

const ackFrameSchema = z.object({ ack: z.array(z.string().min(1).max(200)).max(4096) });
const resumeFrameSchema = z.object({ resume: z.array(z.string().min(1).max(200)).max(4096) });

export interface PiRequestEnvelope {
  method: WsMethodName;
  params: WireJson;
  clientKey: string;
  interactive: boolean;
  sessionId?: string;
}

export interface PiWsAuthController {
  enabled: boolean;
  ensureSessionToken: (req: IncomingMessage, res: null) => string | null | Promise<string | null>;
}

export interface PiWsServerOptions {
  server: HttpServer;
  uiAuthController?: PiWsAuthController | null;
  tunnelAuthController?: WsUpgradeTunnelAuth | null;
  isRequestOriginAllowed: (req: SecurityRequest) => Promise<boolean>;
  rejectWebSocketUpgrade: (socket: Duplex | null | undefined, statusCode: number, reason?: string) => void;
  welcome: () => ServerWelcome;
  handleRequest: (request: PiRequestEnvelope) => Promise<WireJson>;
  heartbeatIntervalMs?: number;
  reconcileIntervalMs?: number;
  clientRetentionMs?: number;
  maxFrameBytes?: number;
  log?: { warn: (message: string, error?: Error) => void };
}

export interface PiWsServer {
  pushEvent: (payload: SessionEventPayload) => void;
  pushState: (record: SessionStateRecord) => void;
  pushCreated: (summary: SessionSummary) => void;
  pushDeleted: (payload: { sessionId: string; directory: string }) => void;
  pushProviderLogin: (state: ProviderLoginState, ownerClientKey: string) => void;
  pushProviderStatus: (report: ProviderStatusReport) => void;
  pushChannel: (channel: WsChannel, data: WsPushData) => void;
  clientCount: () => number;
  interactiveClientCount: () => number;
  close: () => Promise<void>;
}

interface ClientConnection {
  ws: WebSocket;
  target: SendTarget;
  clientKey: string;
  interactive: boolean;
  replayIds: ReadonlySet<string>;
  held: HeldSnapshots;
  alive: boolean;
  bufferedSince: number | undefined;
  bufferedAmountSeen: number;
  releaseSocketWatch: () => void;
}

export interface ClientQuery {
  clientKey: string;
  protocolVersion: number;
}

export function parseClientQuery(rawUrl: string | undefined): ClientQuery {
  let url: URL;
  try {
    url = new URL(rawUrl ?? '/', 'http://localhost');
  } catch {
    return { clientKey: `anon-${randomUUID()}`, protocolVersion: PROTOCOL_VERSION };
  }
  const requested = url.searchParams.get('client') ?? '';
  const clientKey = CLIENT_KEY.test(requested) ? requested : `anon-${randomUUID()}`;
  const requestedProtocol = Number(url.searchParams.get('protocol'));
  const protocolVersion =
    Number.isFinite(requestedProtocol) && requestedProtocol > 0
      ? Math.trunc(requestedProtocol)
      : PROTOCOL_VERSION;
  return { clientKey, protocolVersion };
}

function pushFrame(channel: WsChannel, data: WsPushData): string {
  return JSON.stringify({ channel, data });
}

export function createPiWsServer(options: PiWsServerOptions): PiWsServer {
  const interactiveUpgrades = new WeakSet<IncomingMessage>();
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const reconcileIntervalMs = options.reconcileIntervalMs ?? DEFAULT_RECONCILE_INTERVAL_MS;
  const clientRetentionMs = options.clientRetentionMs ?? DEFAULT_CLIENT_RETENTION_MS;
  const frameBudgetBytes = Math.max(1024, Math.min(options.maxFrameBytes ?? WIRE_FRAME_BUDGET_BYTES, WIRE_FRAME_BUDGET_BYTES));
  const warn = options.log?.warn ?? ((message: string, error?: Error) => {
    console.warn(`[pi-ws] ${message}${error ? ` (${error.name}: ${error.message})` : ''}`);
  });
  const socketServer = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_FRAME_BYTES });
  const connections = new Map<string, ClientConnection>();
  const upgradeSockets = new WeakMap<IncomingMessage, Duplex>();
  const reapTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const replays = new RequestReplayCache<string>();
  let stopping = false;

  const send = (
    connection: ClientConnection,
    frame: string,
    what: string,
  ): SendOutcome => {
    const outcome = sendOrQuarantine(connection.target, frame, what, warn);
    if (outcome === 'dropped') connection.held.clear();
    return outcome;
  };

  const reply = (connection: ClientConnection, frame: string, what: string) => {
    send(connection, frame, what);
  };

  const replyError = (connection: ClientConnection, id: string, code: WsErrorCode, message: string, what: string) => {
    reply(connection, fitResponseFrame({ id, ok: false, error: message, errorCode: code }), what);
  };

  const fitPushFrame = (channel: WsChannel, data: WsPushData): string | null => {
    const fitted = fitJsonToBudget<WsPushData>(
      data,
      (value) => pushFrame(channel, value),
      frameBudgetBytes,
    );
    if (fitted.overflow) {
      warn(`${channel} push exceeded the ${frameBudgetBytes} byte frame budget`);
      return null;
    }
    if (fitted.truncated) {
      warn(`${channel} push was truncated to fit the ${frameBudgetBytes} byte frame budget`);
    }
    return fitted.frame;
  };

  const fitResponseFrame = (body: WsResponse): string => {
    const frame = JSON.stringify(body);
    if (utf8Bytes(frame) <= frameBudgetBytes) return frame;
    if (!body.ok && body.error !== undefined) {
      const fitted = fitJsonToBudget(body.error, (error) => JSON.stringify({ ...body, error }), frameBudgetBytes);
      if (!fitted.overflow) return fitted.frame;
    }
    warn('RPC response exceeded the frame budget');
    const fallback = {
      id: body.id,
      ok: false,
      error: 'The response exceeds the frame budget; request a smaller page',
      errorCode: 'INVALID_PARAMS',
    } satisfies WsResponse;
    const fallbackFrame = JSON.stringify(fallback);
    return utf8Bytes(fallbackFrame) <= frameBudgetBytes ? fallbackFrame : JSON.stringify({ ...fallback, id: '' });
  };

  const push = (channel: WsChannel, data: WsPushData, afterSession?: string) => {
    const frame = fitPushFrame(channel, data);
    if (frame === null) return;
    for (const connection of connections.values()) {
      if (afterSession !== undefined && !connection.held.barrier(afterSession)) continue;
      send(connection, frame, `${channel} push`);
    }
  };

  const welcomeFor = (): ServerWelcome => ({ ...options.welcome(), safeReplay: true });

  const registerConnection = (ws: WebSocket, req: IncomingMessage) => {
    const parsed = parseClientQuery(req.url);
    const socket = upgradeSockets.get(req);
    upgradeSockets.delete(req);
    if (!socket) {
      ws.close();
      return;
    }
    const target: SendTarget = {
      get readyState() {
        return ws.readyState;
      },
      get bufferedAmount() {
        return ws.bufferedAmount;
      },
      slowSince: undefined,
      send: (frame) => ws.send(frame),
      close: () => ws.close(1013, 'slow consumer: outbound buffer limit'),
      terminate: () => ws.terminate(),
    };
    const connection: ClientConnection = {
      ws,
      target,
      clientKey: parsed.clientKey,
      interactive: interactiveUpgrades.has(req),
      replayIds: new Set(),
      releaseSocketWatch: () => {},
      held: new HeldSnapshots({
        quarantined: () => isSlowConsumer(target) || ws.readyState !== ws.OPEN,
        getBufferedAmount: () => ws.bufferedAmount,
        send: (frame) => send(connection, frame, 'pi.event push'),
      }),
      alive: true,
      bufferedSince: undefined,
      bufferedAmountSeen: 0,
    };
    const replaced = connections.get(parsed.clientKey);
    connections.set(parsed.clientKey, connection);
    const timer = reapTimers.get(parsed.clientKey);
    if (timer) {
      clearTimeout(timer);
      reapTimers.delete(parsed.clientKey);
    }
    if (replaced && replaced !== connection) replaced.ws.close(1012, 'replaced by a new connection');
    ws.on('pong', () => {
      connection.alive = true;
    });
    ws.on('message', (data: RawData) => {
      void handleClientMessage(connection, data);
    });
    ws.on('close', () => {
      connection.held.clear();
      if (connections.get(parsed.clientKey) === connection) {
        connections.delete(parsed.clientKey);
        scheduleReap(parsed.clientKey);
      }
    });
    ws.on('error', () => {
      if (connections.get(parsed.clientKey) === connection) connections.delete(parsed.clientKey);
    });
    let drainListener: (() => void) | undefined;
    const closeSocketWatch = () => {
      if (drainListener !== undefined && socket !== undefined) {
        socket.off('drain', drainListener);
        drainListener = undefined;
      }
    };
    connection.releaseSocketWatch = closeSocketWatch;
    const settleConnection = () => {
      const outcome = settleSlowConsumer(connection.target);
      if (outcome === 'closed') {
        warn(`slow consumer ${connection.clientKey} was disconnected after its drain deadline`);
        connection.held.clear();
        return false;
      }
      if (outcome !== 'healthy') {
        connection.held.clear();
        return false;
      }
      return true;
    };
    drainListener = () => {
      connection.bufferedSince = undefined;
      connection.bufferedAmountSeen = 0;
      if (!settleConnection()) return;
      connection.held.drain();
    };
    socket.on('drain', drainListener);
    ws.on('close', closeSocketWatch);
    ws.on('error', closeSocketWatch);
    const welcomeFrame = fitPushFrame(WS_CHANNELS.serverWelcome, welcomeFor());
    if (welcomeFrame === null) {
      ws.close();
      return;
    }
    const welcome = send(connection, welcomeFrame, 'server.welcome');
    if (welcome === 'dropped') ws.close();
  };

  const scheduleReap = (clientKey: string) => {
    if (stopping || reapTimers.has(clientKey)) return;
    const timer = setTimeout(() => {
      reapTimers.delete(clientKey);
      if (connections.has(clientKey)) return;
      if (!replays.clearClient(clientKey)) {
        scheduleReap(clientKey);
      }
    }, clientRetentionMs);
    timer.unref?.();
    reapTimers.set(clientKey, timer);
  };

  const handleClientMessage = async (connection: ClientConnection, data: RawData) => {
    if (stopping || connections.get(connection.clientKey) !== connection) return;
    const raw = String(data);
    let parsedJson: WireJson;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      replyError(connection, '', 'FRAME_INVALID', 'The frame is not valid JSON', 'invalid frame');
      return;
    }
    const ack = ackFrameSchema.safeParse(parsedJson);
    if (ack.success) {
      replays.acknowledge(connection.clientKey, ack.data.ack);
      return;
    }
    const resume = resumeFrameSchema.safeParse(parsedJson);
    if (resume.success) {
      connection.replayIds = new Set(resume.data.resume);
      replays.retain(connection.clientKey, resume.data.resume);
      return;
    }
    const request = requestFrameSchema.safeParse(parsedJson);
    if (!request.success) {
      const fallbackId = isRecord(parsedJson) && isString(parsedJson.id) && parsedJson.id.length <= 200 ? parsedJson.id : '';
      replyError(connection, fallbackId, 'FRAME_INVALID', 'The frame is not a request', 'invalid frame');
      return;
    }
    const { id, method, params, sessionId } = request.data;
    if (!isWsMethodName(method)) {
      replyError(connection, id, 'UNKNOWN_METHOD', `Unknown method: ${method}`, `${method} reply`);
      return;
    }
    // SAFETY: the frame came from JSON.parse, so every parameter value is a JSON value.
    const envelope: PiRequestEnvelope = {
      method,
      params: (params ?? {}) as WireJson,
      clientKey: connection.clientKey,
      interactive: connection.interactive,
    };
    if (sessionId !== undefined) envelope.sessionId = sessionId;
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([method, envelope.params, sessionId ?? null]))
      .digest('hex');
    try {
      const response = replays.run(
        connection.clientKey,
        id,
        fingerprint,
        async () => {
          try {
            const result = await options.handleRequest(envelope);
            return fitResponseFrame({ id, ok: true, result });
          } catch (cause) {
            const responseBody: WsResponse = { id, ok: false, error: errorMessageOf(cause) };
            const code = errorCodeOf(cause);
            if (code !== undefined) responseBody.errorCode = code;
            return fitResponseFrame(responseBody);
          }
        },
        method,
        connection.replayIds.has(id),
      );
      reply(connection, await response, `${method} reply`);
    } catch (cause) {
      const code = replayErrorCode(cause);
      const fallbackId = id;
      replyError(connection, fallbackId, code, errorMessageOf(cause), `${method} reply`);
      if (cause instanceof RequestReplayOverflowError) warn('replay namespace is full', cause);
    }
  };

  const upgradeHandler = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const pathname = pathnameOf(req.url);
    if (pathname !== PI_WS_ROUTE) return;
    const upgrade = async () => {
      try {
        const authorization = await authorizeWsUpgrade(req, {
          tunnelAuthController: options.tunnelAuthController ?? null,
          uiAuthController: options.uiAuthController ?? null,
          isRequestOriginAllowed: options.isRequestOriginAllowed,
        });
        if (!authorization.ok) {
          options.rejectWebSocketUpgrade(socket, authorization.statusCode, authorization.reason);
          return;
        }
        if (stopping) {
          options.rejectWebSocketUpgrade(socket, 503, 'Server is shutting down');
          return;
        }
        if (authorization.interactive) interactiveUpgrades.add(req);
        upgradeSockets.set(req, socket);
        socketServer.handleUpgrade(req, socket, head, (ws) => {
          const closeUpgradeSocket = () => {
            try { ws.close(1008, 'Tunnel session closed'); } catch { ws.terminate(); }
          };
          const lifetime = bindTunnelSocketLifetime({
            req,
            socket: ws,
            tunnelAuthController: options.tunnelAuthController ?? null,
            authorizedScope: authorization.scope,
            close: closeUpgradeSocket,
          });
          if (!lifetime.accepted) {
            upgradeSockets.delete(req);
            interactiveUpgrades.delete(req);
            return;
          }
          socketServer.emit('connection', ws, req);
        });
      } catch {
        options.rejectWebSocketUpgrade(socket, 500, 'Upgrade failed');
      }
    };
    void upgrade();
  };

  socketServer.on('connection', (ws, req) => registerConnection(ws, req));
  options.server.on('upgrade', upgradeHandler);

  const heartbeat = setInterval(() => {
    const now = performance.now();
    for (const connection of connections.values()) {
      if (isSlowConsumer(connection.target)) continue;
      const buffered = connection.ws.bufferedAmount;
      if (buffered > 0) {
        if (connection.bufferedSince === undefined || buffered < connection.bufferedAmountSeen) {
          connection.bufferedSince = now;
        }
        connection.bufferedAmountSeen = buffered;
        if (now - connection.bufferedSince >= SLOW_CONSUMER_GRACE_MS) {
          warn(`slow consumer ${connection.clientKey} made no progress for ${SLOW_CONSUMER_GRACE_MS}ms; closing`);
          try {
            connection.ws.close(1013, 'slow consumer: no outbound progress');
          } catch {
            connection.ws.terminate();
          }
        }
        continue;
      }
      connection.bufferedSince = undefined;
      connection.bufferedAmountSeen = 0;
      if (!connection.alive) {
        warn(`heartbeat timeout for ${connection.clientKey}`);
        connection.ws.terminate();
        continue;
      }
      connection.alive = false;
      try {
        connection.ws.ping();
      } catch {
        connection.ws.terminate();
      }
    }
  }, heartbeatIntervalMs);
  heartbeat.unref?.();

  const reconciler = setInterval(() => {
    for (const connection of connections.values()) {
      const outcome = settleSlowConsumer(connection.target);
      if (outcome === 'closed') {
        warn(`slow consumer ${connection.clientKey} was disconnected after its drain deadline`);
        connection.held.clear();
        continue;
      }
      if (outcome === 'healthy') {
        connection.held.drain();
      } else {
        connection.held.clear();
      }
    }
  }, reconcileIntervalMs);
  reconciler.unref?.();

  const close = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    options.server.off('upgrade', upgradeHandler);
    clearInterval(heartbeat);
    clearInterval(reconciler);
    for (const timer of reapTimers.values()) clearTimeout(timer);
    reapTimers.clear();
    for (const connection of connections.values()) {
      connection.held.clear();
      connection.releaseSocketWatch();
    }
    for (const socket of socketServer.clients ?? []) socket.terminate();
    connections.clear();
    replays.clear();
    await new Promise<void>((resolve) => {
      socketServer.close(() => resolve());
    });
  };

  return {
    pushEvent: (payload) => {
      let frame = fitPushFrame(WS_CHANNELS.piEvent, payload);
      if (frame === null && payload.event.type === 'tool_execution_end') {
        frame = fitPushFrame(WS_CHANNELS.piEvent, {
          ...payload,
          event: { ...payload.event, result: { content: [{ type: 'text', text: WIRE_TRUNCATION_MARKER.trim() }] } },
        });
      }
      if (frame === null) {
        for (const connection of connections.values()) {
          connection.ws.close(1012, 'event exceeds the frame budget; reload session history');
        }
        return;
      }
      for (const connection of connections.values()) {
        const outcome = connection.held.deliver(payload, frame);
        if (outcome !== 'overflow') continue;
        warn(`slow consumer isolated: ${connection.clientKey} exceeded the held snapshot byte budget`);
        connection.held.clear();
        try {
          connection.ws.close(1013, 'slow consumer: held snapshots exceeded the byte budget');
        } catch {
          connection.ws.terminate();
        }
      }
    },
    pushState: (record) => push(WS_CHANNELS.sessionState, record, record.sessionId),
    pushCreated: (summary) => push(WS_CHANNELS.sessionCreated, summary),
    pushDeleted: (payload) => push(WS_CHANNELS.sessionDeleted, payload),
    pushProviderLogin: (state, ownerClientKey) => {
      const frame = fitPushFrame(WS_CHANNELS.providerLogin, state);
      if (frame === null) return;
      if (ownerClientKey === '') {
        for (const connection of connections.values()) {
          if (connection.interactive) send(connection, frame, 'provider.login push');
        }
        return;
      }
      const connection = connections.get(ownerClientKey);
      if (!connection) return;
      send(connection, frame, 'provider.login push');
    },
    pushProviderStatus: (report) => push(WS_CHANNELS.providerChanged, report),
    pushChannel: (channel, data) => push(channel, data),
    clientCount: () => connections.size,
    interactiveClientCount: () => [...connections.values()].filter((connection) => connection.interactive).length,
    close,
  };
}

function pathnameOf(rawUrl: string | undefined): string {
  try {
    return new URL(rawUrl ?? '/', 'http://localhost').pathname;
  } catch {
    return '';
  }
}

function replayErrorCode(cause: unknown): WsErrorCode {
  if (cause instanceof RequestReplayConflictError) return 'REQUEST_REPLAY_CONFLICT';
  if (cause instanceof RequestReplayUnretainedError) return 'REQUEST_REPLAY_UNRETAINED';
  if (cause instanceof RequestReplayOverflowError) return 'REQUEST_REPLAY_OVERFLOW';
  if (cause instanceof PiHostError) return cause.code;
  return 'INTERNAL_ERROR';
}
