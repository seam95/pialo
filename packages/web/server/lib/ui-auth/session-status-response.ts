import type { Response } from '../shared/http-contracts.js';

export interface SessionStatusBody {
  authenticated: boolean;
  disabled?: boolean;
  scope?: 'client' | 'tunnel';
  locked?: boolean;
  clientAuthRequired?: boolean;
  tunnelLocked?: boolean;
}

export const sendSessionStatus = (res: Response, statusCode: number, body: SessionStatusBody): void => {
  const payload = JSON.stringify(body);
  res.status(statusCode);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', String(Buffer.byteLength(payload)));
  res.end(payload);
};

export interface PasswordlessSessionStatusDeps<Req> {
  requireClientAuth: boolean;
  isRelayed: (req: Req) => boolean;
  authenticateClientRequest: (req: Req) => Promise<object | null>;
}

export interface PasswordSessionStatusDeps<Req> {
  hasBearer: (req: Req) => boolean;
  authenticateClientRequest: (req: Req, options?: { allowUrlToken?: boolean }) => Promise<object | null>;
  isSessionValid: (token: string | null) => Promise<boolean>;
  getTokenFromRequest: (req: Req) => string | null;
  isRelayed: (req: Req) => boolean;
  clearSessionCookie: (req: Req, res: Response) => void;
}

export const respondPasswordlessSessionStatus = async <Req>(
  req: Req,
  res: Response,
  deps: PasswordlessSessionStatusDeps<Req>,
): Promise<void> => {
  if (deps.requireClientAuth || deps.isRelayed(req)) {
    const clientAuth = await deps.authenticateClientRequest(req);
    sendSessionStatus(
      res,
      clientAuth ? 200 : 401,
      clientAuth
        ? { authenticated: true, disabled: true, scope: 'client' }
        : { authenticated: false, locked: true, clientAuthRequired: true },
    );
    return;
  }
  sendSessionStatus(res, 200, { authenticated: true, disabled: true });
};

export const respondPasswordSessionStatus = async <Req>(
  req: Req,
  res: Response,
  deps: PasswordSessionStatusDeps<Req>,
): Promise<void> => {
  if (deps.hasBearer(req)) {
    const clientAuth = await deps.authenticateClientRequest(req, { allowUrlToken: false });
    sendSessionStatus(
      res,
      clientAuth ? 200 : 401,
      clientAuth ? { authenticated: true, scope: 'client' } : { authenticated: false, locked: true },
    );
    return;
  }
  if (!deps.isRelayed(req) && await deps.isSessionValid(deps.getTokenFromRequest(req))) {
    sendSessionStatus(res, 200, { authenticated: true });
    return;
  }
  if (await deps.authenticateClientRequest(req)) {
    sendSessionStatus(res, 200, { authenticated: true, scope: 'client' });
    return;
  }
  deps.clearSessionCookie(req, res);
  sendSessionStatus(res, 401, { authenticated: false, locked: true });
};
