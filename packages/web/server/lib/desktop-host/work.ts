import type { SessionStateRecord } from '@pialo/contracts';

import { hasRelayProvenance } from '../relay/provenance.js';
import { isLoopbackBindHost } from '../security/bind-host.js';
import type { Application, Request, Response } from '../shared/http-contracts.js';

type WorkListener = (working: boolean) => void;

const WORK_STREAM_HEARTBEAT_MS = 5_000;
const WORK_STREAM_HEARTBEAT = Buffer.from([3]);

export type UpdateIdleReason =
  | 'running-session'
  | 'background-work'
  | 'pending-input'
  | 'scheduled-task'
  | 'relay-client'
  | 'relay-unreachable'
  | 'active-tunnel';

export interface UpdateIdleStatus {
  state: 'idle' | 'busy';
  reasons: UpdateIdleReason[];
}

export const hasActivePiSessionWork = (records: Iterable<SessionStateRecord>): boolean => {
  for (const record of records) {
    if (record.state.backgroundWork === true) return true;
    if (record.state.execution === 'running' && record.state.needsInput === null) return true;
  }
  return false;
};

export const computeUpdateIdleStatus = ({
  sessions,
  hasRunningScheduledTasks,
  connectedRelayClients,
  hasActiveTunnel = false,
}: {
  sessions: Iterable<SessionStateRecord>;
  hasRunningScheduledTasks: boolean;
  connectedRelayClients: number | null;
  hasActiveTunnel?: boolean;
}): UpdateIdleStatus => {
  const reasons = new Set<UpdateIdleReason>();
  for (const record of sessions) {
    if (record.state.execution === 'running') reasons.add('running-session');
    if (record.state.backgroundWork === true) reasons.add('background-work');
    if (record.state.needsInput !== null) reasons.add('pending-input');
  }
  if (hasRunningScheduledTasks) reasons.add('scheduled-task');
  if (connectedRelayClients === null) reasons.add('relay-unreachable');
  else if (connectedRelayClients > 0) reasons.add('relay-client');
  if (hasActiveTunnel) reasons.add('active-tunnel');
  return {
    state: reasons.size > 0 ? 'busy' : 'idle',
    reasons: [...reasons],
  };
};

export function createDesktopWork({
  hasRunningSession,
  hasRunningScheduledTasks,
  hasActiveTunnel = () => false,
  readSessions = () => [],
  readConnectedRelayClients = async () => 0,
}: {
  hasRunningSession: () => boolean;
  hasRunningScheduledTasks: () => boolean;
  hasActiveTunnel?: () => boolean;
  readSessions?: () => Iterable<SessionStateRecord>;
  readConnectedRelayClients?: () => Promise<number>;
}) {
  const listeners = new Set<WorkListener>();
  let last: boolean | null = null;
  const current = (): boolean => hasRunningSession() || hasRunningScheduledTasks();
  const getUpdateIdleStatus = async (): Promise<UpdateIdleStatus> => {
    const connectedRelayClients = await readConnectedRelayClients().catch(() => null);
    return computeUpdateIdleStatus({
      sessions: readSessions(),
      hasRunningScheduledTasks: hasRunningScheduledTasks(),
      connectedRelayClients,
      hasActiveTunnel: hasActiveTunnel(),
    });
  };
  const changed = (): void => {
    if (listeners.size === 0) return;
    const next = current();
    if (next === last) return;
    last = next;
    for (const listener of listeners) listener(next);
  };
  const subscribe = (listener: WorkListener): (() => void) => {
    if (listeners.size === 0) last = current();
    listeners.add(listener);
    listener(last ?? current());
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) last = null;
    };
  };
  const registerRoute = (
    app: Application,
    {
      hasDesktopRuntimeConfig,
      isAuthorized,
    }: {
      hasDesktopRuntimeConfig: boolean;
      isAuthorized: (req: Request, res: Response) => Promise<boolean> | boolean;
    },
  ): void => {
    if (!hasDesktopRuntimeConfig && process.env.PIALO_ELECTRON_DEV !== '1') return;
    app.get('/api/desktop/work', async (req, res) => {
      const remoteAddress = req.socket.remoteAddress ?? '';
      const authorized = isLoopbackBindHost(remoteAddress)
        && !hasRelayProvenance(req)
        && await Promise.resolve().then(() => isAuthorized(req, res)).catch(() => false);
      if (!authorized) return res.sendStatus(403);
      if (res.destroyed) return;
      res.set({ 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store, no-transform' });
      res.flushHeaders?.();
      const unsubscribe = subscribe((working) => {
        if (!res.destroyed) res.write(Buffer.from([Number(working)]));
      });
      const heartbeat = setInterval(() => {
        if (!res.destroyed) res.write(WORK_STREAM_HEARTBEAT);
      }, WORK_STREAM_HEARTBEAT_MS);
      heartbeat.unref?.();
      res.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    });
  };
  return { subscribe, changed, registerRoute, getUpdateIdleStatus };
}
