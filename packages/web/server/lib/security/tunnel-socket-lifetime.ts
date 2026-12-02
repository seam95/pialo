import type { IncomingMessage } from 'node:http';
import type { WsUpgradeAuthScope, WsUpgradeTunnelAuth } from './ws-upgrade-auth.js';

interface BindableSocket {
  once?: (event: 'close', listener: () => void) => void;
}

export interface TunnelSocketLifetime {
  accepted: boolean;
  unbind: () => void;
}

export const bindTunnelSocketLifetime = ({
  req,
  socket,
  tunnelAuthController,
  authorizedScope,
  close,
}: {
  req: IncomingMessage;
  socket: BindableSocket;
  tunnelAuthController?: WsUpgradeTunnelAuth | null | undefined;
  authorizedScope?: WsUpgradeAuthScope | undefined;
  close: () => void;
}): TunnelSocketLifetime => {
  const currentScope = tunnelAuthController?.classifyRequestScope?.(req);
  const tunnelScoped =
    authorizedScope === 'tunnel' || currentScope === 'tunnel' || currentScope === 'unknown-public';
  if (!tunnelScoped) {
    return { accepted: true, unbind: () => {} };
  }
  const bind = tunnelAuthController?.bindTunnelSession;
  if (!bind) {
    close();
    return { accepted: false, unbind: () => {} };
  }
  const unbind = bind(req, close);
  if (!unbind) {
    close();
    return { accepted: false, unbind: () => {} };
  }
  socket.once?.('close', unbind);
  return { accepted: true, unbind };
};
