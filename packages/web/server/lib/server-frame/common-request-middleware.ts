import { allowsLocalDevOrigins, resolveClientCorsHeaders } from '../security/request-security.js';
import { isString } from '../shared/object-guards.js';
import { getBearerTokenFromRequest } from '../ui-auth/ui-auth.js';
import type { Application, ExpressFactory, Request, RequestHandler } from '../shared/http-contracts.js';
import type { createRemoteClientAuthRuntime } from '../client-auth/remote-clients.js';

export type BearerTokenAuthenticator = ReturnType<typeof createRemoteClientAuthRuntime>['authenticateBearerToken'];

export interface CommonRequestDependencies {
  express: ExpressFactory;
  verboseRequestLogs?: boolean;
  authenticateBearerToken?: BearerTokenAuthenticator;
  allowLocalDevOrigins?: boolean;
}

const firstHeader = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

const allowsBrowserWrite = (req: Request, allowLocalDev: boolean): boolean => {
  const originHeader = firstHeader(req.headers.origin);
  const origin = isString(originHeader) ? originHeader.trim() : undefined;
  const normalizedReq = origin !== undefined ? { headers: { ...req.headers, origin } } : req;
  if (resolveClientCorsHeaders(normalizedReq, { allowLocalDevOrigins: allowLocalDev })) return true;
  const fetchSite = req.headers['sec-fetch-site'];
  const fetchSiteValues: string[] = Array.isArray(fetchSite) ? fetchSite : fetchSite !== undefined ? [fetchSite] : [];
  if (fetchSiteValues.some((entry) => entry.split(',').some((part) => part.trim().toLowerCase() === 'cross-site'))) {
    return false;
  }
  if (origin === undefined) return true;
  const forwarded = firstHeader(req.headers['x-forwarded-host']);
  const host = forwarded?.split(',')[0]?.trim() || firstHeader(req.headers.host);
  if (!host) return false;
  const authority = host.toLowerCase();
  const normalizedOrigin = origin.toLowerCase();
  return normalizedOrigin === `https://${authority}` || normalizedOrigin === `http://${authority}`;
};

const createCrossOriginWriteGuard = ({
  authenticateBearerToken,
  allowLocalDevOrigins = allowsLocalDevOrigins(process.env),
}: {
  authenticateBearerToken?: BearerTokenAuthenticator | undefined;
  allowLocalDevOrigins?: boolean | undefined;
}): RequestHandler => async (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS' || allowsBrowserWrite(req, allowLocalDevOrigins)) {
    return next();
  }
  const token = getBearerTokenFromRequest(req);
  if (token && (await authenticateBearerToken?.(token, req))?.ok) return next();
  return res.status(403).json({ error: 'Cross-origin request denied' });
};

export const registerCommonRequestMiddleware = (app: Application, dependencies: CommonRequestDependencies) => {
  const { express, verboseRequestLogs = false, authenticateBearerToken, allowLocalDevOrigins } = dependencies;
  app.use(createCrossOriginWriteGuard({ authenticateBearerToken, allowLocalDevOrigins }));

  app.use((req, res, next) => {
    if (req.path === '/api/config/themes' || req.path.startsWith('/api/config/themes/')) {
      express.json({ limit: '1mb' })(req, res, next);
    } else if (req.path.startsWith('/api/behavior')) {
      const contentLength = parseInt(req.headers['content-length'] || '0', 10);
      if (contentLength > 8 * 1024 * 1024) {
        return res.status(413).json({ error: 'Content exceeds maximum size of 8388608 bytes' });
      }
      express.json({ limit: '8mb' })(req, res, next);
    } else if (
      req.path.startsWith('/api/config/settings') ||
      req.path.startsWith('/api/projects') ||
      req.path.startsWith('/api/fs') ||
      req.path.startsWith('/api/git') ||
      req.path.startsWith('/api/terminal') ||
      req.path === '/api/pialo/directory' ||
      req.path.startsWith('/api/push') ||
      req.path.startsWith('/api/notifications') ||
      req.path.startsWith('/api/session-folders') ||
      req.path.startsWith('/api/text') ||
      req.path.startsWith('/api/voice') ||
      req.path.startsWith('/api/environment') ||
      req.path.startsWith('/api/tts') ||
      req.path.startsWith('/api/pialo/tunnel')
    ) {
      express.json({ limit: '50mb' })(req, res, next);
    } else if (req.path.startsWith('/api')) {
      next();
    } else {
      express.json({ limit: '50mb' })(req, res, next);
    }
  });

  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  app.use((req, _res, next) => {
    if (verboseRequestLogs) {
      console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
    }
    next();
  });
};
