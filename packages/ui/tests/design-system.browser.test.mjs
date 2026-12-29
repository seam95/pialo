import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';

import {
  CdpClient,
  createPageTarget,
  launchChrome,
  reservePort,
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

const openPreview = async ({ port, url, monitor = true, mobile = false }) => {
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

const rootState = () => `(() => {
  const root = document.documentElement;
  const style = root.style;
  const computed = getComputedStyle(root);
  return {
    classes: [...root.classList].filter((name) => name === 'light' || name === 'dark').sort(),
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

const foundationsSnapshot = `(() => {
  const named = (sample) => Object.fromEntries([...document.querySelectorAll(sample.selector)].map((element) => [
    element.getAttribute(sample.attribute),
    sample.read(element),
  ]));
  return {
    sections: [...document.querySelectorAll('[data-foundations-section]')].map((element) => element.getAttribute('data-foundations-section')),
    colors: named({
      selector: '[data-foundations-section="colors"] [data-foundation-color]',
      attribute: 'data-foundation-color',
      read: (element) => getComputedStyle(element.querySelector('[data-foundation-swatch]')).backgroundColor,
    }),
    typography: named({
      selector: '[data-foundations-section="typography"] [data-foundation-typography]',
      attribute: 'data-foundation-typography',
      read: (element) => Number.parseFloat(getComputedStyle(element).fontSize),
    }),
    radius: named({
      selector: '[data-foundations-section="radius"] [data-foundation-radius]',
      attribute: 'data-foundation-radius',
      read: (element) => Number.parseFloat(getComputedStyle(element).borderTopLeftRadius),
    }),
    spacing: named({
      selector: '[data-foundations-section="spacing"] [data-foundation-spacing]',
      attribute: 'data-foundation-spacing',
      read: (element) => Number.parseFloat(getComputedStyle(element).paddingTop),
    }),
    shadows: named({
      selector: '[data-foundations-section="shadows"] [data-foundation-shadow]',
      attribute: 'data-foundation-shadow',
      read: (element) => getComputedStyle(element).boxShadow,
    }),
    layers: named({
      selector: '[data-foundations-section="layers"] [data-foundation-layer]',
      attribute: 'data-foundation-layer',
      read: (element) => Number.parseInt(getComputedStyle(element).zIndex, 10),
    }),
    icons: named({
      selector: '[data-foundations-section="icons"] [data-foundation-icon]',
      attribute: 'data-foundation-icon',
      read: (element) => element.querySelector('use')?.getAttribute('href') ?? '',
    }),
    motion: (() => {
      const element = document.querySelector('[data-foundations-section="motion"] [data-foundation-motion="popup"]');
      if (!element) return null;
      const style = getComputedStyle(element);
      return {
        duration: style.transitionDuration,
        easing: style.transitionTimingFunction,
        property: style.transitionProperty,
      };
    })(),
  };
})()`;

const apiPaths = (requests) => requests.flatMap((request) => {
  if (request.startsWith('data:') || request.startsWith('blob:')) return [];
  const url = new URL(request);
  return /^\/(?:api|auth|health)(?:\/|$)/.test(url.pathname) ? [url.pathname] : [];
});

test('the preview applies design tokens, themes, examples and isolation', { timeout: 240_000 }, async () => {
  const { startDesignSystemServer } = await import('./design-system/server.mjs');
  const server = await startDesignSystemServer();
  const chrome = resolveChrome(process.env.PIALO_TEST_CHROME);
  const profile = resolveProfileDir(undefined, 'pialo-design-system');
  const debugPort = await reservePort();
  let browser;
  let page;
  let otherPage;
  let mobilePage;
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
    assert.deepEqual(apiPaths(page.requests), []);

    const initialFoundations = await page.evaluate(foundationsSnapshot);
    assert.deepEqual(
      [...initialFoundations.sections].sort(),
      ['colors', 'focus', 'icons', 'layers', 'motion', 'radius', 'shadows', 'spacing', 'typography'],
    );
    for (const value of Object.values(initialFoundations.colors)) {
      assert.ok(value !== 'rgba(0, 0, 0, 0)' && value !== 'transparent' && value !== '', `color swatch is painted: ${value}`);
    }
    for (const value of Object.values(initialFoundations.typography)) assert.ok(value > 0, `text size is measured: ${value}`);
    assert.ok(initialFoundations.typography['ui-header'] > initialFoundations.typography.micro);
    assert.ok(initialFoundations.radius.sm < initialFoundations.radius.md);
    assert.ok(initialFoundations.radius.md < initialFoundations.radius.lg);
    assert.ok(initialFoundations.radius.lg < initialFoundations.radius.xl);
    assert.ok(initialFoundations.radius.xl < initialFoundations.radius.full);
    assert.ok(initialFoundations.radius.window > 0);
    assert.deepEqual(
      ['p-1', 'p-2', 'p-3', 'p-4', 'p-6', 'p-8'].map((key) => initialFoundations.spacing[key]),
      [4, 8, 12, 16, 24, 32],
    );
    assert.ok(initialFoundations.shadows.sm !== 'none');
    assert.ok(initialFoundations.shadows.md !== 'none');
    assert.ok(initialFoundations.shadows.lg !== 'none');
    assert.notEqual(initialFoundations.shadows.sm, initialFoundations.shadows.lg);
    assert.deepEqual(initialFoundations.layers, {
      base: 0,
      raised: 10,
      overlay: 40,
      modal: 50,
      dropdown: 110,
      popover: 120,
      tooltip: 130,
      toast: 200,
    });
    assert.match(initialFoundations.icons.check, /#tr-check$/);
    assert.match(initialFoundations.icons.search, /#tr-search$/);
    assert.match(initialFoundations.icons.more, /#tr-more$/);
    assert.notEqual(initialFoundations.motion.duration, '0s');
    assert.match(initialFoundations.motion.property, /opacity/);
    assert.ok(initialFoundations.motion.easing.length > 0);

    await page.evaluate("document.querySelector('#foundations-focus-anchor')?.focus()");
    await page.key({ keyName: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await waitFor(
      () => page.evaluate("document.activeElement?.id === 'foundations-focus-target' && document.activeElement.matches(':focus-visible')"),
      'Keyboard focus to reach the focus sample',
    );
    const focusStyle = await page.evaluate(`(() => {
      const style = getComputedStyle(document.querySelector('#foundations-focus-target'));
      return { width: style.outlineWidth, style: style.outlineStyle, color: style.outlineColor };
    })()`);
    assert.equal(focusStyle.style, 'solid');
    assert.equal(focusStyle.width, '2px');
    assert.ok(focusStyle.color !== 'rgba(0, 0, 0, 0)');

    await page.choose('theme', 'pialo-dark');
    const dark = await page.evaluate(rootState());
    assert.deepEqual(dark.classes, ['dark']);
    assert.equal(dark.theme, 'dark');
    assert.equal(dark.colorScheme, 'dark');
    assert.notEqual(dark.surface, initial.surface);
    assert.equal(dark.themeStyles, 1);
    const darkFoundations = await page.evaluate(foundationsSnapshot);
    assert.notEqual(darkFoundations.colors['surface-background'], initialFoundations.colors['surface-background']);
    assert.notEqual(darkFoundations.colors['surface-foreground'], initialFoundations.colors['surface-foreground']);

    await page.choose('theme', 'github-dark');
    const otherTheme = await page.evaluate(rootState());
    assert.deepEqual(otherTheme.classes, ['dark']);
    assert.equal(otherTheme.theme, 'dark');
    assert.notEqual(otherTheme.surface, dark.surface);
    assert.equal(otherTheme.themeStyles, 1);

    await page.choose('font-size', '20');
    assert.equal(await page.evaluate(`document.documentElement.style.getPropertyValue('--font-scale')`), '1.25');
    const scaledFoundations = await page.evaluate(foundationsSnapshot);
    for (const [key, value] of Object.entries(initialFoundations.typography)) {
      const ratio = scaledFoundations.typography[key] / value;
      assert.ok(Math.abs(ratio - 1.25) < 0.03, `text ${key} follows the type scale: ${ratio}`);
    }
    await page.choose('ui-scale', '120');
    const zoomed = await page.evaluate(rootState());
    assert.equal(zoomed.fontScale, '1.25');
    assert.equal(zoomed.fontSize, '120%');
    const zoomedFoundations = await page.evaluate(foundationsSnapshot);
    assert.ok(Math.abs(zoomedFoundations.spacing['p-2'] / initialFoundations.spacing['p-2'] - 1.2) < 0.06);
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
    await page.client.send('Page.bringToFront');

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
    assert.deepEqual(apiPaths(page.requests), []);

    for (const variant of ['default', 'destructive', 'info', 'neutral', 'outline', 'chip', 'secondary', 'ghost', 'link']) {
      assert.ok(await page.evaluate(`Boolean(document.querySelector('#example-button-${variant}'))`), `button variant ${variant}`);
    }
    for (const size of ['xs', 'sm', 'default', 'lg', 'icon']) {
      assert.ok(await page.evaluate(`Boolean(document.querySelector('#example-button-size-${size}'))`), `button size ${size}`);
    }
    const loadingWidth = await page.evaluate("document.querySelector('#example-button-loading').getBoundingClientRect().width");
    await page.click('#example-button-loading');
    await waitFor(() => page.evaluate("document.querySelector('#example-button-loading')?.getAttribute('aria-busy') === 'true'"), 'loading state');
    assert.equal(await page.evaluate("document.querySelector('#example-button-loading').disabled"), true);
    assert.ok(await page.evaluate("Boolean(document.querySelector('#example-button-loading [data-spinner]'))"));
    const loadingAfter = await page.evaluate("document.querySelector('#example-button-loading').getBoundingClientRect().width");
    assert.ok(Math.abs(loadingAfter - loadingWidth) < 0.5, `loading keeps width: ${loadingWidth} -> ${loadingAfter}`);

    const clickCount = () => page.evaluate("document.querySelector('[data-example-status=\"button-clicks\"]')?.textContent");
    assert.equal(await clickCount(), '0');
    await page.click('#example-button-disabled');
    await wait(60);
    assert.equal(await clickCount(), '0');

    const idleBackground = await page.evaluate("getComputedStyle(document.querySelector('#example-button-hover')).backgroundColor");
    const hoverPoint = await page.hover('#example-button-hover');
    await wait(220);
    const hoverBackground = await page.evaluate("getComputedStyle(document.querySelector('#example-button-hover')).backgroundColor");
    assert.notEqual(hoverBackground, idleBackground);
    await page.mousePressed(hoverPoint);
    await wait(180);
    const pressedStyle = await page.evaluate(`(() => {
      const element = document.querySelector('#example-button-hover');
      return { background: getComputedStyle(element).backgroundColor, active: element.matches(':active'), hover: element.matches(':hover') };
    })()`);
    assert.notEqual(pressedStyle.background, hoverBackground, JSON.stringify({ idleBackground, hoverBackground, pressedStyle }));
    await page.mouseReleased(hoverPoint);
    await page.client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });

    const inputMetrics = await page.evaluate(`(() => {
      const read = (id) => {
        const element = document.querySelector(id);
        const style = getComputedStyle(element);
        return { height: element.getBoundingClientRect().height, boxShadow: style.boxShadow, disabled: element.disabled };
      };
      return {
        default: read('#example-input-default'),
        compact: read('#example-input-compact'),
        invalid: read('#example-input-invalid'),
        disabled: read('#example-input-disabled'),
      };
    })()`);
    assert.equal(inputMetrics.default.height, 32);
    assert.equal(inputMetrics.compact.height, 28);
    assert.equal(inputMetrics.disabled.disabled, true);
    assert.notEqual(inputMetrics.invalid.boxShadow, inputMetrics.default.boxShadow);
    await page.evaluate("document.querySelector('#example-input-anchor')?.focus()");
    await page.key({ keyName: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await waitFor(() => page.evaluate("document.activeElement?.id === 'example-input-default'"), 'Keyboard focus to reach the default input');
    const focusedInputShadow = await page.evaluate("getComputedStyle(document.querySelector('#example-input-default')).boxShadow");
    assert.notEqual(focusedInputShadow, inputMetrics.default.boxShadow);

    await page.chooseOption('#example-select', 'beta');
    assert.match(await page.evaluate("document.querySelector('#example-select').textContent"), /Beta/);
    await page.click('#example-select');
    const disabledOption = '[data-slot="select-content"]:not([data-closed]) [data-option-value="gamma"]';
    await waitFor(() => page.evaluate(`Boolean(document.querySelector(${JSON.stringify(disabledOption)}))`), 'Disabled option to show');
    assert.equal(
      await page.evaluate(`document.querySelector(${JSON.stringify(disabledOption)})?.closest('[role="option"]')?.hasAttribute('data-disabled')`),
      true,
    );
    await page.click(disabledOption);
    await wait(80);
    assert.match(await page.evaluate("document.querySelector('#example-select').textContent"), /Beta/);
    if (await page.evaluate("document.querySelector('#example-select').getAttribute('aria-expanded') === 'true'")) {
      await page.key({ keyName: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    }
    await waitFor(() => page.evaluate("document.querySelector('#example-select').getAttribute('aria-expanded') === 'false'"), 'Example select to close');
    await waitFor(() => page.evaluate("document.activeElement?.id === 'example-select'"), 'Example select to return focus');

    const menuHighlighted = () => page.evaluate(`(() => {
      const active = document.querySelector('[data-slot="dropdown-menu-content"]:not([data-closed]) [data-highlighted]');
      return active?.querySelector('[data-menu-item]')?.getAttribute('data-menu-item') ?? null;
    })()`);
    await page.click('#example-menu-trigger');
    const openMenu = '[data-slot="dropdown-menu-content"]:not([data-closed])';
    await waitFor(() => page.evaluate(`Boolean(document.querySelector(${JSON.stringify(openMenu)}))`), 'Example menu to open');
    if (await menuHighlighted() === null) {
      await page.key({ keyName: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    }
    const highlights = [await menuHighlighted()];
    await page.key({ keyName: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    highlights.push(await menuHighlighted());
    await page.key({ keyName: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    highlights.push(await menuHighlighted());
    await page.key({ keyName: 'n', code: 'KeyN', windowsVirtualKeyCode: 78, modifiers: 2 });
    highlights.push(await menuHighlighted());
    await page.key({ keyName: 'p', code: 'KeyP', windowsVirtualKeyCode: 80, modifiers: 2 });
    highlights.push(await menuHighlighted());
    assert.ok(highlights.includes('one') && highlights.includes('three'), `menu navigation visits both enabled items: ${highlights}`);
    assert.equal(
      await page.evaluate(`document.querySelector('[data-menu-item="two"]')?.closest('[role="menuitem"]')?.getAttribute('aria-disabled') === 'true' || document.querySelector('[data-menu-item="two"]')?.closest('[role="menuitem"]')?.hasAttribute('data-disabled')`),
      true,
      'disabled menu item stays disabled',
    );
    await page.click(`${openMenu} [data-menu-item="one"]`);
    await waitFor(
      () => page.evaluate("document.querySelector('[data-example-status=\"menu-selected\"]')?.textContent === 'one'"),
      'Menu selection to update the example',
    );
    await page.click('#example-menu-trigger');
    await waitFor(() => page.evaluate(`Boolean(document.querySelector(${JSON.stringify(openMenu)}))`), 'Example menu to reopen');
    await page.key({ keyName: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await waitFor(
      () => page.evaluate("document.querySelector('#example-menu-trigger')?.getAttribute('aria-expanded') === 'false'"),
      'Example menu to close',
    );
    await waitFor(() => page.evaluate("document.activeElement?.id === 'example-menu-trigger'"), 'Example menu to return focus');

    const chipButtons = () => page.evaluate(`(() => [...document.querySelectorAll('[data-example="chip-group"] button')].map((button) => ({
      text: button.textContent.trim(), pressed: button.getAttribute('aria-pressed'), disabled: button.disabled,
    })))()`);
    let chips = await chipButtons();
    assert.equal(chips.find((chip) => chip.text === 'Alpha')?.pressed, 'true');
    assert.equal(chips.find((chip) => chip.text === 'Gamma')?.disabled, true);
    await page.clickByText('[data-example="chip-group"] button', 'Beta');
    chips = await chipButtons();
    assert.equal(chips.find((chip) => chip.text === 'Beta')?.pressed, 'true');
    assert.equal(chips.find((chip) => chip.text === 'Alpha')?.pressed, 'false');

    const rowButtons = () => page.evaluate(`(() => [...document.querySelectorAll('[data-example="sheet-rows"] button')].map((button) => ({
      text: button.textContent.trim(), current: button.getAttribute('aria-current'), disabled: button.disabled,
    })))()`);
    let rows = await rowButtons();
    assert.equal(rows.find((row) => row.text === 'Alpha')?.current, 'true');
    assert.equal(rows.find((row) => row.text === 'Disabled')?.disabled, true);
    await page.clickByText('[data-example="sheet-rows"] button', 'Beta');
    rows = await rowButtons();
    assert.equal(rows.find((row) => row.text === 'Beta')?.current, 'true');
    assert.equal(rows.find((row) => row.text === 'Alpha')?.current, null);

    const branchInput = '[data-slot="dropdown-menu-content"]:not([data-closed]) input';
    const branchItems = '[data-slot="dropdown-menu-content"]:not([data-closed]) [data-slot="command-item"]';
    const openBranchPicker = async (example) => {
      await page.click(`[data-example="${example}"] button`);
      await waitFor(() => page.evaluate(`Boolean(document.querySelector(${JSON.stringify(openMenu)}))`), `${example} to open`);
    };
    const closeBranchPicker = async (example) => {
      await page.key({ keyName: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await waitFor(
        () => page.evaluate(`!document.querySelector(${JSON.stringify(openMenu)})`),
        `${example} to close`,
      );
    };

    await openBranchPicker('branch-picker');
    await waitFor(() => page.evaluate(`Boolean(document.querySelector(${JSON.stringify(branchInput)}))`), 'Branch search to show');
    await page.client.send('Input.insertText', { text: 'zzzz' });
    await waitFor(
      () => page.evaluate(`document.querySelectorAll(${JSON.stringify(branchItems)}).length === 0 && Boolean(document.querySelector('[data-slot="command-empty"]')?.textContent?.trim())`),
      'No branch match state to show',
    );
    for (let index = 0; index < 4; index += 1) {
      await page.key({ keyName: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    }
    await waitFor(
      () => page.evaluate(`document.querySelectorAll(${JSON.stringify(branchItems)}).length > 0`),
      'Clearing branch search restores choices',
    );
    await page.clickByText(branchItems, 'feature/design-system');
    await waitFor(
      () => page.evaluate("!document.querySelector('[data-slot=\"dropdown-menu-content\"]:not([data-closed])')"),
      'Branch choice to close the picker',
    );
    assert.match(await page.evaluate("document.querySelector('[data-example=\"branch-picker\"] button').textContent"), /feature\/design-system/);
    await openBranchPicker('branch-picker');
    const longBranch = 'origin/feature/design-system-with-a-very-long-branch-name-for-truncation';
    await page.clickByText(branchItems, longBranch);
    await waitFor(
      () => page.evaluate("!document.querySelector('[data-slot=\"dropdown-menu-content\"]:not([data-closed])')"),
      'Long branch choice to close the picker',
    );
    const branchOverflow = await page.evaluate(`(() => {
      const wrapper = document.querySelector('[data-example="branch-picker"]');
      const trigger = wrapper.querySelector('button');
      const label = trigger.querySelector('.truncate');
      return {
        wrapperRight: wrapper.getBoundingClientRect().right,
        triggerRight: trigger.getBoundingClientRect().right,
        truncated: label.scrollWidth > label.clientWidth,
        text: trigger.textContent,
      };
    })()`);
    assert.ok(branchOverflow.triggerRight <= branchOverflow.wrapperRight + 1);
    assert.equal(branchOverflow.truncated, true);
    assert.ok(branchOverflow.text.includes(longBranch));

    for (const example of ['branch-picker-loading', 'branch-picker-empty']) {
      await openBranchPicker(example);
      await waitFor(
        () => page.evaluate(`document.querySelectorAll(${JSON.stringify(branchItems)}).length === 0 && Boolean(document.querySelector('[data-slot="command-empty"]')?.textContent?.trim())`),
        `${example} status to show`,
      );
      await closeBranchPicker(example);
    }

    await page.click('#dialog-open-trigger');
    await waitFor(
      () => page.evaluate("Boolean(document.querySelector('[data-slot=\"dialog-content\"]')) && document.querySelector('[data-slot=\"dialog-content\"]').contains(document.activeElement)"),
      'Dialog to open and receive focus',
    );
    await page.click('#dialog-project-select');
    const dialogOption = '[data-slot="select-content"]:not([data-closed]) [data-option-value="beta"]';
    await waitFor(() => page.evaluate(`Boolean(document.querySelector(${JSON.stringify(dialogOption)}))`), 'Nested select to open');
    await page.key({ keyName: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await waitFor(
      () => page.evaluate("document.querySelector('#dialog-project-select')?.getAttribute('aria-expanded') === 'false'"),
      'Nested select to close first',
    );
    assert.equal(await page.evaluate("Boolean(document.querySelector('[data-slot=\"dialog-content\"]'))"), true);
    await page.click('#dialog-submit');
    await waitFor(
      () => page.evaluate("document.querySelector('[data-dialog-status=\"failed\"]')?.textContent?.trim().length > 0 && Boolean(document.querySelector('#dialog-retry'))"),
      'Dialog failure state to show',
    );
    await page.click('#dialog-retry');
    await waitFor(
      () => page.evaluate("document.querySelector('[data-dialog-status=\"done\"]')?.textContent?.trim().length > 0 && document.querySelector('#dialog-submit')?.disabled === true"),
      'Dialog retry to finish',
    );
    await page.key({ keyName: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await waitFor(() => page.evaluate("!document.querySelector('[data-slot=\"dialog-content\"]')"), 'Dialog to close with Escape');
    assert.equal(await page.evaluate("document.activeElement?.id"), 'dialog-open-trigger');

    await page.click('#dialog-saving-trigger');
    await waitFor(
      () => page.evaluate("Boolean(document.querySelector('#dialog-saving-submit')?.disabled) && document.querySelector('#dialog-saving-submit')?.getAttribute('aria-busy') === 'true' && Boolean(document.querySelector('#dialog-saving-submit [data-spinner]'))"),
      'Saving dialog to show a disabled spinner button',
    );
    await page.key({ keyName: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await waitFor(() => page.evaluate("!document.querySelector('[data-slot=\"dialog-content\"]')"), 'Saving dialog to close');

    const confirmResult = () => page.evaluate("document.querySelector('[data-example-status=\"confirm-result\"]')?.textContent");
    const dialogButtons = '[data-slot="dialog-content"] [data-slot="dialog-footer"] button';
    await page.click('#confirm-normal-trigger');
    await waitFor(() => page.evaluate(`document.querySelectorAll(${JSON.stringify(dialogButtons)}).length === 2`), 'Normal confirm to open');
    const normalActionClass = await page.evaluate("document.querySelectorAll('[data-slot=\"dialog-content\"] [data-slot=\"dialog-footer\"] button')[1]?.className");
    assert.match(normalActionClass, /bg-foreground/);
    await page.click(`${dialogButtons}:first-child`);
    await waitFor(() => page.evaluate("document.querySelector('[data-example-status=\"confirm-result\"]')?.textContent === 'declined'"), 'Normal confirm cancel to settle');
    assert.equal(await confirmResult(), 'declined');
    await page.click('#confirm-danger-trigger');
    await waitFor(() => page.evaluate(`document.querySelectorAll(${JSON.stringify(dialogButtons)}).length === 2`), 'Danger confirm to open');
    const dangerActionClass = await page.evaluate("document.querySelectorAll('[data-slot=\"dialog-content\"] [data-slot=\"dialog-footer\"] button')[1]?.className");
    assert.match(dangerActionClass, /bg-destructive/);
    await page.click(`${dialogButtons}:last-child`);
    await waitFor(() => page.evaluate("document.querySelector('[data-example-status=\"confirm-result\"]')?.textContent === 'accepted'"), 'Danger confirm to settle');

    const agentState = await page.evaluate(`(() => {
      const read = (name, selector) => {
        const row = document.querySelector('[data-agent-row="' + name + '"]');
        const element = row?.querySelector(selector);
        return element ? {
          text: element.textContent?.trim() ?? '',
          label: element.getAttribute('aria-label'),
          className: element.getAttribute('class') ?? '',
          color: getComputedStyle(element).color,
        } : null;
      };
      return {
        running: read('running', '[data-session-activity-indicator="running"]'),
        runningGlyph: read('running', 'svg'),
        unread: read('unread', '[data-session-activity-indicator="unread"]'),
        unreadGlyph: read('unread', 'svg'),
        permission: read('waiting-permission', '[data-session-pending-mark="permission"]'),
        permissionGlyph: read('waiting-permission', 'svg'),
        question: read('waiting-question', '[data-session-pending-mark="form"]'),
        questionGlyph: read('waiting-question', 'svg'),
        waitingRunning: read('waiting-permission', '[data-session-activity-indicator="running"]'),
        failure: read('failure', 'p'),
      };
    })()`);
    assert.ok(agentState.running?.label);
    assert.match(agentState.runningGlyph?.className ?? '', /text-status-info/);
    assert.ok(agentState.unread?.label);
    assert.match(agentState.unreadGlyph?.className ?? '', /text-status-success/);
    assert.ok(agentState.permission?.label);
    assert.match(agentState.permissionGlyph?.className ?? '', /text-status-warning/);
    assert.ok(agentState.question?.label);
    assert.equal(agentState.waitingRunning, null);
    assert.ok(agentState.failure?.text.includes('Could not convert the subagent'));
    assert.match(agentState.failure?.className ?? '', /status-error/);
    assert.notEqual(agentState.runningGlyph?.color, agentState.unreadGlyph?.color);

    await page.click('#preview-control-reset');
    assert.equal(await clickCount(), '0');
    assert.equal(await page.evaluate("document.querySelector('#example-select')?.textContent?.includes('Alpha')"), true);
    assert.equal(await page.evaluate("document.querySelector('[data-example-status=\"menu-selected\"]')?.textContent"), 'none');
    assert.equal(await page.evaluate("document.querySelector('[data-example-status=\"confirm-result\"]')?.textContent"), 'none');
    assert.equal(await page.evaluate("document.querySelector('[data-example=\"branch-picker\"] button')?.textContent?.includes('Select branch')"), true);
    assert.equal(await page.evaluate("[...document.querySelectorAll('[data-example=\"chip-group\"] button')].find((button) => button.textContent.trim() === 'Alpha')?.getAttribute('aria-pressed')"), 'true');

    mobilePage = await openPreview({ port: debugPort, url: server.url, mobile: true });
    assert.equal(await mobilePage.evaluate("matchMedia('(pointer: coarse)').matches"), true);
    await mobilePage.choose('locale', 'ar');
    assert.equal(await mobilePage.evaluate('document.documentElement.dir'), 'rtl');
    const mobileSizes = await mobilePage.evaluate(`(() => {
      const height = (selector) => document.querySelector(selector)?.getBoundingClientRect().height;
      return {
        button: height('#example-button-default'),
        input: height('#example-input-default'),
        sheetRow: document.querySelectorAll('[data-example="sheet-rows"] button')[0]?.getBoundingClientRect().height,
      };
    })()`);
    assert.ok(mobileSizes.button >= 36, `touch button height ${mobileSizes.button}`);
    assert.ok(mobileSizes.input >= 36, `touch input height ${mobileSizes.input}`);
    assert.ok(mobileSizes.sheetRow >= 44, `touch row height ${mobileSizes.sheetRow}`);
    await mobilePage.click('#example-select');
    const mobileSelect = '[data-slot="select-content"]:not([data-closed])';
    await waitFor(() => mobilePage.evaluate(`Boolean(document.querySelector(${JSON.stringify(mobileSelect)}))`), 'Mobile select to open');
    const mobileSelectRect = await mobilePage.evaluate(`(() => {
      const rect = document.querySelector(${JSON.stringify(mobileSelect)}).getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    })()`);
    assert.ok(mobileSelectRect.left >= -1 && mobileSelectRect.right <= 391 && mobileSelectRect.top >= -1 && mobileSelectRect.bottom <= 845);
    await mobilePage.key({ keyName: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await waitFor(
      () => mobilePage.evaluate("document.querySelector('#example-select')?.getAttribute('aria-expanded') === 'false'"),
      'Mobile select to close',
    );
    await mobilePage.click('#dialog-open-trigger');
    await waitFor(
      () => mobilePage.evaluate("Boolean(document.querySelector('[data-slot=\"dialog-layer\"][data-sheet] [data-slot=\"dialog-content\"]'))"),
      'Mobile dialog to open as a bottom sheet',
    );
    await waitFor(
      () => mobilePage.evaluate(`(() => {
        const element = document.querySelector('[data-slot="dialog-content"]');
        if (!element) return false;
        const rect = element.getBoundingClientRect();
        return rect.left >= -1 && rect.right <= 391 && rect.bottom <= 845;
      })()`),
      'Mobile dialog to settle inside the viewport',
    );
    await mobilePage.key({ keyName: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await waitFor(() => mobilePage.evaluate("!document.querySelector('[data-slot=\"dialog-content\"]')"), 'Mobile dialog to close');
    await mobilePage.click('[data-example="branch-picker"] button');
    await waitFor(
      () => mobilePage.evaluate("Boolean(document.querySelector('[role=\"dialog\"][aria-modal=\"true\"]'))"),
      'Mobile branch picker to open a sheet',
    );
    await waitFor(
      () => mobilePage.evaluate(`(() => {
        const element = document.querySelector('[role="dialog"][aria-modal="true"]');
        if (!element) return false;
        const rect = element.getBoundingClientRect();
        return rect.left >= -1 && rect.right <= 391 && rect.bottom <= 845;
      })()`),
      'Mobile branch sheet to settle inside the viewport',
    );
    await mobilePage.clickByText('[role="dialog"][aria-modal="true"] button', 'feature/design-system');
    await waitFor(
      () => mobilePage.evaluate("!document.querySelector('[role=\"dialog\"][aria-modal=\"true\"]')"),
      'Mobile branch picker to close after choosing',
    );
    assert.match(await mobilePage.evaluate("document.querySelector('[data-example=\"branch-picker\"] button').textContent"), /feature\/design-system/);
    assert.equal(await mobilePage.storage(), initialStorage);

    const origin = new URL(server.url).origin;
    const wsOrigin = origin.replace('https:', 'wss:').replace('http:', 'ws:');
    const allowed = (address) => address.startsWith(`${origin}/`) || address === origin || address.startsWith(`${wsOrigin}/`);
    assert.deepEqual(page.requests.filter((request) => !allowed(request)), []);
    assert.deepEqual(page.webSockets.filter((socket) => !allowed(socket)), []);
    assert.deepEqual(apiPaths(page.requests), []);
    assert.deepEqual(await otherPage.errors, []);
    assert.deepEqual(await mobilePage.errors, []);
    assert.deepEqual(page.errors, []);
  } finally {
    mobilePage?.client.close();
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
