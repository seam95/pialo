import net from 'node:net';
import { assignDesktopServerEnv } from './desktop-server-env.mjs';

export const DEFAULT_DESKTOP_PORT = 57223;
export const LOOPBACK_BIND_HOST = '127.0.0.1';
export const LAN_BIND_HOST = '0.0.0.0';

const isPortFree = (port, host) => new Promise((resolve) => {
  const probe = net.createServer();
  probe.unref?.();
  probe.once('error', () => resolve(false));
  probe.listen({ port, host }, () => {
    probe.close(() => resolve(true));
  });
});

const pickUnusedPort = (host) => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.unref?.();
  probe.once('error', reject);
  probe.listen({ port: 0, host }, () => {
    const address = probe.address();
    const port = address && typeof address === 'object' ? address.port : 0;
    probe.close(() => resolve(port));
  });
});

export const resolveLocalServerConfig = (settingsRoot = {}) => {
  const storedPort = Number.isFinite(settingsRoot?.desktopLocalPort) && settingsRoot.desktopLocalPort > 0
    ? settingsRoot.desktopLocalPort
    : null;
  const lanRequested = settingsRoot?.desktopLanAccessEnabled === true;
  const uiPassword = typeof settingsRoot?.desktopUiPassword === 'string'
    ? settingsRoot.desktopUiPassword.trim()
    : '';
  const lanBlockedReason = lanRequested && !uiPassword ? 'missing-password' : null;
  const lanActive = lanRequested && lanBlockedReason === null;
  const bindHost = lanActive ? LAN_BIND_HOST : LOOPBACK_BIND_HOST;
  return {
    storedPort,
    lanRequested,
    uiPassword: uiPassword || null,
    lanBlockedReason,
    lanActive,
    bindHost,
  };
};

export const chooseLocalServerPort = async (storedPort, bindHost = LOOPBACK_BIND_HOST) => {
  const candidates = [storedPort, DEFAULT_DESKTOP_PORT].filter((value) => Number.isFinite(value) && value > 0);
  for (const candidate of candidates) {
    if (await isPortFree(candidate, bindHost)) {
      return candidate;
    }
  }
  return pickUnusedPort(bindHost);
};

export const lanBlockedWarning = (reason) => {
  if (reason === 'missing-password') {
    return '[desktop] LAN access was requested without a desktop UI password; starting on loopback only.';
  }
  return null;
};

export const applyLocalServerEnv = (env, config, { webDistDir, builtInSkillsDir }) => {
  if (!config.lanBlockedReason) {
    delete env.PIALO_DESKTOP_LAN_ACCESS_BLOCKED_REASON;
  }
  if (!config.uiPassword) {
    delete env.PIALO_UI_PASSWORD;
  }
  return assignDesktopServerEnv({
    bindHost: config.bindHost,
    lanAccessActive: config.lanActive,
    lanAccessBlocked: Boolean(config.lanBlockedReason),
    webDistDir,
    builtInSkillsDir,
    uiPassword: config.uiPassword || '',
    env,
  });
};
