import { getRuntimeUrlResolver } from './runtime-url';
import { runtimeFetch } from './runtime-fetch';
import { useAuthSessionStore, waitForAuthSession } from './runtime-auth-expiry';
import { getRuntimeExtraHeadersSync } from './runtime-auth';
import { isCapacitorApp } from './platform';
import { isRelayModeActive } from './relay/runtime-tunnel';
import { subscribeRuntimeEndpointChanged } from './runtime-switch';
import { z } from 'zod';
import type { SyncEvent } from './pi/events';
import { classifyStreamPayload } from '@/sync/event-pipeline';

type ScheduledTaskRanEvent = {
  type: 'scheduled-task-ran';
  projectId: string;
  taskId: string;
  ranAt: number;
  status: 'running' | 'sent' | 'success' | 'error';
  sessionId?: string;
};

type SessionCreatedEvent = {
  type: 'session-created';
  sessionId: string;
  directory: string;
  projectId?: string;
  createdAt: number;
  promptDispatched: boolean;
  dispatchedAsCommand: boolean;
};

type WorktreeChangedEvent = {
  type: 'worktree-changed';
  directories: string[];
  changedAt: number;
};

const fileOpenRequestSchema = z.object({
  path: z.string().min(1),
  directory: z.string().min(1).nullable(),
  sessionId: z.string().min(1).nullable(),
});
type FileOpenRequestEvent = { type: 'file-open-request' } & z.infer<typeof fileOpenRequestSchema>;

const sessionFoldersChangedSchema = z.object({ updatedAt: z.number().finite() });
type SessionFoldersChangedEvent = { type: 'session-folders-changed' } & z.infer<typeof sessionFoldersChangedSchema>;

const sessionDraftsChangedSchema = z.object({ updatedAt: z.number().finite() });
type SessionDraftsChangedEvent = { type: 'session-drafts-changed' } & z.infer<typeof sessionDraftsChangedSchema>;

type SourceControlProvidersChangedEvent = { type: 'source-control-providers-changed' };

type TrackerProvidersChangedEvent = { type: 'tracker-providers-changed' };

type QuotaProvidersChangedEvent = { type: 'quota-providers-changed' };

type ThemesChangedEvent = { type: 'themes-changed' };

const limitFailoverSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('account'),
    sessionId: z.string().min(1),
    providerId: z.string().min(1),
    fromAccount: z.string().nullable(),
    toAccount: z.string().min(1),
  }),
  z.object({
    kind: z.literal('model'),
    sessionId: z.string().min(1),
    providerId: z.string().min(1),
    modelId: z.string().min(1),
    toProviderId: z.string().min(1),
    toModelId: z.string().min(1),
  }),
]);
type LimitFailoverEvent = { type: 'limit-failover'; failover: z.infer<typeof limitFailoverSchema> };

export type PermissionPolicySyncEvent = Extract<SyncEvent, { type: 'pialo.permission-auto-accept' | 'pialo.permission-left-for-user' }>;
type PermissionPolicyEvent = { type: 'permission-policy'; event: PermissionPolicySyncEvent };

export type ControlStreamSyncEvent = Extract<SyncEvent, { type: 'session.patched' }>;
type ControlStreamSyncEnvelope = { type: 'control-sync'; event: ControlStreamSyncEvent };

const eventStreamReadySchema = z.object({ connectionId: z.string().min(1).optional() });
const sourceControlActivitySchema = z.object({ directory: z.string().min(1) });

const notificationPropertiesSchema = z.object({
  title: z.string().optional(),
  body: z.string().optional(),
  tag: z.string().optional(),
  kind: z.string().optional(),
  sessionId: z.string().optional(),
  messageId: z.string().optional(),
  directory: z.string().optional(),
  requireHidden: z.boolean().optional(),
  showWhenFocused: z.boolean().optional(),
  toastOnly: z.boolean().optional(),
});

type PialoEvent =
  | { type: 'terminal-sessions-changed' }
  | { type: 'notification'; payload: z.infer<typeof notificationPropertiesSchema> }
  | { type: 'notification-cleared'; tags: string[] }
  | { type: 'event-stream-ready'; connectionId: string | null }
  | { type: 'source-control-activity'; directory: string }
  | PermissionPolicyEvent
  | ControlStreamSyncEnvelope
  | ScheduledTaskRanEvent
  | SessionCreatedEvent
  | WorktreeChangedEvent
  | FileOpenRequestEvent
  | SourceControlProvidersChangedEvent
  | TrackerProvidersChangedEvent
  | QuotaProvidersChangedEvent
  | ThemesChangedEvent
  | LimitFailoverEvent
  | SessionFoldersChangedEvent
  | SessionDraftsChangedEvent;
type Listener = (event: PialoEvent) => void;

const worktreeChangedPropertiesSchema = z.object({
  directories: z.array(z.string().min(1)).min(1),
  at: z.number().optional(),
});

let eventSource: EventSource | null = null;
let streamAbortController: AbortController | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let authSessionWait: AbortController | null = null;
let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempt = 0;
let runtimeChangeUnsubscribe: (() => void) | null = null;
const listeners = new Set<Listener>();
let readyEvent: Extract<PialoEvent, { type: 'event-stream-ready' }> | null = null;

const MAX_RECONNECT_DELAY_MS = 30_000;
const HEARTBEAT_TIMEOUT_MS = 45_000;

const clearHeartbeatTimer = () => {
  if (!heartbeatTimer) {
    return;
  }
  clearTimeout(heartbeatTimer);
  heartbeatTimer = null;
};

const cancelAuthSessionWait = () => {
  authSessionWait?.abort();
  authSessionWait = null;
};

const scheduleReconnect = () => {
  if (reconnectTimer || authSessionWait || listeners.size === 0) {
    return;
  }
  if (useAuthSessionStore.getState().state !== 'ok') {
    const wait = new AbortController();
    authSessionWait = wait;
    void waitForAuthSession(wait.signal).then(() => {
      if (wait.signal.aborted) return;
      authSessionWait = null;
      reconnectAttempt = 0;
      connect();
    });
    return;
  }
  const delay = Math.min(1_000 * Math.pow(2, Math.min(reconnectAttempt, 5)), MAX_RECONNECT_DELAY_MS);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    reconnectAttempt += 1;
    connect();
  }, delay);
};

const cleanupSource = () => {
  readyEvent = null;
  clearHeartbeatTimer();
  streamAbortController?.abort();
  streamAbortController = null;
  if (eventSource) {
    eventSource.close();
  }
  eventSource = null;
};

const connectFetchStream = () => {
  const controller = new AbortController();
  streamAbortController = controller;
  void (async () => {
    try {
      const response = await runtimeFetch('/api/pialo/events', {
        headers: { Accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        await response.body?.cancel();
        return;
      }
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error(`Pialo events returned ${response.status}`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      let data: string[] = [];
      resetHeartbeatTimer();
      try {
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true });
          let newline = pending.indexOf('\n');
          while (newline !== -1) {
            const line = pending.slice(0, newline).replace(/\r$/, '');
            pending = pending.slice(newline + 1);
            if (line === '') {
              if (data.length && !controller.signal.aborted) {
                resetHeartbeatTimer();
                const envelope = parseEnvelope(data.join('\n'));
                if (envelope) dispatchFromEnvelope(envelope);
              }
              data = [];
            } else if (line === 'data' || line.startsWith('data:')) {
              data.push(line === 'data' ? '' : line.slice(5).replace(/^ /, ''));
            }
            newline = pending.indexOf('\n');
          }
        }
      } finally {
        if (!controller.signal.aborted) await reader.cancel();
        reader.releaseLock();
      }
    } catch {
      // A failed or ended stream follows the same reconnect path as EventSource.
    }
    if (streamAbortController !== controller) return;
    cleanupSource();
    scheduleReconnect();
  })();
};

const resetHeartbeatTimer = () => {
  clearHeartbeatTimer();
  if (listeners.size === 0) {
    return;
  }
  heartbeatTimer = setTimeout(() => {
    cleanupSource();
    scheduleReconnect();
  }, HEARTBEAT_TIMEOUT_MS);
};

const parseEnvelope = (raw: string): { type: string; properties: unknown } | null => {
  if (!raw || raw.trim().length === 0) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw);
    const type = typeof parsed?.type === 'string' ? parsed.type : '';
    const properties = parsed?.properties;
    if (!type) {
      return null;
    }
    return { type, properties };
  } catch {
    return null;
  }
};

const getEventProperties = (properties: unknown): Record<string, unknown> | null => {
  if (!properties || typeof properties !== 'object') {
    return null;
  }
  return properties as Record<string, unknown>;
};

const dispatchFromEnvelope = (envelope: { type: string; properties: unknown }) => {
  if (envelope.type === 'pialo:terminal-sessions-changed') {
    for (const listener of listeners) listener({ type: 'terminal-sessions-changed' });
    return;
  }
  if (envelope.type === 'pialo:notification') {
    const parsed = notificationPropertiesSchema.safeParse(envelope.properties);
    if (parsed.success) {
      for (const listener of listeners) listener({ type: 'notification', payload: parsed.data });
    }
    return;
  }
  if (envelope.type === 'pialo:notification-cleared') {
    const parsed = z.object({ tags: z.array(z.string()) }).safeParse(envelope.properties);
    if (parsed.success) {
      for (const listener of listeners) listener({ type: 'notification-cleared', tags: parsed.data.tags });
    }
  }

  if (envelope.type === 'pialo:event-stream-ready') {
    reconnectAttempt = 0;
    const ready = eventStreamReadySchema.safeParse(envelope.properties);
    const connectionId = ready.success ? ready.data.connectionId ?? null : null;
    const event = { type: 'event-stream-ready', connectionId } as const;
    readyEvent = event;
    for (const listener of listeners) listener(event);
    return;
  }

  if (envelope.type === 'pialo:source-control.activity') {
    const parsed = sourceControlActivitySchema.safeParse(envelope.properties);
    if (parsed.success) for (const listener of listeners) listener({ type: 'source-control-activity', directory: parsed.data.directory });
    return;
  }

  if (envelope.type === 'pialo:permission-auto-accept.updated' || envelope.type === 'pialo:permission-auto-accept.left-for-user') {
    const classified = classifyStreamPayload(envelope, undefined);
    if (classified.kind !== 'events') return;
    for (const { event } of classified.events) {
      if (event.type !== 'pialo.permission-auto-accept' && event.type !== 'pialo.permission-left-for-user') continue;
      for (const listener of listeners) listener({ type: 'permission-policy', event });
    }
    return;
  }

  if (envelope.type === 'pialo:session-archived') {
    const classified = classifyStreamPayload(envelope, undefined);
    if (classified.kind !== 'events') return;
    for (const { event } of classified.events) {
      if (event.type !== 'session.patched') continue;
      for (const listener of listeners) listener({ type: 'control-sync', event });
    }
    return;
  }

  if (envelope.type === 'pialo:heartbeat') {
    return;
  }

  if (envelope.type === 'pialo:file-open-request') {
    const parsed = fileOpenRequestSchema.safeParse(envelope.properties);
    if (parsed.success) for (const listener of listeners) listener({ type: 'file-open-request', ...parsed.data });
    return;
  }

  if (envelope.type === 'pialo:source-control-providers-changed') {
    for (const listener of listeners) listener({ type: 'source-control-providers-changed' });
    return;
  }

  if (envelope.type === 'pialo:tracker-providers-changed') {
    for (const listener of listeners) listener({ type: 'tracker-providers-changed' });
    return;
  }

  if (envelope.type === 'pialo:quota-providers-changed') {
    for (const listener of listeners) listener({ type: 'quota-providers-changed' });
    return;
  }

  if (envelope.type === 'pialo:themes-changed') {
    for (const listener of listeners) listener({ type: 'themes-changed' });
    return;
  }

  if (envelope.type === 'pialo:limit-failover') {
    const parsed = limitFailoverSchema.safeParse(envelope.properties);
    if (parsed.success) for (const listener of listeners) listener({ type: 'limit-failover', failover: parsed.data });
    return;
  }

  if (envelope.type === 'pialo:session-drafts-changed') {
    const parsed = sessionDraftsChangedSchema.safeParse(envelope.properties);
    if (parsed.success) for (const listener of listeners) listener({ type: 'session-drafts-changed', ...parsed.data });
    return;
  }

  if (envelope.type === 'pialo:session-folders-changed') {
    const parsed = sessionFoldersChangedSchema.safeParse(envelope.properties);
    if (parsed.success) for (const listener of listeners) listener({ type: 'session-folders-changed', ...parsed.data });
    return;
  }

  if (envelope.type === 'pialo:session-created') {
    const properties = getEventProperties(envelope.properties);
    const sessionId = typeof properties?.sessionId === 'string' ? properties.sessionId : '';
    const directory = typeof properties?.directory === 'string' ? properties.directory : '';
    if (!sessionId || !directory) {
      return;
    }

    const nextEvent: SessionCreatedEvent = {
      type: 'session-created',
      sessionId,
      directory,
      createdAt: typeof properties?.createdAt === 'number' ? properties.createdAt : Date.now(),
      promptDispatched: properties?.promptDispatched === true,
      dispatchedAsCommand: properties?.dispatchedAsCommand === true,
      ...(typeof properties?.projectId === 'string' && properties.projectId.length > 0
        ? { projectId: properties.projectId }
        : {}),
    };
    for (const listener of listeners) {
      listener(nextEvent);
    }
    return;
  }

  if (envelope.type === 'pialo:worktree-changed') {
    const parsed = worktreeChangedPropertiesSchema.safeParse(envelope.properties);
    if (!parsed.success) return;
    const nextEvent: WorktreeChangedEvent = {
      type: 'worktree-changed',
      directories: parsed.data.directories,
      changedAt: parsed.data.at ?? Date.now(),
    };
    for (const listener of listeners) listener(nextEvent);
    return;
  }

  if (envelope.type !== 'pialo:scheduled-task-ran') {
    return;
  }

  const properties = getEventProperties(envelope.properties);
  const projectId = typeof properties?.projectId === 'string' ? properties.projectId : '';
  const taskId = typeof properties?.taskId === 'string' ? properties.taskId : '';
  const ranAt = typeof properties?.ranAt === 'number' ? properties.ranAt : Date.now();
  const rawStatus = properties?.status;
  const status = rawStatus === 'running' || rawStatus === 'sent' || rawStatus === 'error' ? rawStatus : 'success';
  if (!projectId || !taskId) {
    return;
  }

  const nextEvent: ScheduledTaskRanEvent = {
    type: 'scheduled-task-ran',
    projectId,
    taskId,
    ranAt,
    status,
    ...(typeof properties?.sessionId === 'string' && properties.sessionId.length > 0
      ? { sessionId: properties.sessionId }
      : {}),
  };
  for (const listener of listeners) {
    listener(nextEvent);
  }
};

const connect = () => {
  if (typeof window === 'undefined' || listeners.size === 0) {
    return;
  }
  if (streamAbortController || (eventSource && eventSource.readyState !== EventSource.CLOSED)) {
    return;
  }

  cleanupSource();

  if (isRelayModeActive() || (Object.keys(getRuntimeExtraHeadersSync()).length > 0 && isCapacitorApp())) {
    connectFetchStream();
    return;
  }
  if (typeof EventSource !== 'function') return;
  const source = new EventSource(getRuntimeUrlResolver().sse('/api/pialo/events'));
  source.onopen = () => {
    if (eventSource !== source) return;
    resetHeartbeatTimer();
  };
  source.onmessage = (event) => {
    if (eventSource !== source) return;
    resetHeartbeatTimer();
    const envelope = parseEnvelope(event.data);
    if (!envelope) {
      return;
    }
    dispatchFromEnvelope(envelope);
  };

  source.onerror = () => {
    if (eventSource !== source) return;
    cleanupSource();
    scheduleReconnect();
  };

  eventSource = source;
};

const ensureRuntimeChangeSubscription = () => {
  if (runtimeChangeUnsubscribe || typeof window === 'undefined') return;
  runtimeChangeUnsubscribe = subscribeRuntimeEndpointChanged(() => {
    cleanupSource();
    cancelAuthSessionWait();
    reconnectAttempt = 0;
    connect();
  });
};

const cleanupRuntimeChangeSubscription = () => {
  runtimeChangeUnsubscribe?.();
  runtimeChangeUnsubscribe = null;
};

export const subscribePialoEvents = (listener: Listener): (() => void) => {

  listeners.add(listener);
  ensureRuntimeChangeSubscription();
  connect();
  if (readyEvent) {
    const event = readyEvent;
    queueMicrotask(() => {
      if (readyEvent === event && listeners.has(listener)) listener(event);
    });
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      cancelAuthSessionWait();
      reconnectAttempt = 0;
      cleanupSource();
      cleanupRuntimeChangeSubscription();
    }
  };
};
