import { isJsonObject, isString } from './inputs.js';
import type { JsonValue, PushSettings, SseWriter } from './contracts.js';
import type { createPushRuntime } from './push-runtime.js';
import type { IncomingHttpHeaders } from 'node:http';

interface NotificationRequest {
  body?: JsonValue;
  params: { id: string };
  headers: IncomingHttpHeaders;
}

interface NotificationResponse extends SseWriter {
  setHeader: (name: string, value: string) => void;
  status: (status: number) => NotificationResponse;
  json: <Body>(body: Body) => void;
  on: (event: 'close' | 'error', listener: () => void) => void;
  flushHeaders?: () => void;
  flush?: () => void;
  writableEnded: boolean;
  destroyed: boolean;
}

type NotificationRouteHandler = (req: NotificationRequest, res: NotificationResponse) => void | Promise<void>;
type PushRuntime = ReturnType<typeof createPushRuntime>;

interface NotificationRouteDependencies extends Pick<PushRuntime,
  'ensurePushInitialized' | 'getOrCreateVapidKeys' | 'addOrUpdatePushSubscription' | 'removePushSubscription' |
  'updateUiVisibility' | 'isUiVisible' | 'setPushInitialized'> {
  uiAuthController?: { ensureSessionToken?: (req: NotificationRequest, res: NotificationResponse) => string | null | Promise<string | null> };
  getUiSessionTokenFromRequest: (req: NotificationRequest) => string | null;
  readSettingsFromDiskMigrated: () => Promise<PushSettings>;
  writeSettingsToDisk: (settings: PushSettings, options?: { ownedKeys?: string[] }) => Promise<void>;
  addOrUpdateApnsToken?: (token: string, deviceToken: string, userAgent: string | undefined, platform: string, environment: string, pushKey: JsonValue | undefined) => Promise<void>;
  removeApnsToken?: (token: string, deviceToken: string) => Promise<void>;
  clearPendingPushBadge?: () => void;
  clearSessionPushNotifications?: (sessionId: string, options?: { viewed?: boolean }) => Promise<void>;
  getUiNotificationClients: () => Set<NotificationResponse>;
  writeSseEvent: (res: SseWriter, payload: { type: 'pialo:notification-stream-ready'; properties: Record<string, never> }) => void;
  isLocalOnlyPushRequest: (req: NotificationRequest, uiToken: string) => Promise<boolean>;
}

const parsePushSubscribeBody = (body: JsonValue | undefined) => {
  if (!isJsonObject(body)) return null;
  const endpoint = body.endpoint;
  const keys = body.keys;
  const p256dh = isJsonObject(keys) ? keys.p256dh : undefined;
  const auth = isJsonObject(keys) ? keys.auth : undefined;

  if (!isString(endpoint) || endpoint.trim().length === 0) return null;
  if (!isString(p256dh) || p256dh.trim().length === 0) return null;
  if (!isString(auth) || auth.trim().length === 0) return null;

  return {
    endpoint: endpoint.trim(),
    keys: { p256dh: p256dh.trim(), auth: auth.trim() },
  };
};

const parsePushUnsubscribeBody = (body: JsonValue | undefined) => {
  if (!isJsonObject(body)) return null;
  const endpoint = body.endpoint;
  if (!isString(endpoint) || endpoint.trim().length === 0) return null;
  return { endpoint: endpoint.trim() };
};

export const NOTIFICATION_SSE_HEARTBEAT_INTERVAL_MS = 20_000;

export const registerNotificationRoutes = (app: {
  get: (route: string, handler: NotificationRouteHandler) => void;
  post: (route: string, handler: NotificationRouteHandler) => void;
  delete: (route: string, handler: NotificationRouteHandler) => void;
}, dependencies: NotificationRouteDependencies) => {
  const {
    uiAuthController,
    ensurePushInitialized,
    getOrCreateVapidKeys,
    getUiSessionTokenFromRequest,
    readSettingsFromDiskMigrated,
    writeSettingsToDisk,
    addOrUpdatePushSubscription,
    removePushSubscription,
    addOrUpdateApnsToken,
    removeApnsToken,
    updateUiVisibility,
    clearPendingPushBadge,
    clearSessionPushNotifications,
    isUiVisible,
    getUiNotificationClients,
    writeSseEvent,
    setPushInitialized,
    isLocalOnlyPushRequest,
  } = dependencies;

  const rememberPublicOrigin = async (origin: string) => {
    try {
      const settings = await readSettingsFromDiskMigrated();
      if (!isString(settings?.publicOrigin) || settings.publicOrigin.trim().length === 0) {
        await writeSettingsToDisk({ ...settings, publicOrigin: origin }, { ownedKeys: ['publicOrigin'] });
        setPushInitialized(false);
      }
    } catch {
      return;
    }
  };

  app.get('/api/push/vapid-public-key', async (_req, res) => {
    try {
      await ensurePushInitialized();
      const keys = await getOrCreateVapidKeys();
      res.json({ publicKey: keys.publicKey });
    } catch (error) {
      console.warn('[Push] Failed to load VAPID key:', error);
      res.status(500).json({ error: 'Failed to load push key' });
    }
  });

  app.post('/api/push/subscribe', async (req, res) => {
    await ensurePushInitialized();
    const uiToken = uiAuthController?.ensureSessionToken
      ? await uiAuthController.ensureSessionToken(req, res)
      : getUiSessionTokenFromRequest(req);
    if (!uiToken) {
      return res.status(401).json({ error: 'UI session missing' });
    }

    const parsed = parsePushSubscribeBody(req.body);
    if (!parsed) {
      return res.status(400).json({ error: 'Invalid body' });
    }

    const { endpoint, keys } = parsed;

    const body = isJsonObject(req.body) ? req.body : {};
    const origin = isString(body.origin) ? body.origin.trim() : '';
    if (origin.startsWith('http://') || origin.startsWith('https://')) {
      await rememberPublicOrigin(origin);
    }

    const platform = isString(body.platform) ? body.platform : undefined;
    await addOrUpdatePushSubscription(
      uiToken,
      {
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
      },
      req.headers['user-agent'],
      platform
    );

    return res.json({ ok: true });
  });

  app.delete('/api/push/subscribe', async (req, res) => {
    await ensurePushInitialized();

    const uiToken = uiAuthController?.ensureSessionToken
      ? await uiAuthController.ensureSessionToken(req, res)
      : getUiSessionTokenFromRequest(req);
    if (!uiToken) {
      return res.status(401).json({ error: 'UI session missing' });
    }

    const parsed = parsePushUnsubscribeBody(req.body);
    if (!parsed) {
      return res.status(400).json({ error: 'Invalid body' });
    }

    await removePushSubscription(uiToken, parsed.endpoint);
    return res.json({ ok: true });
  });

  app.post('/api/push/apns-token', async (req, res) => {
    const uiToken = uiAuthController?.ensureSessionToken
      ? await uiAuthController.ensureSessionToken(req, res)
      : getUiSessionTokenFromRequest(req);
    if (!uiToken) {
      return res.status(401).json({ error: 'UI session missing' });
    }

    const body = isJsonObject(req.body) ? req.body : {};
    const deviceToken = isString(body.token) ? body.token.trim() : '';
    if (!deviceToken) {
      return res.status(400).json({ error: 'Invalid body' });
    }

    if (await isLocalOnlyPushRequest(req, uiToken)) {
      return res.json({ ok: true, localOnly: true });
    }

    const platform = body.platform === 'android' ? 'android' : 'ios';
    const environment = body.environment === 'sandbox' ? 'sandbox' : 'production';
    if (addOrUpdateApnsToken) {
      await addOrUpdateApnsToken(uiToken, deviceToken, req.headers['user-agent'], platform, environment, body.pushKey);
    }
    return res.json({ ok: true });
  });

  app.get('/api/push/delivery', async (req, res) => {
    const uiToken = uiAuthController?.ensureSessionToken
      ? await uiAuthController.ensureSessionToken(req, res)
      : getUiSessionTokenFromRequest(req);
    if (!uiToken) {
      return res.status(401).json({ error: 'UI session missing' });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ localOnly: await isLocalOnlyPushRequest(req, uiToken) });
  });

  app.delete('/api/push/apns-token', async (req, res) => {
    const uiToken = uiAuthController?.ensureSessionToken
      ? await uiAuthController.ensureSessionToken(req, res)
      : getUiSessionTokenFromRequest(req);
    if (!uiToken) {
      return res.status(401).json({ error: 'UI session missing' });
    }

    const body = isJsonObject(req.body) ? req.body : {};
    const deviceToken = isString(body.token) ? body.token.trim() : '';
    if (!deviceToken) {
      return res.status(400).json({ error: 'Invalid body' });
    }

    if (removeApnsToken) {
      await removeApnsToken(uiToken, deviceToken);
    }
    return res.json({ ok: true });
  });

  app.post('/api/push/visibility', async (req, res) => {
    const uiToken = uiAuthController?.ensureSessionToken
      ? await uiAuthController.ensureSessionToken(req, res)
      : getUiSessionTokenFromRequest(req);
    if (!uiToken) {
      return res.status(401).json({ error: 'UI session missing' });
    }

    const body = isJsonObject(req.body) ? req.body : {};
    const platform = isString(body.platform) ? body.platform : undefined;
    const trimmedClientId = isString(body.clientId) ? body.clientId.trim() : '';
    const clientId = trimmedClientId.length >= 1 && trimmedClientId.length <= 128 ? trimmedClientId : undefined;
    updateUiVisibility(uiToken, body.visible === true, platform, clientId);
    return res.json({ ok: true });
  });

  app.get('/api/push/visibility', (req, res) => {
    const uiToken = getUiSessionTokenFromRequest(req);
    if (!uiToken) {
      return res.status(401).json({ error: 'UI session missing' });
    }

    return res.json({
      ok: true,
      visible: isUiVisible(uiToken),
    });
  });

  app.get('/api/notifications/stream', (_req, res) => {
    if (res.destroyed || res.writableEnded) return;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    const clients = getUiNotificationClients();
    let closed = false;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (closed) {
        return;
      }
      closed = true;
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      clients.delete(res);
    };

    res.on('close', cleanup);
    res.on('error', cleanup);

    const flushSse = () => {
      res.flush?.();
    };

    heartbeatTimer = setInterval(() => {
      if (closed || res.writableEnded || res.destroyed) {
        cleanup();
        return;
      }
      try {
        res.write(':heartbeat\n\n');
        flushSse();
      } catch {
        cleanup();
      }
    }, NOTIFICATION_SSE_HEARTBEAT_INTERVAL_MS);

    try {
      clients.add(res);
      res.flushHeaders?.();
      writeSseEvent(res, {
        type: 'pialo:notification-stream-ready',
        properties: {},
      });
      flushSse();
    } catch {
      cleanup();
    }
  });

  app.post('/api/sessions/:id/view', (req, res) => {
    const sessionId = req.params.id;
    if (clearPendingPushBadge) clearPendingPushBadge();
    void clearSessionPushNotifications?.(sessionId, { viewed: true });

    return res.json({
      success: true,
      sessionId,
      viewed: true,
    });
  });

  app.post('/api/sessions/:id/message-sent', (req, res) => {
    const sessionId = req.params.id;
    if (clearPendingPushBadge) clearPendingPushBadge();
    void clearSessionPushNotifications?.(sessionId);

    return res.json({
      success: true,
      sessionId,
      messageSent: true,
    });
  });

};
