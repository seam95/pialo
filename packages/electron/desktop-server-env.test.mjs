import { expect, test } from 'bun:test';
import path from 'node:path';

import { assignDesktopServerEnv, builtInSkillsDirFor } from './desktop-server-env.mjs';

const resourcesPath = path.join('/Applications', 'Pialo.app', 'Contents', 'Resources');

test('packaged builds read the built-in skills from the resources folder', () => {
  expect(builtInSkillsDirFor({ packaged: true, resourcesPath }))
    .toBe(path.join(resourcesPath, 'built-in-skills'));
});

test('development leaves the skill folder unset so the server uses its source tree', () => {
  expect(builtInSkillsDirFor({ packaged: false, resourcesPath })).toBeUndefined();
});

test('the injected server environment carries the skill folder only when packaged', () => {
  const packaged = {};
  assignDesktopServerEnv({
    bindHost: '127.0.0.1',
    lanAccessActive: false,
    lanAccessBlocked: false,
    webDistDir: path.join(resourcesPath, 'web-dist'),
    builtInSkillsDir: builtInSkillsDirFor({ packaged: true, resourcesPath }),
    uiPassword: 'secret',
    env: packaged,
  });
  expect(packaged.PIALO_BUILTIN_SKILLS_DIR).toBe(path.join(resourcesPath, 'built-in-skills'));
  expect(packaged.PIALO_DIST_DIR).toBe(path.join(resourcesPath, 'web-dist'));
  expect(packaged.PIALO_RUNTIME).toBe('desktop');
  expect(packaged.PIALO_INJECTED_ENV.split(',')).toContain('PIALO_BUILTIN_SKILLS_DIR');

  const development = {};
  assignDesktopServerEnv({
    bindHost: '127.0.0.1',
    lanAccessActive: false,
    lanAccessBlocked: false,
    webDistDir: path.join(resourcesPath, 'web-dist'),
    builtInSkillsDir: builtInSkillsDirFor({ packaged: false, resourcesPath }),
    uiPassword: '',
    env: development,
  });
  expect(Object.hasOwn(development, 'PIALO_BUILTIN_SKILLS_DIR')).toBe(false);
  expect(Object.hasOwn(development, 'PIALO_UI_PASSWORD')).toBe(false);
  expect(development.PIALO_INJECTED_ENV.split(',')).not.toContain('PIALO_BUILTIN_SKILLS_DIR');
  expect(development.PIALO_DESKTOP_LAN_ACCESS_ACTIVE).toBe('false');
  expect(Object.hasOwn(development, 'PIALO_DESKTOP_LAN_ACCESS_BLOCKED_REASON')).toBe(false);
});

test('the blocked reason is written for the missing-password case', () => {
  const env = {};
  assignDesktopServerEnv({
    bindHost: '0.0.0.0',
    lanAccessActive: true,
    lanAccessBlocked: true,
    webDistDir: resourcesPath,
    builtInSkillsDir: undefined,
    uiPassword: '',
    env,
  });
  expect(env.PIALO_DESKTOP_LAN_ACCESS_ACTIVE).toBe('true');
  expect(env.PIALO_DESKTOP_LAN_ACCESS_BLOCKED_REASON).toBe('missing-password');
});
