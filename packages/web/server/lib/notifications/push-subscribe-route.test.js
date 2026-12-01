import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

import { registerNotificationRoutes } from './routes.js';

const createApp = (writes) => {
  const app = express();
  app.use(express.json());
  registerNotificationRoutes(app, {
    uiAuthController: null,
    ensurePushInitialized: async () => {},
    getOrCreateVapidKeys: async () => ({ publicKey: 'public', privateKey: 'private' }),
    getUiSessionTokenFromRequest: () => 'session-token',
    readSettingsFromDiskMigrated: async () => ({ lastDirectory: '/work/external', lightThemeId: 'dark' }),
    writeSettingsToDisk: async (settings, options) => {
      writes.push({ settings, options });
    },
    addOrUpdatePushSubscription: vi.fn(async () => {}),
    removePushSubscription: vi.fn(async () => {}),
    addOrUpdateApnsToken: vi.fn(async () => {}),
    removeApnsToken: vi.fn(async () => {}),
    updateUiVisibility: vi.fn(),
    clearPendingPushBadge: vi.fn(),
    clearSessionPushNotifications: vi.fn(async () => {}),
    isUiVisible: () => true,
    getUiNotificationClients: () => new Set(),
    writeSseEvent: vi.fn(),
    setPushInitialized: vi.fn(),
    isLocalOnlyPushRequest: async () => false,
  });
  return app;
};

describe('push subscribe route', () => {
  it('records the public origin without claiming the rest of the settings document', async () => {
    const writes = [];
    await request(createApp(writes))
      .post('/api/push/subscribe')
      .send({
        endpoint: 'https://push.test/subscription',
        keys: { p256dh: 'p', auth: 'a' },
        origin: 'https://pialo.example',
      })
      .expect(200, { ok: true });

    expect(writes).toHaveLength(1);
    expect(writes[0].settings).toMatchObject({
      lastDirectory: '/work/external',
      publicOrigin: 'https://pialo.example',
    });
    expect(writes[0].options).toEqual({ ownedKeys: ['publicOrigin'] });
  });
});
