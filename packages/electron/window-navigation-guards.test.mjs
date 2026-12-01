import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';

import { createWindowNavigationGuards } from './window-navigation-guards.mjs';

class FakeWebContents extends EventEmitter {
  constructor() {
    super();
    this.windowOpenHandler = null;
  }

  setWindowOpenHandler(handler) {
    this.windowOpenHandler = handler;
  }
}

const createHarness = ({ allowed = () => false, host = () => null } = {}) => {
  const webContents = new FakeWebContents();
  const opened = [];
  const hostWindows = [];
  const sessionRoutes = [];
  createWindowNavigationGuards({
    webContents,
    isAllowedNavigationUrl: allowed,
    openExternal: async (url) => { opened.push(url); },
    resolveHost: host,
    openHostWindow: async (targetHost, route) => { hostWindows.push({ targetHost, route }); },
    routeFromUrl: (url) => `route:${url}`,
    emitSessionRoute: (route) => { sessionRoutes.push(route); },
  });
  return { webContents, opened, hostWindows, sessionRoutes };
};

test('keeps navigation inside the app and opens everything else externally', () => {
  const { webContents, opened } = createHarness({ allowed: (url) => url.startsWith('pialo-ui://') });
  const allowedEvent = { preventDefault: () => { throw new Error('allowed navigation was blocked'); } };
  webContents.emit('will-navigate', allowedEvent, 'pialo-ui://app/index.html');
  assert.deepEqual(opened, []);

  const blockedEvent = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  webContents.emit('will-navigate', blockedEvent, 'obsidian://open?vault=Notes');
  assert.equal(blockedEvent.defaultPrevented, true);
  assert.deepEqual(opened, ['obsidian://open?vault=Notes']);
});

test('applies the same rule to server redirects', () => {
  const { webContents, opened } = createHarness();
  const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  webContents.emit('will-redirect', event, 'https://outside.example.test/');

  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(opened, ['https://outside.example.test/']);
});

test('routes known hosts and session links to windows instead of the browser', () => {
  const { webContents, opened, hostWindows, sessionRoutes } = createHarness({
    allowed: (url) => url.startsWith('https://app.example.test/'),
    host: (url) => (url.startsWith('https://host.example.test/') ? { id: 'host-one' } : null),
  });

  const hostResult = webContents.windowOpenHandler({ url: 'https://host.example.test/files' });
  assert.deepEqual(hostResult, { action: 'deny' });
  assert.deepEqual(hostWindows, [{ targetHost: { id: 'host-one' }, route: 'route:https://host.example.test/files' }]);

  const sessionResult = webContents.windowOpenHandler({ url: 'https://app.example.test/session/abc' });
  assert.deepEqual(sessionResult, { action: 'deny' });
  assert.deepEqual(sessionRoutes, ['route:https://app.example.test/session/abc']);
  assert.deepEqual(opened, []);
});

test('sends any other popup to the operating system and always denies the window', () => {
  const { webContents, opened } = createHarness();

  const result = webContents.windowOpenHandler({ url: 'https://outside.example.test/docs' });

  assert.deepEqual(result, { action: 'deny' });
  assert.deepEqual(opened, ['https://outside.example.test/docs']);
});
