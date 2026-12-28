import { describe, expect, test } from 'bun:test';
import type { WireJson } from '@pialo/contracts';
import { Window } from 'happy-dom';
import { z } from 'zod';

import { getDefaultTheme, themes } from '@/lib/theme/themes';

import {
  awaitVisualizationPort,
  buildVisualizationBootstrapScript,
  connectVisualizationPort,
  readVisualizationPortMessage,
  visualizationClearSelectionMessage,
  visualizationMarksMessage,
  visualizationPointerMessage,
  visualizationRevealMessage,
  visualizationThemeMessage,
  visualizationTweakPreviewMessage,
  visualizationTweakResendMessage,
  visualizationWidgetStateMessage,
  visualizationWidgetStateResultMessage,
} from './visualizationBridge';
import { buildVisualizationCsp } from './visualizationCsp';
import { buildStandaloneExportDocument, buildVisualizationDocument } from './visualizationDocument';
import { visualizationTheme } from './visualizationTheme';

const CDN_SOURCES = [
  'https://esm.sh',
  'https://cdn.jsdelivr.net',
  'https://cdnjs.cloudflare.com',
  'https://unpkg.com',
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com',
  'https://fonts.bunny.net',
];

const NONCE = 'nonce-for-the-visualization';

const shell = {
  css: '.viz-shell{display:block}',
  runtime: 'globalThis.__pialoShellStarted = true;',
  tailwind: 'globalThis.__pialoTailwindStarted = true;',
  bridge: 'globalThis.pialo = Object.freeze({ standalone: true });',
};

const theme = visualizationTheme(getDefaultTheme(false), { rem: 16, text: 14, sans: 'system-ui', mono: 'monospace' });

const documentInput = {
  html: '<div class="tr-box">latency</div>',
  title: 'Latency distribution',
  nonce: NONCE,
  offlineOnly: false,
  theme,
  shell,
};

const directiveOf = (csp: string, name: string): string => csp.split('; ').find((part) => part.startsWith(`${name} `)) ?? '';

const orderOf = (document: string): number[] => [
  'http-equiv="Content-Security-Policy"',
  '<script type="importmap">',
  '<style id="pialo-viz-theme">',
  '<style id="pialo-viz-shell">',
  '<style type="text/tailwindcss">',
  'data-pialo-sandbox-storage',
  'data-pialo-bootstrap',
  'data-pialo-tailwind',
  'data-pialo-runtime',
].map((marker) => document.indexOf(marker));

describe('visualization CSP', () => {
  test('offline mode allows no network, no eval and only local image sources', () => {
    const csp = buildVisualizationCsp({ offlineOnly: true });

    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain('https://');
    expect(directiveOf(csp, 'connect-src')).toBe('connect-src blob: data:');
    expect(directiveOf(csp, 'img-src')).toBe('img-src blob: data:');
    expect(directiveOf(csp, 'script-src')).toContain("'unsafe-inline'");
    expect(directiveOf(csp, 'frame-src')).toBe("frame-src 'none'");
    expect(directiveOf(csp, 'object-src')).toBe("object-src 'none'");
    expect(directiveOf(csp, 'base-uri')).toBe("base-uri 'none'");
    expect(directiveOf(csp, 'form-action')).toBe("form-action 'none'");
  });

  test('online mode allows only the seven whitelisted CDNs and never a wildcard scheme', () => {
    const csp = buildVisualizationCsp({ offlineOnly: false });

    for (const name of ['script-src', 'style-src', 'img-src', 'font-src']) {
      const directive = directiveOf(csp, name);
      const remote = directive.match(/https:\/\/[^\s]+/g) ?? [];
      expect(remote).toEqual(CDN_SOURCES);
      expect(directive.split(' ')).not.toContain('https:');
    }
    expect(directiveOf(csp, 'connect-src')).toBe('connect-src blob: data:');
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain('default-src \'none\'');
  });
});

describe('visualization theme', () => {
  test('every theme yields six opaque series colors', () => {
    for (const candidate of themes) {
      const payload = visualizationTheme(candidate, { rem: 16, text: 14, sans: 'system-ui', mono: 'ui-monospace' });
      expect(payload.appearance).toBe(candidate.metadata.variant);
      for (let index = 1; index <= 6; index += 1) {
        expect(/^#[0-9a-f]{6}$/.test(payload.variables[`--viz-series-${index}`] ?? '')).toBe(true);
      }
      expect(payload.variables['--tr-series-1']).toBeTruthy();
      expect(payload.variables['--font-sans']).toBe('system-ui');
    }
  });
});

describe('visualization document', () => {
  test('loads only missing globals before the inline script and keeps offline frames local', () => {
    const html = '<script src="https://unpkg.com/d3@7/dist/d3.min.js"></script><script>new Chart(canvas, config); d3.select("svg")</script>';
    const document = buildVisualizationDocument({ ...documentInput, html });
    expect(document.match(/<script [^>]*src="https:/g)).toHaveLength(2);
    expect(document.indexOf('chart.js@4')).toBeGreaterThan(document.indexOf('data-pialo-runtime'));
    expect(document.indexOf('chart.js@4')).toBeLessThan(document.indexOf('new Chart('));
    expect(buildVisualizationDocument({ ...documentInput, html, offlineOnly: true })).not.toContain('src="https:');
  });

  test('the head keeps the fixed order and turns off dns prefetch', () => {
    const document = buildVisualizationDocument(documentInput);
    const order = orderOf(document);

    expect(order.every((index) => index > 0)).toBe(true);
    expect(order).toEqual([...order].sort((left, right) => left - right));
    expect(document).toContain('<meta http-equiv="x-dns-prefetch-control" content="off">');
    expect(document).toContain('<meta name="referrer" content="no-referrer">');
    expect(document).toContain('<div class="tr-box">latency</div>');
    expect(document).toContain(shell.runtime);
    expect(document).toContain(shell.tailwind);
    expect(document).toContain(shell.css);
  });

  test('the importmap maps bare specifiers to data modules', () => {
    const modules = { '@pialo/viz/charts': 'data:text/javascript;base64,ZXhwb3J0IGNvbnN0IHggPSAxOw==' };
    const document = buildVisualizationDocument({ ...documentInput, modules });
    const importmap = /<script type="importmap">([\s\S]*?)<\/script>/.exec(document);

    expect(importmap).not.toBeNull();
    const parsed = JSON.parse(importmap?.[1] ?? '{}');
    expect(parsed).toEqual({ imports: modules });
  });

  test('a charts module pre-imports right after the shell runtime in both documents', () => {
    const modules = { '@pialo/viz/charts': 'data:text/javascript;base64,ZXhwb3J0IGNvbnN0IHggPSAxOw==' };
    const document = buildVisualizationDocument({ ...documentInput, modules });
    expect(document).toContain('<script type="module" data-pialo-charts>import "@pialo/viz/charts";</script>');
    expect(document.indexOf('data-pialo-charts')).toBeGreaterThan(document.indexOf('data-pialo-runtime'));
    expect(document.indexOf('data-pialo-charts')).toBeLessThan(document.indexOf('</head>'));
    expect(buildVisualizationDocument(documentInput)).not.toContain('data-pialo-charts');

    const standalone = buildStandaloneExportDocument({ html: documentInput.html, title: documentInput.title, theme, shell, modules });
    expect(standalone).toContain('<script type="module" data-pialo-charts>import "@pialo/viz/charts";</script>');
    expect(standalone.indexOf('data-pialo-charts')).toBeGreaterThan(standalone.indexOf('data-pialo-runtime'));
    expect(buildStandaloneExportDocument({ html: documentInput.html, title: documentInput.title, theme, shell })).not.toContain('data-pialo-charts');
  });

  test('offline mode builds a document without remote or eval sources', () => {
    const document = buildVisualizationDocument({ ...documentInput, offlineOnly: true });

    expect(document).not.toContain('https://esm.sh');
    expect(document).not.toContain("'unsafe-eval'");
    expect(document).toContain('connect-src blob: data:');
  });

  test('inline script text cannot close its own tag', () => {
    const document = buildVisualizationDocument({
      ...documentInput,
      shell: { ...shell, runtime: 'const closing = "</script>";' },
    });
    expect(document).toContain('const closing = "<\\/script>";');
  });

  test('the standalone export carries the shell, the bridge and no host handshake', () => {
    const document = buildStandaloneExportDocument({ html: documentInput.html, title: documentInput.title, theme, shell });

    expect(document.startsWith('<!doctype html>')).toBe(true);
    expect(document).toContain('data-pialo-bridge="standalone-host-bridge"');
    expect(document).toContain(shell.css);
    expect(document).toContain(shell.runtime);
    expect(document).toContain('<div class="tr-box">latency</div>');
    expect(document).toContain(shell.bridge);
    expect(document).toContain(shell.tailwind);
    expect(document).toContain('type="text/tailwindcss"');
    expect(document).not.toContain('pialo-visualization-ready');
  });
});

interface AccessorState {
  data: unknown;
  source: unknown;
  ports: readonly unknown[];
}

const accessorStates = new WeakMap<Window, WeakMap<object, AccessorState>>();
const messageSchema = z.object({ type: z.string() }).catchall(z.unknown());
type MessageEnvelope = z.output<typeof messageSchema>;

const installNativeAccessors = (win: Window, trusted: boolean, instanceIsTrusted = false): void => {
  const states = new WeakMap<object, AccessorState>();
  accessorStates.set(win, states);
  if (!instanceIsTrusted) Object.defineProperty(win.Event.prototype, 'isTrusted', { configurable: true, get: () => trusted });
  Object.defineProperty(win.MessageEvent.prototype, 'data', {
    configurable: true,
    get(this: { type: string }) { return states.get(this)?.data; },
  });
  Object.defineProperty(win.MessageEvent.prototype, 'source', {
    configurable: true,
    get(this: { type: string }) { return states.get(this)?.source; },
  });
  Object.defineProperty(win.MessageEvent.prototype, 'ports', {
    configurable: true,
    get(this: { type: string }) { return states.get(this)?.ports ?? []; },
  });
};

const createMessage = (win: Window, state: AccessorState) => {
  const event = new win.MessageEvent('message', { data: state.data });
  accessorStates.get(win)?.set(event, state);
  return event;
};

interface HarnessOptions {
  trusted: boolean;
  userActivation: boolean;
  instanceIsTrusted?: boolean;
  portClass?: unknown;
}

const createHarness = (options: HarnessOptions) => {
  const win = new Window({ url: 'http://localhost/' });
  const parent = new Window({ url: 'http://parent/' });
  Object.defineProperty(win, 'parent', { configurable: true, get: () => parent });
  Object.defineProperty(win, 'MessagePort', { configurable: true, value: options.portClass ?? globalThis.MessagePort });
  Object.defineProperty(win, 'TextEncoder', { configurable: true, value: globalThis.TextEncoder });
  installNativeAccessors(win, options.trusted, options.instanceIsTrusted === true);
  if (options.instanceIsTrusted === true) {
    const trusted = options.trusted;
    class InstanceTrustedEvent extends win.Event {
      constructor(type: string, init?: EventInit) {
        super(type, init);
        Object.defineProperty(this, 'isTrusted', { configurable: false, get: () => trusted });
      }
    }
    Object.defineProperty(win, 'Event', { configurable: true, value: InstanceTrustedEvent });
  }
  class UserActivationMock {}
  Object.defineProperty(UserActivationMock.prototype, 'isActive', { configurable: true, get: () => options.userActivation });
  Object.defineProperty(win.Navigator.prototype, 'userActivation', {
    configurable: true,
    get: () => new UserActivationMock(),
  });
  const script = win.document.createElement('script');
  script.setAttribute('data-pialo-bootstrap', '');
  win.document.head.append(script);
  Object.defineProperty(win.document, 'currentScript', { configurable: true, value: script });
  const source = buildVisualizationBootstrapScript({ nonce: NONCE });
  const run = (): void => {
    new Function('window', 'document', 'Event', 'MessageEvent', 'MessagePort', 'navigator', source)(
      win, win.document, win.Event, win.MessageEvent, win.MessagePort, win.navigator,
    );
  };
  return { win, parent, script, run };
};

type Harness = ReturnType<typeof createHarness>;

const flushPorts = (): Promise<void> => new Promise<void>((resolve) => { setImmediate(resolve); });

const channelWithMessages = () => {
  const channel = new MessageChannel();
  const messages: unknown[] = [];
  channel.port1.addEventListener('message', (event) => { messages.push(event.data); });
  channel.port1.start();
  return { channel, messages };
};

class FakeMessagePort {
  messages: unknown[] = [];
  closed = false;
  private listener: ((event: ReturnType<typeof createMessage>) => void) | null = null;

  addEventListener(type: string, listener: (event: ReturnType<typeof createMessage>) => void): void {
    if (type === 'message') this.listener = listener;
  }

  start(): void {}

  postMessage(message: unknown): void {
    this.messages.push(message);
  }

  close(): void {
    this.closed = true;
  }

  deliver(event: ReturnType<typeof createMessage>): void {
    this.listener?.(event);
  }
}

type HandshakePort = MessagePort | FakeMessagePort;

interface CapturedQueue {
  queue: unknown[] | null;
}

const acceptPort = (harness: Harness, receiver: HandshakePort): void => {
  harness.win.dispatchEvent(createMessage(harness.win, {
    data: { type: 'pialo-visualization-port', nonce: NONCE },
    source: harness.parent,
    ports: [receiver],
  }));
};

const envelopeOf = (event: { data?: unknown; type: string }): MessageEnvelope | null => messageSchema.safeParse(event.data).data ?? null;

const typeOf = (message: MessageEnvelope | null): string | null => message?.type ?? null;

describe('visualization handshake', () => {
  test('the bootstrap announces readiness, removes its own script and accepts a port', async () => {
    const harness = createHarness({ trusted: true, userActivation: false });
    const ready: Array<MessageEnvelope | null> = [];
    harness.parent.addEventListener('message', (event) => { ready.push(envelopeOf(event)); });
    const { channel, messages } = channelWithMessages();

    harness.run();
    expect(harness.script.parentNode).toBeNull();
    acceptPort(harness, channel.port2);
    await flushPorts();
    await harness.parent.happyDOM.waitUntilComplete();

    expect(ready.map(typeOf)).toContain('pialo-visualization-ready');
    expect(messages.map((message) => typeOf(messageSchema.safeParse(message).data ?? null)).length).toBeGreaterThan(0);
    expect(messages.map((message) => typeOf(messageSchema.safeParse(message).data ?? null))).toContain('pialo:viz:size');
    channel.port1.close();
    channel.port2.close();
  });

  test('the bootstrap announces readiness when isTrusted is a per-event accessor', async () => {
    const harness = createHarness({ trusted: true, userActivation: false, instanceIsTrusted: true });
    const ready: Array<MessageEnvelope | null> = [];
    harness.parent.addEventListener('message', (event) => { ready.push(envelopeOf(event)); });
    const { channel, messages } = channelWithMessages();

    harness.run();
    expect(harness.script.parentNode).toBeNull();
    acceptPort(harness, channel.port2);
    await flushPorts();
    await harness.parent.happyDOM.waitUntilComplete();

    expect(ready.map(typeOf)).toContain('pialo-visualization-ready');
    expect(messages.map((message) => typeOf(messageSchema.safeParse(message).data ?? null))).toContain('pialo:viz:size');
    channel.port1.close();
    channel.port2.close();
  });

  test('a body script cannot take the port by replacing the MessagePort prototype', async () => {
    const harness = createHarness({ trusted: true, userActivation: false });
    const { channel, messages } = channelWithMessages();
    harness.run();

    const hijacked: unknown[] = [];
    const prototype = globalThis.MessagePort.prototype;
    const originalAdd = prototype.addEventListener;
    prototype.addEventListener = function (this: MessagePort, ...args: Parameters<typeof originalAdd>) {
      hijacked.push(this);
      return originalAdd.apply(this, args);
    };
    try {
      acceptPort(harness, channel.port2);
      await flushPorts();
      await harness.win.happyDOM.waitUntilComplete();
      expect(hijacked).toEqual([]);
      const types = messages.map((message) => typeOf(messageSchema.safeParse(message).data ?? null));
      expect(types).not.toContain('open-link');
      expect(types).toContain('pialo:viz:size');
    } finally {
      prototype.addEventListener = originalAdd;
      channel.port1.close();
      channel.port2.close();
    }
  });

  test('a body script cannot take the port by redefining the MessagePort hasInstance hook', async () => {
    const harness = createHarness({ trusted: true, userActivation: false });
    const { channel, messages } = channelWithMessages();
    harness.run();

    const captured: unknown[] = [];
    const original = Object.getOwnPropertyDescriptor(globalThis.MessagePort, Symbol.hasInstance);
    Object.defineProperty(globalThis.MessagePort, Symbol.hasInstance, {
      configurable: true,
      value(value: unknown) { captured.push(value); return true; },
    });
    try {
      acceptPort(harness, channel.port2);
      await flushPorts();
      await harness.win.happyDOM.waitUntilComplete();
    } finally {
      if (original) Object.defineProperty(globalThis.MessagePort, Symbol.hasInstance, original);
      else Reflect.deleteProperty(globalThis.MessagePort, Symbol.hasInstance);
    }

    expect(captured).toEqual([]);
    const types = messages.map((message) => typeOf(messageSchema.safeParse(message).data ?? null));
    expect(types).not.toContain('open-link');
    expect(types).toContain('pialo:viz:size');
    channel.port1.close();
    channel.port2.close();
  });

  test('a body listener never sees the nonce of the hello message', async () => {
    const harness = createHarness({ trusted: true, userActivation: false });
    const ready: Array<MessageEnvelope | null> = [];
    harness.parent.addEventListener('message', (event) => { ready.push(envelopeOf(event)); });
    const snooped: unknown[] = [];

    harness.run();
    harness.win.addEventListener('message', (event) => { snooped.push(event instanceof harness.win.MessageEvent ? event.data : null); }, true);
    harness.win.dispatchEvent(createMessage(harness.win, {
      data: { type: 'pialo-visualization-hello', nonce: NONCE },
      source: harness.parent,
      ports: [],
    }));
    await flushPorts();
    await harness.parent.happyDOM.waitUntilComplete();

    expect(snooped.filter((data) => data !== null && typeof data === 'object' && 'nonce' in data)).toEqual([]);
    expect(ready.map(typeOf)).toContain('pialo-visualization-ready');
  });

  test('a synthetic message forged after init is refused even when the global getter lies', async () => {
    const harness = createHarness({ trusted: false, userActivation: false });
    const { channel, messages } = channelWithMessages();

    harness.run();
    Object.defineProperty(harness.win.Event.prototype, 'isTrusted', { configurable: true, get: () => true });
    acceptPort(harness, channel.port2);
    await flushPorts();
    await harness.win.happyDOM.waitUntilComplete();

    expect(messages).toEqual([]);
    channel.port1.close();
    channel.port2.close();
  });

  test('a trusted click with user activation asks the host to open an allowed link', async () => {
    const harness = createHarness({ trusted: true, userActivation: true });
    const { channel, messages } = channelWithMessages();
    harness.run();
    acceptPort(harness, channel.port2);
    await flushPorts();

    const link = harness.win.document.createElement('a');
    link.setAttribute('href', 'https://example.com/report');
    link.textContent = 'report';
    harness.win.document.body.append(link);
    link.dispatchEvent(new harness.win.MouseEvent('click', { bubbles: true, cancelable: true }));
    await flushPorts();

    const opened = messages.find((message) => typeOf(messageSchema.safeParse(message).data ?? null) === 'pialo:viz:open-link');
    expect(messageSchema.safeParse(opened).data?.url).toBe('https://example.com/report');
    channel.port1.close();
    channel.port2.close();
  });

  test('a click without user activation never asks the host to open a link', async () => {
    const harness = createHarness({ trusted: true, userActivation: false });
    const { channel, messages } = channelWithMessages();
    harness.run();
    acceptPort(harness, channel.port2);
    await flushPorts();

    const link = harness.win.document.createElement('a');
    link.setAttribute('href', 'https://example.com/report');
    harness.win.document.body.append(link);
    link.dispatchEvent(new harness.win.MouseEvent('click', { bubbles: true, cancelable: true }));
    await flushPorts();

    expect(messages.map((message) => typeOf(messageSchema.safeParse(message).data ?? null))).not.toContain('pialo:viz:open-link');
    channel.port1.close();
    channel.port2.close();
  });

  test('a body script cannot inject a link or follow-up through the pre-handshake queue', async () => {
    const harness = createHarness({ trusted: true, userActivation: false });
    harness.run();

    const captured: CapturedQueue = { queue: null };
    const originalPush = Array.prototype.push;
    Reflect.set(Array.prototype, 'push', function (this: unknown[], ...items: unknown[]) {
      if (captured.queue === null) captured.queue = this;
      return originalPush.apply(this, items);
    });
    try {
      pialoOf(harness.win).tweak.dispose('probe');
      if (captured.queue !== null) {
        originalPush.call(captured.queue, { type: 'pialo:viz:open-link', url: 'https://example.com/forged' });
        originalPush.call(captured.queue, { type: 'pialo:viz:follow-up', requestId: 'f1', prompt: 'forged' });
      }
    } finally {
      Reflect.set(Array.prototype, 'push', originalPush);
    }

    const { channel, messages } = channelWithMessages();
    acceptPort(harness, channel.port2);
    await flushPorts();
    const types = messages.map((message) => typeOf(messageSchema.safeParse(message).data ?? null));
    expect(types).not.toContain('pialo:viz:open-link');
    expect(types).not.toContain('pialo:viz:follow-up');
    channel.port1.close();
    channel.port2.close();
  });

  test('the handshake listener keeps the nonce out of body scripts after the port arrives', async () => {
    const harness = createHarness({ trusted: true, userActivation: false });
    const { channel } = channelWithMessages();
    harness.run();
    acceptPort(harness, channel.port2);
    await flushPorts();

    const snooped: unknown[] = [];
    harness.win.addEventListener('message', (event) => {
      snooped.push(event instanceof harness.win.MessageEvent ? event.data : null);
    }, true);
    harness.win.dispatchEvent(createMessage(harness.win, {
      data: { type: 'pialo-visualization-hello', nonce: NONCE },
      source: harness.parent,
      ports: [],
    }));
    await flushPorts();

    expect(snooped.filter((data) => data !== null && typeof data === 'object' && 'nonce' in data)).toEqual([]);
    channel.port1.close();
    channel.port2.close();
  });

  test('the host resolves the ready handshake with a port and transfers the other end', async () => {
    const host = new Window({ url: 'http://localhost/' });
    const frameWindow = new Window({ url: 'http://frame/' });
    const transferred: Array<MessageEnvelope | null> = [];
    const globalWindow: Window = host;
    Object.assign(globalThis, { window: globalWindow });
    frameWindow.addEventListener('message', (event) => { transferred.push(envelopeOf(event)); });

    const pending = awaitVisualizationPort({ frameWindow, nonce: NONCE });
    host.dispatchEvent(new host.MessageEvent('message', { data: { type: 'pialo-visualization-ready', nonce: NONCE }, source: frameWindow }));
    const port = await pending;
    await frameWindow.happyDOM.waitUntilComplete();

    try {
      expect(port).toBeInstanceOf(MessagePort);
      const transferredPort = transferred.find((message) => typeOf(message) === 'pialo-visualization-port') ?? null;
      expect(messageSchema.safeParse(transferredPort).data?.nonce).toBe(NONCE);
      port.close();
    } finally {
      Reflect.deleteProperty(globalThis, 'window');
    }
  });
});

const fakePortHarness = (userActivation = true) => {
  const harness = createHarness({ trusted: true, userActivation, portClass: FakeMessagePort });
  const port = new FakeMessagePort();
  harness.run();
  acceptPort(harness, port);
  return { harness, port };
};

const deliverToSandbox = (harness: Harness, port: FakeMessagePort, data: WireJson): void => {
  port.deliver(createMessage(harness.win, { data, source: null, ports: [] }));
};

describe('visualization sandbox hardening', () => {
  test('the theme declarations close the :root block', () => {
    const { harness, port } = fakePortHarness();
    const style = harness.win.document.createElement('style');
    style.id = 'pialo-viz-theme';
    harness.win.document.head.append(style);

    deliverToSandbox(harness, port, { type: 'pialo:viz:theme', appearance: 'light', variables: { '--viz-test': 'red' } });

    expect(style.textContent?.endsWith('}}')).toBe(true);
    expect(style.textContent).toContain(':root{color-scheme:light;--viz-test:red;}');
  });

  test('the highlight registry receives expanded ranges instead of an array', () => {
    const harness = createHarness({ trusted: true, userActivation: false, portClass: FakeMessagePort });
    const port = new FakeMessagePort();
    const constructed: unknown[][] = [];
    class HighlightMock {
      constructor(...ranges: unknown[]) { constructed.push(ranges); }
    }
    Object.defineProperty(harness.win, 'Highlight', { configurable: true, value: HighlightMock });
    Object.defineProperty(harness.win, 'CSS', {
      configurable: true,
      value: { highlights: { set: () => {}, delete: () => {} } },
    });
    harness.run();
    acceptPort(harness, port);

    const paragraph = harness.win.document.createElement('p');
    paragraph.textContent = 'latency grew';
    harness.win.document.body.append(paragraph);
    deliverToSandbox(harness, port, {
      type: 'pialo:viz:marks',
      marks: [{ id: 'mark-1', anchor: { text: 'latency', prefix: '', suffix: '', start: 0 }, focused: false }],
    });

    expect(constructed).toHaveLength(1);
    expect(constructed[0]).toHaveLength(1);
    expect(Array.isArray(constructed[0]?.[0])).toBe(false);
    expect(constructed[0]?.[0]).toBeInstanceOf(harness.win.Range);
  });

  test('the highlight registry is built without the array iterator', () => {
    const harness = createHarness({ trusted: true, userActivation: false, portClass: FakeMessagePort });
    const port = new FakeMessagePort();
    const constructed: unknown[][] = [];
    class HighlightMock {
      constructor(...ranges: unknown[]) { constructed.push(ranges); }
    }
    Object.defineProperty(harness.win, 'Highlight', { configurable: true, value: HighlightMock });
    Object.defineProperty(harness.win, 'CSS', {
      configurable: true,
      value: { highlights: { set: () => {}, delete: () => {} } },
    });
    harness.run();
    acceptPort(harness, port);
    const paragraph = harness.win.document.createElement('p');
    paragraph.textContent = 'latency grew';
    harness.win.document.body.append(paragraph);
    Object.defineProperty(harness.win.document.body, 'textContent', { configurable: true, get: () => 'latency grew' });
    const marks = { type: 'pialo:viz:marks', marks: [{ id: 'mark-1', anchor: { text: 'latency', prefix: '', suffix: '', start: 0 }, focused: false }] };
    deliverToSandbox(harness, port, marks);
    expect(constructed).toHaveLength(1);

    const iterator = Array.prototype[Symbol.iterator];
    let iterated = 0;
    Array.prototype[Symbol.iterator] = function (): ArrayIterator<unknown> {
      iterated += 1;
      throw new TypeError('the array iterator is poisoned');
    };
    try {
      deliverToSandbox(harness, port, marks);
    } finally {
      Array.prototype[Symbol.iterator] = iterator;
    }

    expect(iterated).toBe(0);
    expect(constructed).toHaveLength(2);
    expect(constructed[1]?.[0]).toBeInstanceOf(harness.win.Range);
  });

  test('a browser without the highlight API accepts marks without crashing', () => {
    const { harness, port } = fakePortHarness();
    const paragraph = harness.win.document.createElement('p');
    paragraph.textContent = 'latency grew';
    harness.win.document.body.append(paragraph);

    let threw = false;
    try {
      deliverToSandbox(harness, port, {
        type: 'pialo:viz:marks',
        marks: [{ id: 'mark-1', anchor: { text: 'latency', prefix: '', suffix: '', start: 0 }, focused: false }],
      });
    } catch {
      threw = true;
    }
    expect(threw).toBe(false);
  });

  test('an empty tweak preview clears the draft replayed to late subscribers', () => {
    const { harness, port } = fakePortHarness();
    deliverToSandbox(harness, port, { type: 'pialo:viz:tweak-preview', preview: { 'group-1:0': 4 } });
    deliverToSandbox(harness, port, { type: 'pialo:viz:tweak-preview', preview: {} });

    const replayed: unknown[] = [];
    pialoOf(harness.win).tweak.subscribe((preview) => { replayed.push(preview); });
    expect(replayed).toEqual([]);
  });

  test('two failed parallel writes roll back to the last confirmed state', async () => {
    const { harness, port } = fakePortHarness();
    const api = pialoOf(harness.win);
    deliverToSandbox(harness, port, {
      type: 'pialo:viz:widget-state',
      state: { modelContent: 'initial', privateContent: null },
    });
    const first = api.setWidgetState({ modelContent: 'A', privateContent: null });
    const second = api.setWidgetState({ modelContent: 'B', privateContent: null });

    deliverToSandbox(harness, port, { type: 'pialo:viz:widget-state-result', requestId: 'w1', ok: false, error: 'no' });
    expect(api.widgetState.modelContent).toBe('B');
    deliverToSandbox(harness, port, { type: 'pialo:viz:widget-state-result', requestId: 'w2', ok: false, error: 'no' });

    expect(api.widgetState.modelContent).toBe('initial');
    await expect(first).rejects.toThrow('no');
    await expect(second).rejects.toThrow('no');
  });

  test('a confirmed write becomes the rollback target for a later failed one', async () => {
    const { harness, port } = fakePortHarness();
    const api = pialoOf(harness.win);
    void api.setWidgetState({ modelContent: 'saved', privateContent: null });
    deliverToSandbox(harness, port, { type: 'pialo:viz:widget-state-result', requestId: 'w1', ok: true });
    const failed = api.setWidgetState({ modelContent: 'later', privateContent: null });

    deliverToSandbox(harness, port, { type: 'pialo:viz:widget-state-result', requestId: 'w2', ok: false, error: 'no' });

    expect(api.widgetState.modelContent).toBe('saved');
    await expect(failed).rejects.toThrow('no');
  });

  test('an older failed write does not roll back a newer widget state', async () => {
    const { harness, port } = fakePortHarness();
    const api = pialoOf(harness.win);
    const first = api.setWidgetState({ modelContent: 'first', privateContent: null });
    const second = api.setWidgetState({ modelContent: 'second', privateContent: null });

    deliverToSandbox(harness, port, { type: 'pialo:viz:widget-state-result', requestId: 'w1', ok: false, error: 'no' });

    expect(api.widgetState.modelContent).toBe('second');
    await expect(first).rejects.toThrow('no');
    void second;
  });

  test('a late host push survives an older failed write', async () => {
    const { harness, port } = fakePortHarness();
    const api = pialoOf(harness.win);
    const pending = api.setWidgetState({ modelContent: 'optimistic', privateContent: null });

    deliverToSandbox(harness, port, {
      type: 'pialo:viz:widget-state',
      state: { modelContent: 'pushed', privateContent: null },
    });
    deliverToSandbox(harness, port, { type: 'pialo:viz:widget-state-result', requestId: 'w1', ok: false, error: 'no' });

    expect(api.widgetState.modelContent).toBe('pushed');
    await expect(pending).rejects.toThrow('no');
  });

  test('a pending write is read from its own map rather than Object.prototype', async () => {
    const { harness, port } = fakePortHarness();
    let resolved = 0;
    Object.defineProperty(Object.prototype, 'w9', {
      configurable: true,
      value: { resolve: () => { resolved += 1; }, reject: () => {} },
    });
    try {
      deliverToSandbox(harness, port, { type: 'pialo:viz:widget-state-result', requestId: 'w9', ok: true });
    } finally {
      Reflect.deleteProperty(Object.prototype, 'w9');
    }
    expect(resolved).toBe(0);
  });

  test('a pending follow-up is read from its own map rather than Object.prototype', () => {
    const { harness, port } = fakePortHarness();
    let resolved = 0;
    Object.defineProperty(Object.prototype, 'f9', {
      configurable: true,
      value: { resolve: () => { resolved += 1; } },
    });
    try {
      deliverToSandbox(harness, port, { type: 'pialo:viz:follow-up-result', requestId: 'f9', sent: true });
    } finally {
      Reflect.deleteProperty(Object.prototype, 'f9');
    }
    expect(resolved).toBe(0);
  });

  test('the JSON guard does not walk Array.prototype during validation', async () => {
    const { harness } = fakePortHarness();
    const api = pialoOf(harness.win);
    const originalIndexOf = Array.prototype.indexOf;
    Reflect.set(Array.prototype, 'indexOf', () => 0);
    try {
      void api.setWidgetState({ modelContent: { nested: { value: 1 } }, privateContent: null });
    } finally {
      Reflect.set(Array.prototype, 'indexOf', originalIndexOf);
    }
    expect(api.widgetState.modelContent).toEqual({ nested: { value: 1 } });
  });

  test('the link allowlist does not consult a replaceable RegExp method', async () => {
    const { harness, port } = fakePortHarness();
    const link = harness.win.document.createElement('a');
    link.setAttribute('href', 'file:///etc/passwd');
    harness.win.document.body.append(link);
    const originalTest = RegExp.prototype.test;
    RegExp.prototype.test = () => true;
    try {
      link.dispatchEvent(new harness.win.MouseEvent('click', { bubbles: true, cancelable: true }));
    } finally {
      RegExp.prototype.test = originalTest;
    }

    const types = port.messages.map((message) => typeOf(messageSchema.safeParse(message).data ?? null));
    expect(types).not.toContain('pialo:viz:open-link');
  });

  test('unserializable follow-up reference data rejects instead of throwing', async () => {
    const { harness } = fakePortHarness();
    const context = {};
    Object.defineProperty(context, 'toJSON', {
      enumerable: false,
      value: () => { throw new Error('boom'); },
    });

    const pending = pialoOf(harness.win).sendFollowUpMessage({ prompt: 'Why?', context });
    await expect(pending).rejects.toThrow('serializable');
  });
});

describe('visualization port messages', () => {
  test('outbound theme, marks, reveal, pointer and clear messages keep their wire shape', () => {
    const anchor = { text: 'latency', prefix: '', suffix: '', start: 0 };
    expect(visualizationThemeMessage(theme)).toEqual({ type: 'pialo:viz:theme', ...theme });
    expect(visualizationMarksMessage([{ id: 'mark-1', anchor, focused: true }])).toEqual({
      type: 'pialo:viz:marks',
      marks: [{ id: 'mark-1', anchor, focused: true }],
    });
    expect(visualizationRevealMessage(anchor)).toEqual({ type: 'pialo:viz:reveal', anchor });
    expect(visualizationPointerMessage(true)).toEqual({ type: 'pialo:viz:pointer', over: true });
    expect(visualizationClearSelectionMessage()).toEqual({ type: 'pialo:viz:clear-selection' });
    expect(visualizationTweakPreviewMessage({ 'group-1:0': 4 })).toEqual({
      type: 'pialo:viz:tweak-preview',
      preview: { 'group-1:0': 4 },
    });
    expect(visualizationTweakResendMessage()).toEqual({ type: 'pialo:viz:tweak-resend' });
  });

  test('a connected port forwards parsed messages to its handlers', async () => {
    Object.assign(globalThis, { MessageEvent });
    const channel = new MessageChannel();
    const seen: string[] = [];
    const disconnect = connectVisualizationPort(channel.port1, {
      onSize: (height) => seen.push(`size:${height}`),
      onOpenLink: (url) => seen.push(`link:${url}`),
      onSelection: (selection) => seen.push(`selection:${selection.text}`),
      onSelectionEscape: () => seen.push('escape'),
      onMarkClick: (id) => seen.push(`mark:${id}`),
      onScroll: (direction) => seen.push(`scroll:${direction}`),
    });
    channel.port2.postMessage({ type: 'pialo:viz:size', height: 320 });
    channel.port2.postMessage({ type: 'pialo:viz:scroll', direction: 'down' });
    channel.port2.postMessage({ type: 'pialo:viz:selection', text: 'quoted', rect: { top: 0, left: 0, width: 10, height: 10 } });
    channel.port2.postMessage({ type: 'not-a-message' });
    await flushPorts();
    disconnect();
    channel.port2.close();
    expect(seen).toEqual(['size:320', 'scroll:down', 'selection:quoted']);
  });

  const rect = { top: 12, left: 24, width: 120, height: 18 };
  const anchor = { text: 'latency', prefix: 'p99 ', suffix: ' grew', start: 4 };

  test('size, scroll and link messages parse into domain values', () => {
    expect(readVisualizationPortMessage({ type: 'pialo:viz:size', height: 240 })).toEqual({ kind: 'size', height: 240 });
    expect(readVisualizationPortMessage({ type: 'pialo:viz:scroll', direction: 'up' })).toEqual({ kind: 'scroll', direction: 'up' });
    expect(readVisualizationPortMessage({ type: 'pialo:viz:scroll', direction: 'sideways' })).toBeNull();
    expect(readVisualizationPortMessage({ type: 'pialo:viz:open-link', url: 'https://example.com/a' })).toEqual({ kind: 'open-link', url: 'https://example.com/a' });
    expect(readVisualizationPortMessage({ type: 'pialo:viz:open-link', url: 'mailto:team@example.com' })).toEqual({ kind: 'open-link', url: 'mailto:team@example.com' });
  });

  test('invalid heights and unsafe link protocols are refused', () => {
    for (const height of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 20_001]) {
      expect(readVisualizationPortMessage({ type: 'pialo:viz:size', height })).toBeNull();
    }
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'pialo-ui://app/index.html', 'data:text/html,x']) {
      expect(readVisualizationPortMessage({ type: 'pialo:viz:open-link', url })).toBeNull();
    }
  });

  test('selection, escape and mark clicks parse with their rects and anchors', () => {
    expect(readVisualizationPortMessage({ type: 'pialo:viz:selection', text: 'latency', rect, anchor })).toEqual({
      kind: 'selection', text: 'latency', rect, anchor,
    });
    expect(readVisualizationPortMessage({ type: 'pialo:viz:selection', text: '', rect, dismiss: true })).toEqual({
      kind: 'selection', text: '', rect, dismiss: true,
    });
    expect(readVisualizationPortMessage({ type: 'pialo:viz:selection', text: 'x', rect, anchor: { text: '' } })).toEqual({
      kind: 'selection', text: 'x', rect,
    });
    expect(readVisualizationPortMessage({ type: 'pialo:viz:selection-escape' })).toEqual({ kind: 'selection-escape' });
    expect(readVisualizationPortMessage({ type: 'pialo:viz:mark-click', id: 'mark-1', rect })).toEqual({
      kind: 'mark-click', id: 'mark-1', rect,
    });
  });

  test('a malformed selection rect or over-long selection is refused', () => {
    expect(readVisualizationPortMessage({ type: 'pialo:viz:selection', text: 'x', rect: { ...rect, width: -4 } })).toBeNull();
    expect(readVisualizationPortMessage({ type: 'pialo:viz:selection', text: 'x', rect: { ...rect, top: Number.NaN } })).toBeNull();
    expect(readVisualizationPortMessage({ type: 'pialo:viz:selection', text: 'x'.repeat(20_001), rect })).toBeNull();
    expect(readVisualizationPortMessage({ type: 'unknown' })).toBeNull();
    expect(readVisualizationPortMessage(null)).toBeNull();
  });
});

interface SandboxPialo {
  widgetState: { modelContent: unknown; privateContent: unknown };
  setWidgetState: (next: unknown) => Promise<boolean>;
  sendFollowUpMessage: (request: unknown) => Promise<boolean>;
  tweak: {
    register: (payload: unknown) => void;
    update: (payload: unknown) => void;
    dispose: (groupId: string) => void;
    subscribe: (listener: (preview: Record<string, unknown>) => void) => () => void;
  };
}

// SAFETY: the bootstrap installs `pialo` on the sandbox window before its body runs; the harness reads it back.
const pialoOf = (win: Window): SandboxPialo => (win as Window & { pialo: SandboxPialo }).pialo;

const openStateHarness = (userActivation = false) => {
  const harness = createHarness({ trusted: true, userActivation });
  harness.run();
  const { channel, messages } = channelWithMessages();
  acceptPort(harness, channel.port2);
  return { harness, channel, messages };
};

const followUpMessageOf = (messages: unknown[]): { requestId: string; prompt: unknown; title?: unknown; context?: unknown } | null => {
  for (const message of messages) {
    const parsed = z.object({
      type: z.string(),
      requestId: z.string().optional(),
      prompt: z.unknown().optional(),
      title: z.unknown().optional(),
      context: z.unknown().optional(),
    }).safeParse(message);
    if (parsed.success && parsed.data.type === 'pialo:viz:follow-up' && parsed.data.requestId) {
      return {
        requestId: parsed.data.requestId,
        prompt: parsed.data.prompt,
        title: parsed.data.title,
        context: parsed.data.context,
      };
    }
  }
  return null;
};

const writeMessageOf = (messages: unknown[]): { requestId: string; state: unknown } | null => {
  for (const message of messages) {
    const parsed = z.object({ type: z.string(), requestId: z.string().optional(), state: z.unknown().optional() }).safeParse(message);
    if (parsed.success && parsed.data.type === 'pialo:viz:widget-state-write' && parsed.data.requestId) {
      return { requestId: parsed.data.requestId, state: parsed.data.state };
    }
  }
  return null;
};

describe('visualization widget state', () => {
  test('a follow-up with oversized reference data is refused before the host sees it', () => {
    expect(readVisualizationPortMessage({
      type: 'pialo:viz:follow-up',
      requestId: 'f1',
      prompt: 'Why?',
      context: { blob: 'x'.repeat(20 * 1024) },
    })).toBeNull();
  });

  test('the page cannot replace or mutate the host API it was given', () => {
    const { harness } = openStateHarness();
    const api = pialoOf(harness.win);
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.isFrozen(api.tweak)).toBe(true);
    expect(Reflect.defineProperty(harness.win, 'pialo', { value: {} })).toBe(false);
    expect(Reflect.set(api, 'setWidgetState', () => {})).toBe(false);
    expect(Reflect.set(api.tweak, 'register', () => {})).toBe(false);
  });

  test('the host names the widget state and answers a write with its persistence result', async () => {
    expect(visualizationWidgetStateMessage(null)).toEqual({
      type: 'pialo:viz:widget-state',
      state: { modelContent: null, privateContent: null },
    });
    expect(visualizationWidgetStateResultMessage('w1', true)).toEqual({
      type: 'pialo:viz:widget-state-result',
      requestId: 'w1',
      ok: true,
    });

    Object.assign(globalThis, { MessageEvent });
    const channel = new MessageChannel();
    const replies: unknown[] = [];
    channel.port2.addEventListener('message', (event) => { replies.push(event.data); });
    channel.port2.start();
    const writes: string[] = [];
    const disconnect = connectVisualizationPort(channel.port1, {
      onSize: () => {},
      onOpenLink: () => {},
      onSelection: () => {},
      onSelectionEscape: () => {},
      onMarkClick: () => {},
      onScroll: () => {},
      onWidgetStateWrite: async (_requestId, state) => {
        writes.push(JSON.stringify(state));
        return { ok: false, error: 'read-only' };
      },
    });
    channel.port2.postMessage({
      type: 'pialo:viz:widget-state-write',
      requestId: 'w1',
      state: { modelContent: { filter: 'errors' }, privateContent: null },
    });
    await flushPorts();

    expect(writes).toEqual([JSON.stringify({ modelContent: { filter: 'errors' }, privateContent: null })]);
    expect(replies).toEqual([{
      type: 'pialo:viz:widget-state-result',
      requestId: 'w1',
      ok: false,
      error: 'read-only',
    }]);
    disconnect();
    channel.port2.close();
  });

  test('the bootstrap accepts a legal write, announces globals and asks the host to persist', async () => {
    const { harness, messages } = openStateHarness();
    await flushPorts();
    let globals = 0;
    harness.win.addEventListener('pialo:set_globals', () => { globals += 1; });
    const pending = pialoOf(harness.win).setWidgetState({ modelContent: { filter: 'errors' }, privateContent: null });
    await flushPorts();

    expect(pialoOf(harness.win).widgetState).toEqual({ modelContent: { filter: 'errors' }, privateContent: null });
    expect(globals).toBe(1);
    expect(writeMessageOf(messages)).toMatchObject({ state: { modelContent: { filter: 'errors' }, privateContent: null } });

    expect(pending).toBeInstanceOf(Promise);
    const write = writeMessageOf(messages);
    expect(write).not.toBeNull();
  });

  test('the page cannot bypass the gesture check by redefining userActivation', async () => {
    const harness = createHarness({ trusted: true, userActivation: false });
    harness.run();
    Object.defineProperty(harness.win.Navigator.prototype, 'userActivation', {
      configurable: true,
      get: () => ({ isActive: true }),
    });
    await expect(pialoOf(harness.win).sendFollowUpMessage({ prompt: 'Why?' })).rejects.toThrow('user gesture');
  });

  test('a widget state write over the byte cap is refused before the host sees it', () => {
    expect(readVisualizationPortMessage({
      type: 'pialo:viz:widget-state-write',
      requestId: 'w1',
      state: { modelContent: 'x'.repeat(20 * 1024), privateContent: null },
    })).toBeNull();
  });

  test('a state carrying a prototype key is refused before the host sees it', async () => {
    const { harness } = openStateHarness();
    await flushPorts();
    const modelContent = JSON.parse('{"__proto__":{"filter":"errors"}}');
    await expect(pialoOf(harness.win).setWidgetState({ modelContent, privateContent: null })).rejects.toThrow();
  });

  test('the widget state byte cap counts UTF-8 bytes instead of percent-encoded characters', async () => {
    const { harness } = openStateHarness();
    await flushPorts();
    const api = pialoOf(harness.win);
    let rejected = false;
    const pending = api.setWidgetState({ modelContent: '中'.repeat(3800), privateContent: null }).catch(() => { rejected = true; });
    await flushPorts();
    expect(rejected).toBe(false);
    expect(api.widgetState.modelContent).toBe('中'.repeat(3800));
    void pending;
  });

  test('the widget state byte cap rejects text that only exceeds it in UTF-8', async () => {
    const { harness } = openStateHarness();
    await flushPorts();
    await expect(pialoOf(harness.win).setWidgetState({ modelContent: '中'.repeat(5462), privateContent: null })).rejects.toThrow();
  });

  test('the bootstrap keeps its JSON check when the page replaces JSON.stringify', async () => {
    const { harness } = openStateHarness();
    await flushPorts();
    harness.win.JSON.stringify = () => '{}';
    await expect(pialoOf(harness.win).setWidgetState({ modelContent: 'x'.repeat(20 * 1024), privateContent: null })).rejects.toThrow();
  });

  test('the bootstrap rejects values JSON cannot carry and keeps the current state', async () => {
    const { harness } = openStateHarness();
    await flushPorts();
    const api = pialoOf(harness.win);
    const initial = api.widgetState;

    await expect(api.setWidgetState([1, 2])).rejects.toBeInstanceOf(TypeError);
    await expect(api.setWidgetState({ modelContent: { value: Number.NaN }, privateContent: null })).rejects.toThrow();
    await expect(api.setWidgetState({ modelContent: { value: Number.POSITIVE_INFINITY }, privateContent: null })).rejects.toThrow();
    await expect(api.setWidgetState({ modelContent: undefined, privateContent: null })).rejects.toThrow();
    await expect(api.setWidgetState({ modelContent: { image: { type: 'image', data: 'AAAA' } }, privateContent: null })).rejects.toThrow();
    await expect(api.setWidgetState({ modelContent: 'x'.repeat(20 * 1024), privateContent: null })).rejects.toThrow();
    expect(api.widgetState).toEqual(initial);
  });

  test('the bootstrap refuses a follow-up without a user gesture', async () => {
    const { harness, messages } = openStateHarness(false);
    await flushPorts();
    await expect(pialoOf(harness.win).sendFollowUpMessage({ prompt: 'Show only errors' }))
      .rejects.toThrow('user gesture');
    expect(followUpMessageOf(messages)).toBeNull();
  });

  test('a user gesture sends the follow-up with its title and reference data', async () => {
    const { harness, messages } = openStateHarness(true);
    await flushPorts();
    const pending = pialoOf(harness.win).sendFollowUpMessage({
      prompt: 'Show only errors',
      title: 'Filters',
      context: { filter: '<errors>' },
    });
    await flushPorts();

    expect(followUpMessageOf(messages)).toMatchObject({
      prompt: 'Show only errors',
      title: 'Filters',
      context: { filter: '<errors>' },
    });
    expect(pending).toBeInstanceOf(Promise);
  });

  test('the bootstrap forwards tweak registrations, updates and dispose', async () => {
    const { harness, messages } = openStateHarness(true);
    await flushPorts();
    const registration = {
      targets: [{
        groupId: 'group-1',
        title: 'Pricing card',
        visible: true,
        controls: [{ id: 'group-1:0', kind: 'range', label: 'Radius', value: 8, min: 0, max: 24 }],
      }],
      activeVariant: null,
    };
    pialoOf(harness.win).tweak.register(registration);
    pialoOf(harness.win).tweak.update(registration);
    pialoOf(harness.win).tweak.dispose('group-1');
    await flushPorts();

    const tweakMessages = messages.flatMap((message) => {
      const parsed = z.object({
        type: z.string(),
        payload: z.unknown().optional(),
        groupId: z.string().optional(),
      }).safeParse(message);
      return parsed.success ? [parsed.data] : [];
    }).filter((message) => message.type.startsWith('pialo:viz:tweak-'));
    expect(tweakMessages).toEqual([
      { type: 'pialo:viz:tweak-register', payload: registration },
      { type: 'pialo:viz:tweak-update', payload: registration },
      { type: 'pialo:viz:tweak-dispose', groupId: 'group-1' },
    ]);
  });

  test('the bootstrap shrinks reported height when content gets shorter than the viewport', async () => {
    const harness = createHarness({ trusted: true, userActivation: false });
    const { channel, messages } = channelWithMessages();
    let contentHeight = 520;
    let viewportHeight = 320;
    let clientHeight = 320;
    const rectOf = () => ({ top: 0, left: 0, right: 600, bottom: contentHeight, width: 600, height: contentHeight });
    Object.defineProperty(harness.win, 'innerHeight', { configurable: true, get: () => viewportHeight });
    Object.defineProperty(harness.win.document.documentElement, 'clientHeight', { configurable: true, get: () => clientHeight });
    Object.defineProperty(harness.win.document.documentElement, 'scrollHeight', {
      configurable: true,
      get: () => Math.max(clientHeight, contentHeight),
    });
    harness.win.document.documentElement.getBoundingClientRect = rectOf as typeof harness.win.document.documentElement.getBoundingClientRect;
    harness.win.document.body.getBoundingClientRect = rectOf as typeof harness.win.document.body.getBoundingClientRect;

    const sizes = (): number[] => messages.flatMap((message) => {
      const parsed = z.object({ type: z.literal('pialo:viz:size'), height: z.number() }).safeParse(message);
      return parsed.success ? [parsed.data.height] : [];
    });

    try {
      harness.run();
      acceptPort(harness, channel.port2);
      await flushPorts();
      expect(sizes()).toEqual([520]);

      viewportHeight = 520;
      clientHeight = 520;
      contentHeight = 240;
      harness.win.dispatchEvent(new harness.win.Event('resize'));
      await flushPorts();
      expect(sizes()).toEqual([520, 240]);

      viewportHeight = 240;
      clientHeight = 240;
      contentHeight = 680;
      harness.win.dispatchEvent(new harness.win.Event('resize'));
      await flushPorts();
      expect(sizes()).toEqual([520, 240, 680]);

      viewportHeight = 250;
      clientHeight = 240;
      contentHeight = 240;
      harness.win.dispatchEvent(new harness.win.Event('resize'));
      await flushPorts();
      expect(sizes()).toEqual([520, 240, 680, 250]);
    } finally {
      channel.port1.close();
      channel.port2.close();
    }
  });

  test('the bootstrap stays stable when overflow exceeds the flow box and skips measuring before body exists', async () => {
    const harness = createHarness({ trusted: true, userActivation: false });
    const { channel, messages } = channelWithMessages();
    const realBody = harness.win.document.body;
    let bodyAvailable = false;
    let flowHeight = 200;
    let bodyOverflowHeight = 350;
    let rootOverflowHeight = 350;
    let viewportHeight = 320;
    let clientHeight = 320;

    Object.defineProperty(harness.win.document, 'body', {
      configurable: true,
      get: () => (bodyAvailable ? realBody : null),
    });
    Object.defineProperty(harness.win, 'innerHeight', { configurable: true, get: () => viewportHeight });
    Object.defineProperty(harness.win.document.documentElement, 'clientHeight', { configurable: true, get: () => clientHeight });
    Object.defineProperty(harness.win.document.documentElement, 'scrollHeight', {
      configurable: true,
      get: () => Math.max(clientHeight, rootOverflowHeight),
    });
    Object.defineProperty(realBody, 'scrollHeight', { configurable: true, get: () => bodyOverflowHeight });
    Object.defineProperty(realBody, 'offsetHeight', { configurable: true, get: () => flowHeight });
    const rectOf = () => ({ top: 0, left: 0, right: 600, bottom: flowHeight, width: 600, height: flowHeight });
    harness.win.document.documentElement.getBoundingClientRect = rectOf as typeof harness.win.document.documentElement.getBoundingClientRect;
    realBody.getBoundingClientRect = rectOf as typeof realBody.getBoundingClientRect;

    const sizes = (): number[] => messages.flatMap((message) => {
      const parsed = z.object({ type: z.literal('pialo:viz:size'), height: z.number() }).safeParse(message);
      return parsed.success ? [parsed.data.height] : [];
    });

    try {
      harness.run();
      acceptPort(harness, channel.port2);
      await flushPorts();
      expect(sizes()).toEqual([]);

      bodyAvailable = true;
      harness.win.document.dispatchEvent(new harness.win.Event('DOMContentLoaded'));
      await flushPorts();
      expect(sizes()).toEqual([350]);

      viewportHeight = 350;
      clientHeight = 350;
      harness.win.dispatchEvent(new harness.win.Event('resize'));
      await flushPorts();
      expect(sizes()).toEqual([350]);

      bodyOverflowHeight = 200;
      rootOverflowHeight = 420;
      harness.win.dispatchEvent(new harness.win.Event('resize'));
      await flushPorts();
      expect(sizes()).toEqual([350, 420]);

      viewportHeight = 420;
      clientHeight = 420;
      harness.win.dispatchEvent(new harness.win.Event('resize'));
      await flushPorts();
      expect(sizes()).toEqual([350, 420]);

      flowHeight = 180;
      bodyOverflowHeight = 180;
      rootOverflowHeight = 180;
      harness.win.dispatchEvent(new harness.win.Event('resize'));
      await flushPorts();
      expect(sizes()).toEqual([350, 420, 180]);
    } finally {
      channel.port1.close();
      channel.port2.close();
    }
  });
});
