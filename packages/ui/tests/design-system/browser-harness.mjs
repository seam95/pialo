import assert from 'node:assert/strict';

import {
  CdpClient,
  createPageTarget,
  launchChrome,
  reservePort,
  resolveChrome,
  resolveProfileDir,
  wait,
} from '../../../../scripts/perf/cdp.mjs';

export const waitFor = async (check, message, timeoutMs = 30_000) => {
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

export const openPreview = async ({ port, url, monitor = true, mobile = false, viewport = null, reducedMotion = false }) => {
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
  if (mobile) {
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  } else if (viewport) {
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.deviceScaleFactor ?? 1,
      mobile: false,
    });
  }
  if (reducedMotion) {
    await client.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
  }

  const evaluate = async (expression) => {
    const result = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result?.value;
  };

  const pointOf = (selector) => evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) throw new Error('Missing element: ' + ${JSON.stringify(selector)});
    element.scrollIntoView({ block: 'center', inline: 'center' });
    const bounds = element.getBoundingClientRect();
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  })()`);

  const clickPoint = async (point) => {
    await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
    await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
    await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
  };

  const click = async (selector) => {
    await clickPoint(await pointOf(selector));
  };

  const clickByText = async (selector, text) => {
    const point = await evaluate(`(() => {
      const candidates = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const normalize = (value) => (value ?? '').trim();
      const match = candidates.find((element) => normalize(element.textContent) === ${JSON.stringify(text)})
        ?? candidates.find((element) => normalize(element.textContent).includes(${JSON.stringify(text)}));
      if (!match) throw new Error('Missing element with text: ' + ${JSON.stringify(text)});
      match.scrollIntoView({ block: 'center', inline: 'center' });
      const bounds = match.getBoundingClientRect();
      return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    })()`);
    await clickPoint(point);
  };

  const hover = async (selector) => {
    const point = await pointOf(selector);
    await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
    return point;
  };

  const mousePressed = (point) => client.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: point.x,
    y: point.y,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });

  const mouseReleased = (point) => client.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: point.x,
    y: point.y,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });

  const key = async ({ keyName, code, windowsVirtualKeyCode, modifiers = 0 }) => {
    await client.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: keyName,
      code,
      windowsVirtualKeyCode,
      modifiers,
    });
    await client.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: keyName,
      code,
      windowsVirtualKeyCode,
      modifiers,
    });
    await wait(40);
  };

  const chooseOption = async (triggerSelector, value) => {
    await click(triggerSelector);
    const option = `[data-slot="select-content"]:not([data-closed]) [data-option-value="${value}"]`;
    await waitFor(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(option)}))`), `Option ${value} to open`);
    await click(option);
    await waitFor(
      () => evaluate(`document.querySelector(${JSON.stringify(triggerSelector)})?.getAttribute('aria-expanded') === 'false'`),
      `Control ${triggerSelector} to close`,
    );
  };

  const choose = (control, value) => chooseOption(`#preview-control-${control}`, value);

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
  if (mobile) {
    await waitFor(
      () => evaluate('document.documentElement.classList.contains("mobile-pointer") && document.documentElement.classList.contains("device-mobile")'),
      'Touch device attributes to apply',
    );
  }

  return {
    client,
    evaluate,
    pointOf,
    click,
    clickByText,
    hover,
    mousePressed,
    mouseReleased,
    key,
    choose,
    chooseOption,
    errors,
    requests,
    webSockets,
    storage,
  };
};

