import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

import { bindTerminalSocketLifetime } from './socket-upgrade.js';

describe('terminal socket tunnel lifetime', () => {
  it('closes the socket when its tunnel session is invalidated and unbinds on close', () => {
    const socket = new EventEmitter();
    let invalidate;
    const unbind = vi.fn();
    const bind = vi.fn((_req, onInvalidate) => {
      invalidate = onInvalidate;
      return unbind;
    });
    const close = vi.fn();

    bindTerminalSocketLifetime({
      req: { headers: {} },
      socket,
      tunnelAuthController: { classifyRequestScope: () => 'tunnel', getTunnelSessionFromRequest: () => ({}), bindTunnelSession: bind },
      close,
    });

    expect(bind).toHaveBeenCalledTimes(1);
    invalidate();
    expect(close).toHaveBeenCalledTimes(1);

    socket.emit('close');
    expect(unbind).toHaveBeenCalledTimes(1);
  });

  it('does nothing for a request without a tunnel session', () => {
    const close = vi.fn();
    const unbind = bindTerminalSocketLifetime({
      req: { headers: {} },
      socket: new EventEmitter(),
      tunnelAuthController: { classifyRequestScope: () => 'local', getTunnelSessionFromRequest: () => null },
      close,
    });

    expect(unbind()).toBeUndefined();
    expect(close).not.toHaveBeenCalled();
  });
});
