import path from 'node:path';

import { assignInjectedEnv } from '@pialo/web/server/lib/injected-env.js';

export const builtInSkillsDirFor = ({ packaged, resourcesPath }) => (
  packaged ? path.join(resourcesPath, 'built-in-skills') : undefined
);

const desktopServerEnv = ({
  bindHost,
  lanAccessActive,
  lanAccessBlocked,
  webDistDir,
  builtInSkillsDir,
  uiPassword,
  env = process.env,
}) => ({
  PIALO_HOST: bindHost,
  PIALO_DESKTOP_LAN_ACCESS_ACTIVE: lanAccessActive ? 'true' : 'false',
  PIALO_DESKTOP_LAN_ACCESS_BLOCKED_REASON: lanAccessBlocked ? 'missing-password' : undefined,
  PIALO_DIST_DIR: webDistDir,
  PIALO_BUILTIN_SKILLS_DIR: builtInSkillsDir,
  PIALO_RUNTIME: 'desktop',
  PIALO_DESKTOP_NOTIFY: 'true',
  PIALO_UI_PASSWORD: uiPassword || undefined,
  PIALO_SKIP_API_COMPRESSION: env.PIALO_SKIP_API_COMPRESSION || 'true',
  NO_PROXY: env.NO_PROXY || 'localhost,127.0.0.1',
  no_proxy: env.no_proxy || 'localhost,127.0.0.1',
});

export const assignDesktopServerEnv = (options) => {
  const env = options.env ?? process.env;
  return assignInjectedEnv(env, desktopServerEnv({ ...options, env }));
};
