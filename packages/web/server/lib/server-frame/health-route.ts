import { hasRelayProvenance } from '../relay/provenance.js';
import type { Application, Request } from '../shared/http-contracts.js';
import { isString } from '../shared/object-guards.js';
import type { createTunnelAuth } from '../tunnels/tunnel-auth.js';

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const FORWARDING_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip'];

export const SERVER_COMPATIBILITY = {
  apiVersion: 1,
  minClientApiVersion: 1,
  capabilities: [
    'api.health.v1',
    'api.runtime-url.v1',
    'api.raw-file.v1',
    'realtime.sse.v1',
    'realtime.websocket.global-events.v1',
    'terminal.websocket.v1',
    'api.message-part-shells.v1',
  ],
};

export interface HealthRouteDependencies {
  pialoVersion: string;
  runtimeName: string;
  getHealthSnapshot: () => object;
  getServerId?: () => Promise<string | null>;
  tunnelAuthController?: ReturnType<typeof createTunnelAuth> | null;
}

const normalizeAddress = (address: string | undefined) => (address ?? '').replace(/^::ffff:/i, '');

const isSameHostHealthPeer = (
  req: Pick<Request, 'headers' | 'socket'>,
  tunnelAuthController: ReturnType<typeof createTunnelAuth> | null | undefined,
) => {
  const peer = req.socket?.remoteAddress ?? '';
  if (!peer || LOOPBACK_ADDRESSES.has(peer) || hasRelayProvenance(req)) return false;
  if (FORWARDING_HEADERS.some((name) => Boolean(req.headers[name]))) return false;
  if (tunnelAuthController && tunnelAuthController.classifyRequestScope(req) === 'tunnel') return false;
  const localAddress = req.socket?.localAddress ?? '';
  return Boolean(localAddress) && normalizeAddress(peer) === normalizeAddress(localAddress);
};

export const isLocalHealthRequest = (
  req: Pick<Request, 'headers' | 'socket'>,
  tunnelAuthController: ReturnType<typeof createTunnelAuth> | null | undefined,
) => {
  const peer = req.socket?.remoteAddress ?? '';
  if (!LOOPBACK_ADDRESSES.has(peer)) return false;
  if (hasRelayProvenance(req)) return false;
  if (FORWARDING_HEADERS.some((name) => Boolean(req.headers[name]))) return false;
  if (!tunnelAuthController) return true;
  return tunnelAuthController.classifyRequestScope(req) === 'local';
};

export const registerHealthRoute = (app: Application, dependencies: HealthRouteDependencies) => {
  const {
    pialoVersion,
    runtimeName,
    getHealthSnapshot,
    getServerId = async () => null,
    tunnelAuthController = null,
  } = dependencies;

  app.get('/health', async (req, res) => {
    const serverId = await getServerId().catch(() => null);
    const identity = serverId ? { serverId } : {};
    const snapshot = isLocalHealthRequest(req, tunnelAuthController)
      ? getHealthSnapshot()
      : isSameHostHealthPeer(req, tunnelAuthController)
        ? (() => {
          const raw = getHealthSnapshot();
          return 'containerInstanceId' in raw && isString(raw.containerInstanceId) && raw.containerInstanceId
            ? { containerInstanceId: raw.containerInstanceId }
            : {};
        })()
        : {};
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      pialoVersion,
      runtime: runtimeName,
      compatibility: SERVER_COMPATIBILITY,
      ...identity,
      ...snapshot,
    });
  });
};
