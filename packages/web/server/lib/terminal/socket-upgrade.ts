import type { IncomingMessage } from 'node:http';
import type { WsUpgradeTunnelAuth } from '../security/ws-upgrade-auth.js';

interface BindableSocket {
  once?: (event: 'close', listener: () => void) => void;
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
}) => {
  const bind = tunnelAuthController?.bindTunnelSession;
  if (!bind) return () => {};
  const unbind = bind(req, close);
  if (!unbind) return () => {};
  socket.once?.('close', unbind);
  return unbind;
};
