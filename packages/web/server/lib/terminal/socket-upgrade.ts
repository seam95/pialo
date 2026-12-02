import type { IncomingMessage } from 'node:http';
import {
  bindTunnelSocketLifetime,
  type TunnelSocketLifetime,
} from '../security/tunnel-socket-lifetime.js';
import type { WsUpgradeAuthScope, WsUpgradeTunnelAuth } from '../security/ws-upgrade-auth.js';

interface BindableSocket {
  once?: (event: 'close', listener: () => void) => void;
}

export type TerminalSocketLifetime = TunnelSocketLifetime;

export const bindTerminalSocketLifetime = ({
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
}): TerminalSocketLifetime => bindTunnelSocketLifetime({
  req,
  socket,
  tunnelAuthController,
  authorizedScope,
  close,
});
