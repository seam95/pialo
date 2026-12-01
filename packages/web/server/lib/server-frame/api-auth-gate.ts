import { clientStreamAuth } from '../client-auth/event-stream-auth.js';
import { hasRelayProvenance } from '../relay/provenance.js';
import type { Request, RequestHandler } from '../shared/http-contracts.js';
import type { createRemoteClientAuthRuntime } from '../client-auth/remote-clients.js';
import type { createTunnelAuth } from '../tunnels/tunnel-auth.js';
import type { createUiAuth } from '../ui-auth/ui-auth.js';

export interface ApiAuthGateDependencies {
  tunnelAuthController: ReturnType<typeof createTunnelAuth>;
  uiAuthController: ReturnType<typeof createUiAuth>;
  remoteClientAuthRuntime: ReturnType<typeof createRemoteClientAuthRuntime>;
}

export const requestPathname = (req: Pick<Request, 'originalUrl' | 'url'>) => {
  const url = req.originalUrl || req.url || '';
  const query = url.indexOf('?');
  return query === -1 ? url : url.slice(0, query);
};

const isMcpOauthCallback = (req: Pick<Request, 'method'>, pathname: string) => (
  req.method === 'GET'
  && /^\/api\/mcp\/oauth\/[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?\/callback$/.test(pathname)
);

const isFilePreviewRead = (req: Pick<Request, 'method'>, pathname: string) => (
  req.method === 'GET'
  && /^\/api\/fs\/preview\/[^/]+\/.+$/.test(pathname)
);

export const createApiAuthGate = ({
  tunnelAuthController,
  uiAuthController,
  remoteClientAuthRuntime,
}: ApiAuthGateDependencies): RequestHandler => {
  const requireUiApiAuth = clientStreamAuth(uiAuthController, remoteClientAuthRuntime);
  return async (req, res, next) => {
    const pathname = requestPathname(req);
    if (!hasRelayProvenance(req) && (isMcpOauthCallback(req, pathname) || isFilePreviewRead(req, pathname))) {
      return next();
    }
    const requestScope = tunnelAuthController.classifyRequestScope(req);
    if (requestScope === 'tunnel' || requestScope === 'unknown-public') {
      return tunnelAuthController.requireTunnelSession(req, res, next);
    }
    return requireUiApiAuth(req, res, next);
  };
};
