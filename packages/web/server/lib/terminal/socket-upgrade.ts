import type { IncomingMessage } from 'node:http';
import type { WsUpgradeTunnelAuth } from '../security/ws-upgrade-auth.js';

interface BindableSocket {
  once?: (event: 'close', listener: () => void) => void;
}

export interface TerminalSocketLifetime {
  accepted: boolean;
  unbind: () => void;
}

export const bindTerminalSocketLifetime = ({
  req,
  socket,
  tunnelAuthController,
  close,
}: {
  req: IncomingMessage;
  socket: BindableSocket;
  tunnelAuthController?: WsUpgradeTunnelAuth | null;
  close: () => void;
}): TerminalSocketLifetime => {
  const scope = tunnelAuthController?.classifyRequestScope?.(req);
  const tunnelScoped = scope === 'tunnel' || scope === 'unknown-public';
  const bind = tunnelAuthController?.bindTunnelSession;
  if (!bind) {
    if (tunnelScoped) {
      close();
      return { accepted: false, unbind: () => {} };
    }
    return { accepted: true, unbind: () => {} };
  }
  const unbind = bind(req, close);
  if (!unbind) {
    if (tunnelScoped) {
      close();
      return { accepted: false, unbind: () => {} };
    }
    return { accepted: true, unbind: () => {} };
  }
  socket.once?.('close', unbind);
  return { accepted: true, unbind };
};
