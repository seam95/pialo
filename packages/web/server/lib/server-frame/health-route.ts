import { hasRelayProvenance } from '../relay/provenance.js';
import type { Application, Request } from '../shared/http-contracts.js';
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
    const snapshot = isLocalHealthRequest(req, tunnelAuthController) ? getHealthSnapshot() : {};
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
