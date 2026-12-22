import { describe, expect, it } from 'vitest';

import { INJECTED_ENV_KEY } from '../../server/lib/injected-env.js';
import { captureLaunchEnv, readLaunchEnv, restoreLaunchEnv, withRestoredLaunchEnv } from './cli-launch-env.js';

describe('launch settings an instance keeps across restart and update', () => {
  it('keeps Pialo and Node launch settings and never a secret', () => {
    expect(captureLaunchEnv({
      PIALO_NODE_BINARY: '/opt/node22/bin/node',
      PIALO_DATA_DIR: '/var/lib/pialo',
      PIALO_UI_PASSWORD_FILE: '/run/secrets/ui-password',
      NODE_OPTIONS: '--max-old-space-size=4096',
      PIALO_UI_PASSWORD: 'hunter2',
      PIALO_AGENT_TOOL_TOKEN: 'token',
      OPENAI_API_KEY: 'sk-secret',
      PATH: '/usr/bin',
    })).toEqual({
      PIALO_NODE_BINARY: '/opt/node22/bin/node',
      PIALO_DATA_DIR: '/var/lib/pialo',
      PIALO_UI_PASSWORD_FILE: '/run/secrets/ui-password',
      NODE_OPTIONS: '--max-old-space-size=4096',
    });
  });

  it('restores exactly the launch settings, leaving secrets, other variables and injected ones alone', () => {
    const env = {
      PIALO_DATA_DIR: '/shell/data',
      NODE_BINARY: '/from/this/shell/node',
      PIALO_HOST: '127.0.0.1',
      [INJECTED_ENV_KEY]: 'PIALO_HOST',
      PIALO_UI_PASSWORD: 'kept',
      PATH: '/usr/bin',
    };
    restoreLaunchEnv(env, { PIALO_NODE_BINARY: '/opt/node22/bin/node' });
    expect(env).toEqual({
      PIALO_NODE_BINARY: '/opt/node22/bin/node',
      PIALO_HOST: '127.0.0.1',
      [INJECTED_ENV_KEY]: 'PIALO_HOST',
      PIALO_UI_PASSWORD: 'kept',
      PATH: '/usr/bin',
    });
  });

  it('reads launch settings back from an instance file and ignores one it did not write', () => {
    expect(readLaunchEnv(undefined)).toBeUndefined();
    expect(readLaunchEnv(['x'])).toBeUndefined();
    expect(readLaunchEnv({ PIALO_PORT: 3100 })).toBeUndefined();
    expect(readLaunchEnv({ PIALO_NODE_BINARY: '/n', PATH: '/p', PIALO_UI_PASSWORD: 'x' })).toEqual({ PIALO_NODE_BINARY: '/n' });
  });

  it('scopes restored launch settings to one serve call and restores the caller env even on failure', async () => {
    const env = { PIALO_DATA_DIR: '/caller/data', PATH: '/usr/bin' };
    await expect(withRestoredLaunchEnv(env, { PIALO_NODE_BINARY: '/opt/node22/bin/node' }, async () => {
      expect(env).toEqual({ PIALO_NODE_BINARY: '/opt/node22/bin/node', PATH: '/usr/bin' });
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect(env).toEqual({ PIALO_DATA_DIR: '/caller/data', PATH: '/usr/bin' });
  });
});
