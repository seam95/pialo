import { describe, expect, it, vi } from 'vitest';

import { registerSettingsRoutes } from './routes.js';

const createApp = ({ setAside } = {}) => {
  const routes = new Map();
  const app = {
    get: (routePath, handler) => routes.set(`GET ${routePath}`, handler),
    put: (routePath, handler) => routes.set(`PUT ${routePath}`, handler),
  };
  registerSettingsRoutes(app, {
    formatSettingsResponse: (settings) => ({ settings }),
    readSettingsFromDiskMigrated: async () => ({ lightThemeId: 'flexoki-light' }),
    persistSettings: async () => ({ settings: {} }),
    takeSetAsideSettingsFiles: setAside,
  });
  return routes.get('GET /api/config/settings');
};

const call = async (handler, { surface } = {}) => {
  let statusCode = 200;
  let body = null;
  const res = {
    status(code) { statusCode = code; return this; },
    json(value) { body = value; return this; },
  };
  await handler({ query: surface ? { surface } : {} }, res);
  return { statusCode, body };
};

describe('settings routes', () => {
  it('returns the one-time set-aside list on the first settings read', async () => {
    const names = ['settings.json.damaged-2026-05-06T07-08-09-000Z'];
    const takeSetAsideSettingsFiles = vi.fn(() => names.splice(0));

    const response = await call(createApp({ setAside: takeSetAsideSettingsFiles }));

    expect(response.body).toEqual({
      settings: { lightThemeId: 'flexoki-light' },
      setAsideSettingsFiles: ['settings.json.damaged-2026-05-06T07-08-09-000Z'],
    });
    const second = await call(createApp({ setAside: takeSetAsideSettingsFiles }));
    expect(second.body).toEqual({ settings: { lightThemeId: 'flexoki-light' } });
  });

  it('omits the field when nothing was set aside', async () => {
    const response = await call(createApp({ setAside: () => [] }));

    expect(response.body).toEqual({ settings: { lightThemeId: 'flexoki-light' } });
  });

  it('keeps working without a set-aside provider', async () => {
    const response = await call(createApp());

    expect(response.body).toEqual({ settings: { lightThemeId: 'flexoki-light' } });
  });
});
