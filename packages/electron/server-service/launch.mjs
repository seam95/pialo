import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const PREFIX = 'PIALO_SERVICE_';
const envSnapshotSchema = z.record(z.string(), z.string());
const DEFAULT_LEASE_GRACE_MS = 10_000;

export const launchKeyFor = (settingsPath, config) => crypto.createHash('sha256')
  .update(JSON.stringify([path.resolve(settingsPath), config.bindHost, config.uiPassword ?? '', config.lanActive]))
  .digest('hex').slice(0, 16);

const writeEnvSnapshot = (runDir, snapshot) => {
  if (!snapshot) return '';
  const file = path.join(runDir, `shell-env-${crypto.randomBytes(8).toString('hex')}.json`);
  fs.writeFileSync(file, JSON.stringify(snapshot), { mode: 0o600 });
  return file;
};

const takeEnvSnapshot = (file) => {
  if (!file) return null;
  try {
    const parsed = envSnapshotSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  } finally {
    fs.rmSync(file, { force: true });
  }
};

export const buildServiceLaunchEnv = (baseEnv, launch, runDir) => ({
  ...baseEnv,
  ELECTRON_RUN_AS_NODE: '1',
  [`${PREFIX}USER_DATA`]: launch.userDataDir,
  [`${PREFIX}SETTINGS_PATH`]: launch.settingsPath,
  [`${PREFIX}APP_VERSION`]: launch.appVersion,
  [`${PREFIX}BUILD_ID`]: launch.buildId,
  [`${PREFIX}PACKAGED`]: launch.packaged ? '1' : '0',
  [`${PREFIX}RESOURCES_PATH`]: launch.resourcesPath || '',
  [`${PREFIX}WEB_DIST_DIR`]: launch.webDistDir || '',
  [`${PREFIX}BUILTIN_SKILLS_DIR`]: launch.builtInSkillsDir || '',
  [`${PREFIX}LOGIN_SHELL_ENV`]: runDir ? writeEnvSnapshot(runDir, launch.loginShellEnv) : '',
  [`${PREFIX}KEEP_RUNNING`]: launch.keepRunning ? '1' : '0',
  [`${PREFIX}LEASE_GRACE_MS`]: String(launch.leaseGraceMs ?? DEFAULT_LEASE_GRACE_MS),
});

export const readServiceLaunch = (env) => {
  const read = (name) => {
    const value = env[`${PREFIX}${name}`] ?? '';
    delete env[`${PREFIX}${name}`];
    return value;
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = {
    userDataDir: read('USER_DATA'),
    settingsPath: read('SETTINGS_PATH'),
    appVersion: read('APP_VERSION'),
    buildId: read('BUILD_ID'),
    packaged: read('PACKAGED') === '1',
    resourcesPath: read('RESOURCES_PATH'),
    webDistDir: read('WEB_DIST_DIR'),
    builtInSkillsDir: read('BUILTIN_SKILLS_DIR'),
    loginShellEnv: takeEnvSnapshot(read('LOGIN_SHELL_ENV')),
    keepRunning: read('KEEP_RUNNING') === '1',
    leaseGraceMs: Number(read('LEASE_GRACE_MS')) || DEFAULT_LEASE_GRACE_MS,
  };
  if (!launch.userDataDir || !launch.settingsPath) {
    throw new Error('The Pialo server was started without its launch settings');
  }
  return launch;
};
