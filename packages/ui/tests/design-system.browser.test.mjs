import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';

import {
  CdpClient,
  createPageTarget,
  launchChrome,
  resolveChrome,
  resolveProfileDir,
  wait,
} from '../../../scripts/perf/cdp.mjs';

const waitFor = async (check, message, timeoutMs = 30_000) => {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (error) {
      lastError = error;
    }
    await wait(50);
  }
  throw new Error(`${message}${lastError ? `: ${lastError.message}` : ''}`);
};

const openPreview = async ({ port, url, monitor = true }) => {
  const target = await createPageTarget(port);
  const client = new CdpClient(target.webSocketDebuggerUrl);
  await client.connect();
  const errors = [];
  const requests = [];
  const webSockets = [];
  client.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
    errors.push(exceptionDetails.exception?.description ?? exceptionDetails.text);
  });
  client.on('Runtime.consoleAPICalled', ({ type, args }) => {
    if (type === 'error') errors.push(args.map((arg) => arg.value ?? arg.description).join(' '));
  });
  client.on('Log.entryAdded', ({ entry }) => {
    if (entry.level === 'error') errors.push(entry.text + (entry.url ? ` (${entry.url})` : ''));
  });
  if (monitor) {
    client.on('Network.requestWillBeSent', ({ request }) => requests.push(request.url));
    client.on('Network.webSocketCreated', ({ url: socketUrl }) => webSockets.push(socketUrl));
  }
  await client.send('Runtime.enable');
  await client.send('Log.enable');
  await client.send('Page.enable');
  if (monitor) await client.send('Network.enable');

  const evaluate = async (expression) => {
    const result = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result?.value;
  };

  const click = async (selector) => {
    const point = await evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) throw new Error('Missing element: ' + ${JSON.stringify(selector)});
      element.scrollIntoView({ block: 'center', inline: 'center' });
      const bounds = element.getBoundingClientRect();
      return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    })()`);
    await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
    await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
    await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
  };

  const choose = async (control, value) => {
    const trigger = `#preview-control-${control}`;
    await click(trigger);
    const option = `[data-slot="select-content"]:not([data-closed]) [data-option-value="${value}"]`;
    await waitFor(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(option)}))`), `Option ${value} to open`);
    await click(option);
    await waitFor(
      () => evaluate(`document.querySelector(${JSON.stringify(trigger)})?.getAttribute('aria-expanded') === 'false'`),
      `Control ${control} to close`,
    );
  };

  const storage = () => evaluate(`JSON.stringify({
    local: Object.keys(localStorage).sort().map((key) => [key, localStorage.getItem(key)]),
    session: Object.keys(sessionStorage).sort().map((key) => [key, sessionStorage.getItem(key)]),
  })`);

  await client.send('Page.navigate', { url });
  await waitFor(
    () => evaluate('Boolean(document.querySelector("[data-design-system-preview]"))'),
    'Design system preview to render',
    60_000,
  );

  return { client, evaluate, click, choose, errors, requests, webSockets, storage };
};

const rootState = () => `(() => {
  const root = document.documentElement;
  const style = root.style;
  const computed = getComputedStyle(root);
  return {
    classes: [...root.classList].sort(),
    theme: root.dataset.theme,
    lang: root.lang,
    dir: root.dir,
    colorScheme: style.colorScheme,
    fontScale: style.getPropertyValue('--font-scale'),
    fontSize: style.fontSize,
    surface: computed.getPropertyValue('--surface-background').trim(),
    themeStyles: document.querySelectorAll('#pialo-theme-variables').length,
  };
})()`;

test('the preview applies theme, type and locale choices in isolation', { timeout: 150_000 }, async () => {
  const { startDesignSystemServer } = await import('./design-system/server.mjs');
  const server = await startDesignSystemServer();
  const chrome = resolveChrome(process.env.PIALO_TEST_CHROME);
  const profile = resolveProfileDir(undefined, 'pialo-design-system');
  const debugPort = await import('../../../scripts/perf/cdp.mjs').then(({ reservePort }) => reservePort());
  let browser;
  let page;
  let otherPage;
  try {
    browser = launchChrome({ chrome, port: debugPort, profileDir: profile.dir, headless: true });
    page = await openPreview({ port: debugPort, url: server.url });
    const initial = await page.evaluate(rootState());
    assert.deepEqual(initial.classes, ['light']);
    assert.equal(initial.theme, 'light');
    assert.equal(initial.lang, 'zh-CN');
    assert.equal(initial.dir, 'ltr');
    assert.equal(initial.colorScheme, 'light');
    assert.equal(initial.fontScale, '');
    assert.equal(initial.fontSize, '');
    assert.equal(initial.themeStyles, 1);
    const initialStorage = await page.storage();
    assert.equal(JSON.parse(initialStorage).local.length, 0);

    await page.choose('theme', 'pialo-dark');
    const dark = await page.evaluate(rootState());
    assert.deepEqual(dark.classes, ['dark']);
    assert.equal(dark.theme, 'dark');
    assert.equal(dark.colorScheme, 'dark');
    assert.notEqual(dark.surface, initial.surface);
    assert.equal(dark.themeStyles, 1);

    await page.choose('theme', 'github-dark');
    const otherTheme = await page.evaluate(rootState());
    assert.deepEqual(otherTheme.classes, ['dark']);
    assert.equal(otherTheme.theme, 'dark');
    assert.notEqual(otherTheme.surface, dark.surface);
    assert.equal(otherTheme.themeStyles, 1);

    await page.choose('font-size', '20');
    assert.equal(await page.evaluate(`document.documentElement.style.getPropertyValue('--font-scale')`), '1.25');
    await page.choose('ui-scale', '120');
    const zoomed = await page.evaluate(rootState());
    assert.equal(zoomed.fontScale, '1.25');
    assert.equal(zoomed.fontSize, '120%');
    await page.choose('font-size', '16');
    const fontReset = await page.evaluate(rootState());
    assert.equal(fontReset.fontScale, '');
    assert.equal(fontReset.fontSize, '120%');

    await page.choose('locale', 'en');
    assert.equal((await page.evaluate(rootState())).lang, 'en');
    await page.choose('locale', 'ar');
    const arabic = await page.evaluate(rootState());
    assert.equal(arabic.lang, 'ar');
    assert.equal(arabic.dir, 'rtl');

    otherPage = await openPreview({ port: debugPort, url: server.url, monitor: false });
    const fresh = await otherPage.evaluate(rootState());
    assert.deepEqual(fresh.classes, ['light']);
    assert.equal(fresh.theme, 'light');
    assert.equal(fresh.lang, 'zh-CN');
    assert.equal(fresh.dir, 'ltr');
    assert.equal(fresh.fontScale, '');
    assert.equal(fresh.fontSize, '');
    assert.equal(await page.storage(), initialStorage);
    assert.equal(await otherPage.storage(), initialStorage);

    await page.click('#preview-control-reset');
    const reset = await page.evaluate(rootState());
    assert.deepEqual(reset.classes, ['light']);
    assert.equal(reset.theme, 'light');
    assert.equal(reset.lang, 'zh-CN');
    assert.equal(reset.dir, 'ltr');
    assert.equal(reset.colorScheme, 'light');
    assert.equal(reset.fontScale, '');
    assert.equal(reset.fontSize, '');
    assert.equal(reset.surface, initial.surface);
    assert.equal(reset.themeStyles, 1);
    assert.equal(await page.storage(), initialStorage);

    await page.client.send('Page.reload');
    await waitFor(
      () => page.evaluate('Boolean(document.querySelector("[data-design-system-preview]"))'),
      'Preview to render after reload',
      60_000,
    );
    assert.deepEqual(await page.evaluate(rootState()), initial);
    assert.equal(await page.storage(), initialStorage);
    assert.deepEqual(await otherPage.evaluate(rootState()).then((state) => ({ theme: state.theme, lang: state.lang })), {
      theme: 'light',
      lang: 'zh-CN',
    });

    const origin = new URL(server.url).origin;
    const wsOrigin = origin.replace('https:', 'wss:').replace('http:', 'ws:');
    const allowed = (address) => address.startsWith(`${origin}/`) || address === origin || address.startsWith(`${wsOrigin}/`);
    assert.deepEqual(page.requests.filter((request) => !allowed(request)), []);
    assert.deepEqual(page.webSockets.filter((socket) => !allowed(socket)), []);
    assert.deepEqual(
      page.requests.filter((request) => /^\/(?:api|auth|health)(?:\/|$)/.test(new URL(request).pathname)),
      [],
    );
    assert.deepEqual(otherPage.errors, []);
    assert.deepEqual(page.errors, []);
  } finally {
    otherPage?.client.close();
    page?.client.close();
    if (browser && browser.exitCode === null) {
      const exited = once(browser, 'exit');
      browser.kill('SIGTERM');
      await Promise.race([exited, wait(3_000)]);
      if (browser.exitCode === null) browser.kill('SIGKILL');
    }
    profile.removeAfter(browser);
    await server.close();
  }
});
