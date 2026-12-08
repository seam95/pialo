import { afterEach, describe, expect, test } from 'vitest';

import {
  applyVisualizeSettings,
  getVisualizeNetworkPolicy,
  isAgentVisualizeEnabled,
  withVisualizeSettings,
} from './visualize-policy.js';

afterEach(() => {
  applyVisualizeSettings(null);
});

describe('the visualize policy cache', () => {
  test('a migrated settings read updates the cached offline lock', async () => {
    expect(getVisualizeNetworkPolicy({ env: {} }).offlineOnly).toBe(false);
    await withVisualizeSettings(Promise.resolve({ visualizeOfflineOnly: true }));
    expect(getVisualizeNetworkPolicy({ env: {} }).offlineOnly).toBe(true);
    expect(getVisualizeNetworkPolicy({ env: {} }).locked).toBe(false);
  });

  test('the plugin switch follows the setting and its retired fallback', async () => {
    await withVisualizeSettings(Promise.resolve({ agentVisualizeEnabled: false }));
    expect(isAgentVisualizeEnabled()).toBe(false);
    await withVisualizeSettings(Promise.resolve({ agentRenderToolEnabled: false }));
    expect(isAgentVisualizeEnabled()).toBe(false);
    await withVisualizeSettings(Promise.resolve({}));
    expect(isAgentVisualizeEnabled()).toBe(true);
  });

  test('a null settings read restores the defaults', () => {
    applyVisualizeSettings({ visualizeOfflineOnly: true, agentVisualizeEnabled: false });
    applyVisualizeSettings(null);
    expect(getVisualizeNetworkPolicy({ env: {} }).offlineOnly).toBe(false);
    expect(isAgentVisualizeEnabled()).toBe(true);
  });
});
