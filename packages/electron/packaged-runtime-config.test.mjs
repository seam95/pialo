import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { RUNTIME_CONFIG_SCRIPT, RUNTIME_CONFIG_SCRIPT_PATHNAME, bootRuntimeForWindow, createRuntimeConfigGate, injectRuntimeConfig, isRuntimeConfigFrame, readPackagedWindowRuntimeConfig, recordWindowRuntimeKey, windowCredentials } from './packaged-runtime-config.mjs';

const HTML = '<html><head><script type="module" src="/assets/main.js"></script></head><body><div id="initial-loading"></div><script>late()</script></body></html>';

describe('packaged runtime config injection', () => {
  it('asks for the values before every other head script', () => {
    const html = injectRuntimeConfig(HTML, { pending: false });
    assert.ok(html.startsWith(`<html><head><script>${RUNTIME_CONFIG_SCRIPT}</script><script type="module"`));
    assert.ok(!html.includes(RUNTIME_CONFIG_SCRIPT_PATHNAME));
  });

  it('ends a pending document with the blocking script, after its loading screen and own scripts', () => {
    const html = injectRuntimeConfig(HTML, { pending: true });
    const tag = `<script src="${RUNTIME_CONFIG_SCRIPT_PATHNAME}"></script>`;
    assert.ok(html.endsWith(`<script>late()</script>${tag}</body></html>`));
    assert.ok(html.indexOf('initial-loading') < html.indexOf(tag));
    // A classic script without async/defer, so parsing (and therefore module execution) waits for it.
    assert.ok(!/async|defer|type=/.test(tag));
  });

  it('appends the blocking script to a document without a body end tag', () => {
    const html = injectRuntimeConfig('<p>x</p>', { pending: true });
    assert.equal(html, `<p>x</p><script src="${RUNTIME_CONFIG_SCRIPT_PATHNAME}"></script>`);
  });
});

describe('runtime config script', () => {
  const VALUES = {
    localOrigin: 'http://127.0.0.1:1',
    apiBaseUrl: 'http://127.0.0.1:2',
    clientToken: 'value',
    requestHeaders: { 'X-Hosting-Token': 'header-value' },
  };
  const run = (globals) => {
    const window = { ...globals };
    vm.runInNewContext(RUNTIME_CONFIG_SCRIPT, { window });
    return window;
  };

  it('keeps a tokenless window isolated from the main runtime', () => {
    for (const clientToken of [null, '', undefined]) {
      const config = { apiBaseUrl: 'https://other.example', clientToken };
      const window = run({ __PIALO_READ_RUNTIME_CONFIG__: () => ({ ...config, ...windowCredentials(config, VALUES) }) });
      assert.equal(window.__PIALO_CLIENT_TOKEN__, undefined);
      assert.equal(window.__PIALO_RUNTIME_HEADERS__, undefined);
    }
    assert.equal(windowCredentials({ clientToken: null }, VALUES).clientToken, '');
    assert.equal(windowCredentials({ clientToken: '' }, VALUES).clientToken, '');
    assert.equal(windowCredentials({ clientToken: undefined }, VALUES).clientToken, VALUES.clientToken);
    assert.equal(windowCredentials({}, VALUES).clientToken, VALUES.clientToken);
    assert.equal(windowCredentials({ explicitRuntime: true }, VALUES).clientToken, '');
    assert.equal(windowCredentials({ relayHostId: 'relay-1' }, VALUES).clientToken, '');
    assert.equal(windowCredentials({ apiBaseUrl: 'https://other.example', clientToken: 'other' }, VALUES).clientToken, 'other');
    assert.deepEqual(windowCredentials({ apiBaseUrl: 'https://other.example' }, VALUES).requestHeaders, {});
  });

  it('publishes window runtime metadata including relayHostId and explicitRuntime', () => {
    const window = run({
      __PIALO_READ_RUNTIME_CONFIG__: () => ({ ...VALUES, relayHostId: 'relay-1', explicitRuntime: true, runtimeKey: 'host:relay-1' }),
    });
    assert.equal(window.__PIALO_WINDOW_RUNTIME__.relayHostId, 'relay-1');
    assert.equal(window.__PIALO_WINDOW_RUNTIME__.explicitRuntime, true);
    assert.equal(window.__PIALO_WINDOW_RUNTIME__.runtimeKey, 'host:relay-1');
  });

  it('reads isolated per-window config without leaking global state.clientToken', () => {
    const frame = { parent: null, origin: 'pialo-ui://app' };
    const state = {
      localOrigin: 'http://127.0.0.1:3000',
      sidecarUrl: 'http://127.0.0.1:3000',
      apiBaseUrl: 'http://127.0.0.1:3000',
      clientToken: 'main-secret',
      requestHeaders: { 'X-Main': '1' },
    };
    const otherWindow = {
      __ocRuntimeConfig: {
        apiBaseUrl: 'https://other.example',
        clientToken: '',
        requestHeaders: {},
        runtimeKey: 'host:other',
        explicitRuntime: true,
      },
    };
    const other = readPackagedWindowRuntimeConfig(frame, otherWindow, state);
    assert.equal(other.clientToken, '');
    assert.deepEqual(other.requestHeaders, {});
    assert.equal(other.runtimeKey, 'host:other');
    assert.equal(other.explicitRuntime, true);

    const relayWindow = {
      __ocRuntimeConfig: {
        apiBaseUrl: '',
        clientToken: 'should-stay-empty',
        requestHeaders: { 'X-Leak': '1' },
        relayHostId: 'relay-1',
        runtimeKey: 'host:relay-1',
      },
    };
    const relay = readPackagedWindowRuntimeConfig(frame, relayWindow, state);
    assert.equal(relay.apiBaseUrl, '');
    assert.equal(relay.clientToken, '');
    assert.deepEqual(relay.requestHeaders, {});
    assert.equal(relay.relayHostId, 'relay-1');
  });

  it('isolates credentials across Local, direct host, and relay switches without leaking prior tokens or headers', () => {
    const context = {
      localUrl: 'http://127.0.0.1:3901',
      localClientToken: 'local-token',
      hosts: [
        {
          id: 'direct',
          url: 'https://direct.example.test',
          apiUrl: 'https://direct.example.test',
          clientToken: 'direct-token',
          requestHeaders: { 'X-Direct': 'secret' },
        },
        {
          id: 'paired',
          url: 'https://paired.example.test',
          apiUrl: 'https://paired.example.test',
          clientToken: 'paired-token',
          requestHeaders: { 'X-Paired': 'secret' },
          relay: { relayUrl: 'wss://relay.example.test', serverId: 'server-1' },
        },
      ],
    };
    const makeWindow = (initial) => ({ __ocRuntimeConfig: { ...initial }, isDestroyed: () => false });

    const devLocal = makeWindow({ apiBaseUrl: '', clientToken: '', requestHeaders: {}, relayHostId: '', explicitRuntime: false, runtimeKey: '' });
    recordWindowRuntimeKey(devLocal, { runtimeKey: 'local', privateRelay: false }, context);
    assert.equal(bootRuntimeForWindow(devLocal, context).explicitRuntime, false);

    recordWindowRuntimeKey(devLocal, { runtimeKey: 'host:direct', privateRelay: false }, context);
    assert.deepEqual(bootRuntimeForWindow(devLocal, context), {
      apiBaseUrl: 'https://direct.example.test',
      clientToken: 'direct-token',
      requestHeaders: { 'X-Direct': 'secret' },
      relayHostId: '',
      explicitRuntime: true,
      runtimeKey: 'host:direct',
    });

    recordWindowRuntimeKey(devLocal, { runtimeKey: 'local', privateRelay: false }, context);
    assert.deepEqual(bootRuntimeForWindow(devLocal, context), {
      apiBaseUrl: '',
      clientToken: '',
      requestHeaders: {},
      relayHostId: '',
      explicitRuntime: true,
      runtimeKey: 'local',
    });

    const directWindow = makeWindow({
      apiBaseUrl: 'https://direct.example.test',
      clientToken: 'direct-token',
      requestHeaders: { 'X-Direct': 'secret' },
      relayHostId: '',
      explicitRuntime: true,
      runtimeKey: 'host:direct',
    });
    recordWindowRuntimeKey(directWindow, { runtimeKey: 'local', privateRelay: false }, context);
    assert.deepEqual(bootRuntimeForWindow(directWindow, context), {
      apiBaseUrl: 'http://127.0.0.1:3901',
      clientToken: 'local-token',
      requestHeaders: {},
      relayHostId: '',
      explicitRuntime: true,
      runtimeKey: 'local',
    });

    recordWindowRuntimeKey(directWindow, { runtimeKey: 'host:paired', privateRelay: true }, context);
    assert.deepEqual(bootRuntimeForWindow(directWindow, context), {
      apiBaseUrl: '',
      clientToken: '',
      requestHeaders: {},
      relayHostId: 'paired',
      explicitRuntime: true,
      runtimeKey: 'host:paired',
    });

    recordWindowRuntimeKey(directWindow, { runtimeKey: 'host:paired', privateRelay: false }, context);
    assert.deepEqual(bootRuntimeForWindow(directWindow, context), {
      apiBaseUrl: 'https://paired.example.test',
      clientToken: 'paired-token',
      requestHeaders: { 'X-Paired': 'secret' },
      relayHostId: '',
      explicitRuntime: true,
      runtimeKey: 'host:paired',
    });

    recordWindowRuntimeKey(directWindow, { runtimeKey: 'local', privateRelay: false }, context);
    assert.deepEqual(bootRuntimeForWindow(directWindow, context), {
      apiBaseUrl: 'http://127.0.0.1:3901',
      clientToken: 'local-token',
      requestHeaders: {},
      relayHostId: '',
      explicitRuntime: true,
      runtimeKey: 'local',
    });

    recordWindowRuntimeKey(directWindow, { runtimeKey: 'host:deleted', privateRelay: false }, context);
    assert.deepEqual(bootRuntimeForWindow(directWindow, context), {
      apiBaseUrl: '',
      clientToken: '',
      requestHeaders: {},
      relayHostId: '',
      explicitRuntime: true,
      runtimeKey: '',
    });
  });

  it('sets what the bridge returns', () => {
    const window = run({ __PIALO_READ_RUNTIME_CONFIG__: () => VALUES });
    assert.equal(window.__PIALO_LOCAL_ORIGIN__, VALUES.localOrigin);
    assert.equal(window.__PIALO_API_BASE_URL__, VALUES.apiBaseUrl);
    assert.equal(window.__PIALO_CLIENT_TOKEN__, VALUES.clientToken);
    assert.deepEqual(window.__PIALO_RUNTIME_HEADERS__, VALUES.requestHeaders);
  });

  it('keeps the values the preload exposed for this window', () => {
    const window = run({
      __PIALO_READ_RUNTIME_CONFIG__: () => VALUES,
      __PIALO_API_BASE_URL__: 'http://other-host',
      __PIALO_CLIENT_TOKEN__: 'other-value',
      __PIALO_RUNTIME_HEADERS__: { 'X-Other': 'other-value' },
    });
    assert.equal(window.__PIALO_API_BASE_URL__, 'http://other-host');
    assert.equal(window.__PIALO_CLIENT_TOKEN__, 'other-value');
    assert.deepEqual(window.__PIALO_RUNTIME_HEADERS__, { 'X-Other': 'other-value' });
  });

  it('leaves the token and headers unset when there are none', () => {
    const window = run({ __PIALO_READ_RUNTIME_CONFIG__: () => ({ ...VALUES, clientToken: '', requestHeaders: {} }) });
    assert.equal(window.__PIALO_CLIENT_TOKEN__, undefined);
    assert.equal(window.__PIALO_RUNTIME_HEADERS__, undefined);
  });

  it('sets nothing in a frame without the bridge, or when main refuses', () => {
    assert.deepEqual(run({}), {});
    assert.equal(run({ __PIALO_READ_RUNTIME_CONFIG__: () => null }).__PIALO_API_BASE_URL__, undefined);
  });
});

describe('runtime config frame check', () => {
  it('accepts only the top frame of the packaged application', () => {
    assert.equal(isRuntimeConfigFrame({ parent: null, origin: 'pialo-ui://app' }), true);
    assert.equal(isRuntimeConfigFrame({ parent: {}, origin: 'pialo-ui://app' }), false);
    assert.equal(isRuntimeConfigFrame({ parent: {}, origin: 'null' }), false);
    assert.equal(isRuntimeConfigFrame({ parent: null, origin: 'http://127.0.0.1:3000' }), false);
    assert.equal(isRuntimeConfigFrame({ parent: null, origin: 'null' }), false);
    assert.equal(isRuntimeConfigFrame(null), false);
  });

  it('refuses a frame that is already gone', () => {
    const gone = { get parent() { throw new Error('Render frame was disposed'); } };
    assert.equal(isRuntimeConfigFrame(gone), false);
  });
});

describe('runtime config gate', () => {
  it('is open until held', async () => {
    const gate = createRuntimeConfigGate();
    assert.equal(gate.isHeld(), false);
    await gate.whenReleased();
  });

  it('holds waiters until released, then opens for later requests', async () => {
    const gate = createRuntimeConfigGate();
    gate.hold();
    gate.hold();
    assert.equal(gate.isHeld(), true);
    let released = false;
    const waiter = gate.whenReleased().then(() => { released = true; });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(released, false);
    gate.release();
    await waiter;
    assert.equal(released, true);
    assert.equal(gate.isHeld(), false);
    await gate.whenReleased();
  });

  it('tolerates a release without a hold', () => {
    const gate = createRuntimeConfigGate();
    gate.release();
    assert.equal(gate.isHeld(), false);
  });
});
