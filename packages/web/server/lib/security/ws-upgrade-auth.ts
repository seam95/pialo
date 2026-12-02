import type { IncomingMessage } from 'node:http';

import { hasRelayProvenance } from '../relay/provenance.js';

import type { createTunnelAuth } from '../tunnels/tunnel-auth.js';
import {
  isOpaqueOriginRequest,
  isPasswordlessSocketOriginAllowed,
  type RequestOriginChecker,
  type SecurityRequest,
} from './request-security.js';

export type WsUpgradeTunnelAuth = Pick<
  ReturnType<typeof createTunnelAuth>,
  'classifyRequestScope' | 'getTunnelSessionFromRequest'
> & Partial<Pick<ReturnType<typeof createTunnelAuth>, 'getActiveTunnelOrigin' | 'bindTunnelSession'>>;

export interface WsUpgradeUiAuth {
  enabled: boolean;
  ensureSessionToken: (
    req: IncomingMessage,
    res: null,
  ) => string | null | Promise<string | null>;
}

export interface WsUpgradeAuthDependencies {
  tunnelAuthController?: WsUpgradeTunnelAuth | null;
  uiAuthController?: WsUpgradeUiAuth | null;
  isRequestOriginAllowed: RequestOriginChecker;
}

export type WsUpgradeAuthScope = 'tunnel' | 'credential' | 'local';

export type WsUpgradeAuthorization =
  | { ok: true; interactive: boolean; scope: WsUpgradeAuthScope }
  | { ok: false; statusCode: 401 | 403; reason: string };

const isStringValue = (value: unknown): value is string => typeof value === 'string';

const denied = (statusCode: 401 | 403, reason: string): WsUpgradeAuthorization => ({
  ok: false,
  statusCode,
  reason,
});

export const authorizeWsUpgrade = async (
  req: IncomingMessage,
  dependencies: WsUpgradeAuthDependencies,
): Promise<WsUpgradeAuthorization> => {
  if (isOpaqueOriginRequest(req)) return denied(403, 'Invalid origin');

  const securityRequest: SecurityRequest = req;
  const tunnelAuthController = dependencies.tunnelAuthController ?? null;
  const scope = tunnelAuthController
    ? tunnelAuthController.classifyRequestScope(req)
    : 'local';

  if (scope === 'tunnel' || scope === 'unknown-public') {
    if (!tunnelAuthController?.getTunnelSessionFromRequest(req)) {
      return denied(401, 'Tunnel authentication required');
    }
    const tunnelOrigin = tunnelAuthController.getActiveTunnelOrigin?.();
    const originHeader = isStringValue(req.headers.origin) ? req.headers.origin.trim() : '';
    if (tunnelOrigin && originHeader && (() => {
      try {
        return new URL(originHeader).origin !== tunnelOrigin;
      } catch {
        return true;
      }
    })()) {
      return denied(403, 'Invalid origin');
    }
    if (!await dependencies.isRequestOriginAllowed(securityRequest)) {
      return denied(403, 'Invalid origin');
    }
    return { ok: true, interactive: true, scope: 'tunnel' };
  }

  if (dependencies.uiAuthController?.enabled || hasRelayProvenance(req)) {
    const token = await dependencies.uiAuthController?.ensureSessionToken(req, null);
    if (!token) return denied(401, 'UI authentication required');
    if (!await dependencies.isRequestOriginAllowed(securityRequest)) {
      return denied(403, 'Invalid origin');
    }
    return { ok: true, interactive: true, scope: 'credential' };
  }

  if (!await isPasswordlessSocketOriginAllowed(securityRequest, dependencies.isRequestOriginAllowed)) {
    return denied(403, 'Invalid origin');
  }
  return { ok: true, interactive: Boolean(String(req.headers.origin ?? '').trim()), scope: 'local' };
};
