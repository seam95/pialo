import { afterEach, describe, expect, it } from 'vitest';

import { EXIT_CODE } from './cli-errors.js';
import { assertAuthenticatedNetworkExposure, resolveTunnelAutoStartPassword } from './cli-network.js';

describe('assertAuthenticatedNetworkExposure', () => {
  const originalPassword = process.env.PIALO_UI_PASSWORD;
  const originalPasswordFile = process.env.PIALO_UI_PASSWORD_FILE;
  const originalAllowLan = process.env.PIALO_ALLOW_UNAUTHENTICATED_LAN;

  afterEach(() => {
    if (originalPassword === undefined) delete process.env.PIALO_UI_PASSWORD;
    else process.env.PIALO_UI_PASSWORD = originalPassword;
    if (originalPasswordFile === undefined) delete process.env.PIALO_UI_PASSWORD_FILE;
    else process.env.PIALO_UI_PASSWORD_FILE = originalPasswordFile;
    if (originalAllowLan === undefined) delete process.env.PIALO_ALLOW_UNAUTHENTICATED_LAN;
    else process.env.PIALO_ALLOW_UNAUTHENTICATED_LAN = originalAllowLan;
  });

  it('rejects explicit blank PIALO_UI_PASSWORD even when PIALO_ALLOW_UNAUTHENTICATED_LAN is true', () => {
    process.env.PIALO_ALLOW_UNAUTHENTICATED_LAN = 'true';
    process.env.PIALO_UI_PASSWORD = '';
    expect(() => assertAuthenticatedNetworkExposure({ host: '0.0.0.0', uiPassword: undefined })).toThrow(/blank/);
    try {
      assertAuthenticatedNetworkExposure({ host: '0.0.0.0', uiPassword: '' });
    } catch (error) {
      expect(error.exitCode).toBe(EXIT_CODE.AUTH_CONFIG_ERROR);
    }
  });

  it('defers LAN password enforcement to server startup when PIALO_UI_PASSWORD_FILE is set', () => {
    delete process.env.PIALO_UI_PASSWORD;
    delete process.env.PIALO_ALLOW_UNAUTHENTICATED_LAN;
    process.env.PIALO_UI_PASSWORD_FILE = '/run/secrets/pialo_ui_password';
    expect(() => assertAuthenticatedNetworkExposure({ host: '0.0.0.0', uiPassword: undefined })).not.toThrow();
    process.env.PIALO_UI_PASSWORD = '';
    expect(() => assertAuthenticatedNetworkExposure({ host: '0.0.0.0', uiPassword: '' })).not.toThrow();
    expect(() => resolveTunnelAutoStartPassword(false)).toThrow(/PIALO_UI_PASSWORD_FILE/);
  });

  it('generates a tunnel auto-start password only when no password or password file is configured', () => {
    delete process.env.PIALO_UI_PASSWORD_FILE;
    expect(resolveTunnelAutoStartPassword(true)).toBeNull();
    expect(typeof resolveTunnelAutoStartPassword(false)).toBe('string');
  });
});
