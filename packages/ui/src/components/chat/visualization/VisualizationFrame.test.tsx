import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { VisualizationResolveResponse } from '@pialo/contracts';
import type { Part, TextPart } from '@/lib/pi/model';
import type { VisualizationHandshakeMessage } from './visualizationBridge';

const windowInstance = new Window({ url: 'https://app.test' });
Object.assign(globalThis, {
  window: windowInstance,
  document: windowInstance.document,
  navigator: windowInstance.navigator,
  HTMLElement: windowInstance.HTMLElement,
  Element: windowInstance.Element,
  Node: windowInstance.Node,
  NodeList: windowInstance.NodeList,
  Event: windowInstance.Event,
  CustomEvent: windowInstance.CustomEvent,
  MouseEvent: windowInstance.MouseEvent,
  KeyboardEvent: windowInstance.KeyboardEvent,
  FocusEvent: windowInstance.FocusEvent,
  DOMRect: windowInstance.DOMRect,
  customElements: windowInstance.customElements,
  MutationObserver: windowInstance.MutationObserver,
  CSS: windowInstance.CSS,
  getComputedStyle: windowInstance.getComputedStyle.bind(windowInstance),
  IS_REACT_ACT_ENVIRONMENT: true,
});

const { configureRuntimeUrlResolver } = await import('@/lib/runtime-url');
configureRuntimeUrlResolver({ apiBaseUrl: 'http://localhost' });
// SAFETY: the baseline stub answers every runtime read the imported stores make
// during module evaluation; tests replace it with the resolve spy.
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = input instanceof Request ? input.url : String(input);
  const body = url.includes('/api/fs/home') ? { home: '/home/test' } : {};
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}) as typeof fetch;

interface FakeFrame {
  window: Window;
  posts: Array<{ message: VisualizationHandshakeMessage; transfer: MessagePort[] }>;
  port: MessagePort | null;
}

const fakeFrames = new WeakMap<HTMLIFrameElement, FakeFrame>();

const fakeWindowOf = (frame: HTMLIFrameElement): FakeFrame | null => fakeFrames.get(frame) ?? null;

Object.defineProperty(windowInstance.HTMLIFrameElement.prototype, 'contentWindow', {
  configurable: true,
  get(this: HTMLIFrameElement): Window | null {
    let fake = fakeFrames.get(this);
    if (!fake) {
      const frameWindow = new Window({ url: 'https://frame.test' });
      fake = { window: frameWindow, posts: [], port: null };
      frameWindow.postMessage = (message: VisualizationHandshakeMessage, _target: string, transfer?: Transferable[]) => {
        if (!fake) return;
        const transferPorts = (transfer ?? []).filter((item): item is MessagePort => item instanceof MessagePort);
        fake.posts.push({ message, transfer: transferPorts });
        if (message.type === 'pialo-visualization-port') {
          const received = transferPorts[0];
          if (received) {
            fake.port = received;
            received.start();
          }
        }
      };
      fakeFrames.set(this, fake);
    }
    return fake.window;
  },
});

const { I18nProvider } = await import('@/lib/i18n');
const { VisualizationFrame } = await import('./VisualizationFrame');
const { visualizationFileName, visualizationPartId } = await import('./visualizationFrameModel');
const { MarkdownContent } = await import('@/components/chat/MarkdownRendererImpl');
const { visualizationRefOffsets, visualizationRefsBefore } = await import('@/components/chat/message/visualizationRefOffsets');
const { revealPageAnchor } = await import('@/components/chat/message/pageQuoteBridge');
const { useAssistantRenderedParts } = await import('@/components/chat/message/body/useAssistantRenderedParts');
const { MessageSliceContext } = await import('@/components/chat/message/messageSliceContext');
const { MessageFoldedDividersContext } = await import('@/components/chat/message/messageFoldedDividersContext');

const READY_RESPONSE = {
  status: 'ready' as const,
  html: '<div class="tr-box" style="height:180px">latency</div>',
  title: 'Latency distribution',
  mode: 'regular' as const,
  sourcePath: '/tmp/chart.html',
  snapshotId: 'snapshot-1',
  offlineOnly: false,
  vizAssetsVersion: '1.1.2',
};

type ResolveBody = { directory: string; entryId: string; refIndex: number; path: string };
type PreviewBody = { directory: string; refIndex: number; path: string };
type ResolvePlan = VisualizationResolveResponse | Response;

const json = (body: VisualizationResolveResponse): Response => new Response(JSON.stringify(body), {
  status: 200,
  headers: { 'content-type': 'application/json' },
});

const textPart = (id: string, text: string): TextPart => ({
  type: 'text',
  id,
  text,
  sessionID: 'session',
  messageID: 'message',
  time: { start: 1, end: 2 },
});

const fence = (path: string): string => ['```pialo-visualize', JSON.stringify({ path }), '```'].join('\n');

const flush = async (): Promise<void> => {
  for (let index = 0; index < 6; index += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => { setImmediate(resolve); });
    });
  }
};

const iframeOf = (host: HTMLElement): HTMLIFrameElement | null => host.querySelector('iframe');

const heightOf = (host: HTMLElement): string | undefined => (
  host.querySelector<HTMLElement>('[data-visualization-viewport]')?.style.height
);

const nonceOf = (srcDoc: string): string => {
  const match = /var nonce = "([^"]+)"/.exec(srcDoc);
  if (!match) throw new Error('Missing visualization nonce');
  return match[1] ?? '';
};

const acceptReady = async (iframe: HTMLIFrameElement): Promise<FakeFrame> => {
  const frame = fakeWindowOf(iframe);
  if (!frame) throw new Error('Missing iframe window');
  const nonce = nonceOf(iframe.getAttribute('srcdoc') ?? '');
  await act(async () => {
    windowInstance.dispatchEvent(new windowInstance.MessageEvent('message', {
      source: frame.window,
      data: { type: 'pialo-visualization-ready', nonce },
    }));
    await new Promise<void>((resolve) => { setImmediate(resolve); });
  });
  await flush();
  return frame;
};

let host: HTMLDivElement;
let root: Root;
let fetchSpy: ReturnType<typeof spyOn>;
let resolveBodies: ResolveBody[];
let resolvePlan: (body: ResolveBody) => ResolvePlan;
let previewBodies: PreviewBody[];
let previewPlan: (body: PreviewBody) => ResolvePlan;

beforeEach(async () => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  resolveBodies = [];
  resolvePlan = () => READY_RESPONSE;
  previewBodies = [];
  previewPlan = () => READY_RESPONSE;
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes('/visualizations/preview')) {
      const body: PreviewBody = JSON.parse(String(init?.body ?? '{}'));
      previewBodies.push(body);
      const planned = previewPlan(body);
      return planned instanceof Response ? planned : json(planned);
    }
    if (url.includes('/visualizations/resolve')) {
      const body: ResolveBody = JSON.parse(String(init?.body ?? '{}'));
      resolveBodies.push(body);
      const planned = resolvePlan(body);
      return planned instanceof Response ? planned : json(planned);
    }
    if (url.includes('/api/viz-assets/')) return new Response('.viz{display:block}', { status: 200 });
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  fetchSpy.mockRestore();
});

afterAll(() => {
  windowInstance.close();
});

const render = async (node: React.ReactNode): Promise<void> => {
  await act(async () => root.render(<I18nProvider>{node}</I18nProvider>));
  await flush();
};

let frameKey = 0;

const renderFrame = async (props: Partial<React.ComponentProps<typeof VisualizationFrame>> = {}, viewport = true): Promise<void> => {
  frameKey += 1;
  const frame = (
    <VisualizationFrame
      key={frameKey}
      sessionId="session"
      directory="/project"
      messageId="message"
      entryId="entry-1"
      refIndex={0}
      path="/tmp/chart.html"
      isIncomplete={false}
      {...props}
    />
  );
  await render(viewport ? <div data-chat-viewport="">{frame}</div> : frame);
};

const streamingFrame = (props: Partial<React.ComponentProps<typeof VisualizationFrame>> = {}): React.ReactNode => (
  <div data-chat-viewport="">
    <VisualizationFrame
      key="streaming"
      sessionId="session"
      directory="/project"
      messageId="message"
      entryId="entry-1"
      refIndex={0}
      path="/tmp/chart.html"
      isIncomplete={false}
      {...props}
    />
  </div>
);

describe('visualization frame loading', () => {
  test('waits without previewing or resolving while the fence is incomplete', async () => {
    await renderFrame({ isIncomplete: true });
    expect(resolveBodies).toHaveLength(0);
    expect(previewBodies).toHaveLength(0);
    expect(host.querySelector('[data-visualization-skeleton]')).not.toBeNull();
  });

  test('keeps the skeleton when a preview is refused or reports a missing file', async () => {
    previewPlan = () => new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 });
    await renderFrame({ entryId: undefined });
    expect(previewBodies).toHaveLength(1);
    expect(resolveBodies).toHaveLength(0);
    expect(host.querySelector('[data-visualization-skeleton]')).not.toBeNull();
    expect(host.querySelector('iframe')).toBeNull();
    expect(host.querySelector('[role="status"]')).toBeNull();

    previewPlan = () => ({ status: 'missing', reason: 'gone' });
    await renderFrame({ entryId: undefined });
    expect(previewBodies).toHaveLength(2);
    expect(host.querySelector('[data-visualization-skeleton]')).not.toBeNull();
    expect(host.querySelector('iframe')).toBeNull();
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  test('a preview carries the requested title and mode into the request and the frame', async () => {
    previewPlan = () => ({ ...READY_RESPONSE, title: 'Preview title', mode: 'wide' });
    await render(streamingFrame({ entryId: undefined, requestedTitle: 'Preview title', requestedMode: 'wide' }));
    expect(previewBodies[0]).toEqual({
      directory: '/project',
      refIndex: 0,
      path: '/tmp/chart.html',
      title: 'Preview title',
      mode: 'wide',
    });
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    await acceptReady(iframe);
    const container = host.querySelector('[data-visualization-frame]');
    expect(iframe.getAttribute('title')).toBe('Preview title');
    expect(container?.classList.contains('viz-wide-container')).toBe(true);
  });

  test('swaps a preview for the settled snapshot without remounting an identical document', async () => {
    await render(streamingFrame({ entryId: undefined }));
    expect(previewBodies).toHaveLength(1);
    expect('entryId' in (previewBodies[0] ?? {})).toBe(false);
    expect(resolveBodies).toHaveLength(0);
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    await acceptReady(iframe);
    expect(host.querySelector('[data-visualization-frame]')?.getAttribute('data-visualization-phase')).toBe('ready');
    const previewDoc = iframe.getAttribute('srcdoc');

    await render(streamingFrame({ entryId: 'entry-1' }));
    expect(resolveBodies).toHaveLength(1);
    const settled = iframeOf(host);
    if (!settled) throw new Error('Missing iframe');
    expect(settled).toBe(iframe);
    expect(settled.getAttribute('srcdoc')).toBe(previewDoc);
  });

  test('reloads the frame when the settled snapshot differs from the preview', async () => {
    await render(streamingFrame({ entryId: undefined }));
    const first = iframeOf(host);
    if (!first) throw new Error('Missing iframe');
    await acceptReady(first);
    const previewDoc = first.getAttribute('srcdoc');

    resolvePlan = () => ({ ...READY_RESPONSE, html: '<div class="tr-box" style="height:180px">updated</div>', snapshotId: 'snapshot-2' });
    await render(streamingFrame({ entryId: 'entry-1' }));
    await flush();
    const second = iframeOf(host);
    if (!second) throw new Error('Missing iframe');
    expect(second).not.toBe(first);
    expect(second.getAttribute('srcdoc')).toContain('updated');
    expect(second.getAttribute('srcdoc')).not.toBe(previewDoc);
  });

  test('shows the notice card when the settled resolve fails after a preview', async () => {
    await render(streamingFrame({ entryId: undefined }));
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    await acceptReady(iframe);

    resolvePlan = () => ({ status: 'missing', reason: 'gone' });
    await render(streamingFrame({ entryId: 'entry-1' }));
    await flush();
    expect(host.textContent).toContain('This visualization is no longer available.');
    expect(host.querySelector('iframe')).toBeNull();
  });

  test('renders notice cards for missing, invalid and disabled snapshots', async () => {
    resolvePlan = () => ({ status: 'missing', reason: 'gone' });
    await renderFrame();
    expect(host.textContent).toContain('This visualization is no longer available.');
    expect(host.querySelector('iframe')).toBeNull();
    const statusCard = host.querySelector<HTMLElement>('[role="status"]');
    expect(statusCard?.classList.contains('border')).toBe(true);
    expect(statusCard?.classList.contains('bg-card')).toBe(true);

    resolvePlan = () => ({ status: 'invalid', reason: 'broken' });
    await renderFrame();
    expect(host.textContent).toContain('This visualization could not be displayed.');

    resolvePlan = () => ({ status: 'disabled', reason: 'off' });
    await renderFrame();
    expect(host.textContent).toContain('Visualizations are turned off.');
  });

  test('shows a retry that recovers after a failed resolve', async () => {
    resolvePlan = () => new Response(JSON.stringify({ error: 'exploded' }), { status: 503 });
    await renderFrame();
    const retry = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Try again');
    if (!retry) throw new Error('Missing retry button');
    resolvePlan = () => READY_RESPONSE;
    await act(async () => { retry.click(); });
    await flush();
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    const frameWindow = await acceptReady(iframe);
    expect(frameWindow.port).not.toBeNull();
    expect(host.querySelector('[data-visualization-frame]')?.getAttribute('data-visualization-phase')).toBe('ready');
  });

  test('unmounts the failed iframe when handshake fails so the error card renders without blank space above it', async () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(windowInstance.HTMLIFrameElement.prototype, 'contentWindow');
    let failHello = true;
    Object.defineProperty(windowInstance.HTMLIFrameElement.prototype, 'contentWindow', {
      configurable: true,
      get(this: HTMLIFrameElement): Window | null {
        const win = originalDescriptor?.get?.call(this) as Window | null;
        if (win && failHello) {
          failHello = false;
          const originalPost = win.postMessage;
          win.postMessage = () => {
            win.postMessage = originalPost;
            throw new Error('handshake transport failed');
          };
        }
        return win;
      },
    });
    try {
      await renderFrame();
      expect(host.querySelector('[data-visualization-frame]')?.getAttribute('data-visualization-phase')).toBe('error');
      expect(host.querySelector('iframe')).toBeNull();
      const statusCard = host.querySelector<HTMLElement>('[role="status"]');
      expect(statusCard?.textContent).toContain('The visualization did not finish loading.');
      expect(statusCard?.classList.contains('border')).toBe(true);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(windowInstance.HTMLIFrameElement.prototype, 'contentWindow', originalDescriptor);
      }
    }
  });
});

describe('markdown visualization routing', () => {
  test('only a verified top-level fence becomes a frame', async () => {
    const content = [
      '> ```pialo-visualize',
      '> {"path":"/tmp/quoted.html"}',
      '> ```',
      '',
      '- ```pialo-visualize',
      '  {"path":"/tmp/listed.html"}',
      '  ```',
      '',
      '```pialo-visualize literal',
      '{"path":"/tmp/literal.html"}',
      '```',
      '',
      fence('/tmp/chart.html'),
    ].join('\n');
    await render(
      <MarkdownContent
        content={content}
        sessionId="session"
        entryId="entry-1"
        messageId="message"
        directory="/project"
        settled
        enableFileReferences={false}
      />,
    );
    expect(host.querySelectorAll('[data-visualization-frame]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-tr-code-source]')).toHaveLength(3);
  });

  test('copy and image exports show a title placeholder only for verified fences', async () => {
    const content = [
      '> ```pialo-visualize',
      '> {"path":"/tmp/quoted.html"}',
      '> ```',
      '',
      '```pialo-visualize',
      '{"path":"/tmp/chart.html","title":"Latency distribution"}',
      '```',
    ].join('\n');
    await render(
      <MarkdownContent
        content={content}
        messageId="message"
        directory="/project"
        purpose="copy"
        enableFileReferences={false}
      />,
    );
    expect(host.textContent).toContain('Latency distribution');
    expect(host.textContent).toContain('/tmp/quoted.html');
    expect(host.textContent).not.toContain('"path":"/tmp/chart.html"');
  });

  test('an export keeps its offset after a multi-line bracket math block', async () => {
    const content = [
      '\\[',
      'a',
      '',
      'b',
      '\\]',
      '',
      '```pialo-visualize',
      '{"path":"/tmp/chart.html","title":"Latency distribution"}',
      '```',
    ].join('\n');
    await render(
      <MarkdownContent
        content={content}
        messageId="message"
        directory="/project"
        purpose="copy"
        enableFileReferences={false}
      />,
    );
    expect(host.textContent).toContain('Latency distribution');
    expect(host.textContent).not.toContain('"path":"/tmp/chart.html"');
  });

  test('a live assistant fence previews the work file before the entry id arrives', async () => {
    await render(
      <MarkdownContent
        content={fence('/tmp/chart.html')}
        sessionId="session"
        messageId="message"
        directory="/project"
        mode="streaming"
        isStreaming
        settled={false}
        enableFileReferences={false}
      />,
    );
    expect(host.querySelector('[data-visualization-frame]')).not.toBeNull();
    expect(previewBodies).toHaveLength(1);
    expect(previewBodies[0]?.path).toBe('/tmp/chart.html');
    expect(resolveBodies).toHaveLength(0);
    expect(host.querySelector('[data-visualization-skeleton]')).not.toBeNull();
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    await acceptReady(iframe);
    expect(host.querySelector('[data-visualization-frame]')?.getAttribute('data-visualization-phase')).toBe('ready');
  });

  test('an unclosed fence sends neither a preview nor a resolve request', async () => {
    const partial = ['```pialo-visualize', '{"path":"/tmp/chart.html"}'].join('\n');
    await render(
      <MarkdownContent
        content={partial}
        sessionId="session"
        messageId="message"
        directory="/project"
        mode="streaming"
        isStreaming
        settled={false}
        enableFileReferences={false}
      />,
    );
    expect(previewBodies).toHaveLength(0);
    expect(resolveBodies).toHaveLength(0);
  });

  test('a user message never turns a fence into a frame', async () => {
    await render(
      <MarkdownContent
        content={fence('/tmp/chart.html')}
        messageId="user-message"
        directory="/project"
        literalText
        settled
        enableFileReferences={false}
      />,
    );
    expect(host.querySelector('[data-visualization-frame]')).toBeNull();
    expect(host.querySelectorAll('[data-tr-code-source]')).toHaveLength(1);
  });
});

describe('deterministic refIndex', () => {
  test('renders a fence whose language uses different casing', async () => {
    await render(
      <MarkdownContent
        content={`\`\`\`Pialo-Visualize\n${JSON.stringify({ path: '/tmp/chart.html' })}\n\`\`\``}
        sessionId="session"
        entryId="entry-1"
        messageId="message"
        directory="/project"
        settled
        enableFileReferences={false}
      />,
    );
    expect(host.querySelectorAll('[data-visualization-frame]')).toHaveLength(1);
  });
  test('counts every text block in the unfiltered message and the skipped slice prefix', () => {
    const first = textPart('first', fence('/tmp/one.html'));
    const skippedTool: Part = {
      type: 'tool',
      id: 'tool',
      sessionID: 'session',
      messageID: 'message',
      callID: 'tool',
      tool: 'read',
      state: { status: 'completed', input: {}, output: 'ok', time: { start: 1, end: 2 } },
    };
    const prefixFence = fence('/tmp/two.html');
    const second = textPart('second', `${prefixFence}\n${'x'.repeat(4000)}\n${fence('/tmp/three.html')}`);
    const third = textPart('third', fence('/tmp/four.html'));
    const parts = [first, skippedTool, second, third];
    const offsets = visualizationRefOffsets(parts);

    expect([...offsets.entries()]).toEqual([['first', 0], ['second', 1], ['third', 3]]);
    expect(visualizationRefsBefore(second, prefixFence.length + 10)).toBe(1);
  });

  test('passes the accumulated offset to a reply-only slice and to the resolve request', async () => {
    const first = textPart('first', fence('/tmp/one.html'));
    const tool: Part = {
      type: 'tool',
      id: 'tool',
      sessionID: 'session',
      messageID: 'message',
      callID: 'tool',
      tool: 'read',
      state: { status: 'completed', input: {}, output: 'ok', time: { start: 1, end: 2 } },
    };
    const prefix = `${'x'.repeat(3200)}\n${fence('/tmp/two.html')}\n`;
    const second = textPart('second', `${prefix}${fence('/tmp/three.html')}`);
    let capturedOffset: number | undefined;

    const Harness = () => {
      const nodes = useAssistantRenderedParts({
        messageId: 'message',
        sessionId: 'session',
        entryId: 'entry-1',
        messageParts: [first, tool, second],
        visibleParts: [second],
        messageTextContentRef: React.createRef<HTMLDivElement>(),
        answerSelectionKey: null,
        effectiveStreamPhase: 'completed',
        hasStopFinish: true,
        isLastAssistantInTurn: true,
        turnGroupingContext: undefined,
        showReasoningTraces: false,
        expandedTools: new Set(),
        onToggleTool: () => {},
        onShowPopup: () => {},
        isMobile: false,
        alwaysShowMessageActions: false,
        replyOnly: true,
      });
      React.useEffect(() => {
        const visit = (node: React.ReactNode): void => {
          if (Array.isArray(node)) { node.forEach(visit); return; }
          if (!React.isValidElement<{ part?: Part; vizRefOffset?: number; children?: React.ReactNode }>(node)) return;
          if (node.props.part?.id === 'second') capturedOffset = node.props.vizRefOffset;
          visit(node.props.children);
        };
        visit(nodes);
      });
      return null;
    };

    await render(
      <MessageFoldedDividersContext.Provider value={null}>
        <MessageSliceContext.Provider value={{ from: { partId: 'second', offset: prefix.length }, index: 1, count: 2 }}>
          <Harness />
        </MessageSliceContext.Provider>
      </MessageFoldedDividersContext.Provider>,
    );
    expect(capturedOffset).toBe(2);

    await render(
      <MarkdownContent
        content={second.text.slice(prefix.length)}
        sessionId="session"
        entryId="entry-1"
        messageId="message"
        directory="/project"
        visualizationRefOffset={capturedOffset}
        settled
        enableFileReferences={false}
      />,
    );
    await flush();
    expect(resolveBodies.at(-1)?.refIndex).toBe(2);
    expect(resolveBodies.at(-1)?.path).toBe('/tmp/three.html');
    expect(resolveBodies.at(-1)?.entryId).toBe('entry-1');
  });
});

describe('message port bridge', () => {
  test('transfers the port on ready, survives an Activity hide and keeps link protocols allowlisted', async () => {
    const Activity = React.Activity;
    const frame = (
      <VisualizationFrame
        key="activity-frame"
        sessionId="session"
        directory="/project"
        messageId="message"
        entryId="entry-1"
        refIndex={0}
        path="/tmp/chart.html"
        isIncomplete={false}
      />
    );
    const tree = (mode: 'hidden' | 'visible') => (
      <div data-chat-viewport=""><Activity mode={mode}>{frame}</Activity></div>
    );
    await render(tree('visible'));
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    const frameWindow = await acceptReady(iframe);
    expect(frameWindow.posts.filter((post) => post.message.type === 'pialo-visualization-port')).toHaveLength(1);

    const open = spyOn(windowInstance, 'open').mockImplementation(() => null);
    const port = frameWindow.port;
    if (!port) throw new Error('Missing iframe port');
    await act(async () => {
      port.postMessage({ type: 'pialo:viz:size', height: 456 });
      await new Promise<void>((resolve) => { setImmediate(resolve); });
    });
    expect(heightOf(host)).toBe('456px');
    const viewport = host.querySelector<HTMLElement>('[data-visualization-viewport]');
    expect(/(?:^|\s)(?:border(?:-[^\s]+)?|p[ytb]?-[^\s]+|bg-card)/.test(viewport?.className ?? '')).toBe(false);
    expect(viewport?.parentElement?.getAttribute('data-visualization-frame')).toBe('');

    await act(async () => {
      port.postMessage({ type: 'pialo:viz:open-link', url: 'javascript:alert(1)' });
      await new Promise<void>((resolve) => { setImmediate(resolve); });
    });
    expect(open).not.toHaveBeenCalled();
    await act(async () => {
      port.postMessage({ type: 'pialo:viz:open-link', url: 'https://example.com/docs' });
      await new Promise<void>((resolve) => { setImmediate(resolve); });
    });
    const openCall = open.mock.calls.at(-1);
    expect(openCall?.[0]).toBe('https://example.com/docs');
    expect(openCall?.[1]).toBe('_blank');
    expect(openCall?.[2]).toBe('noopener,noreferrer');
    open.mockRestore();

    await render(tree('hidden'));
    await flush();
    await render(tree('visible'));
    await flush();
    const shownIframe = iframeOf(host);
    if (!shownIframe) throw new Error('Missing iframe after show');
    expect(fakeWindowOf(shownIframe)).toBe(frameWindow);
    expect(frameWindow.posts.filter((post) => post.message.type === 'pialo-visualization-port')).toHaveLength(1);
    await act(async () => {
      port.postMessage({ type: 'pialo:viz:size', height: 500 });
      await new Promise<void>((resolve) => { setImmediate(resolve); });
    });
    expect(heightOf(host)).toBe('500px');
  });

  test('a re-render during the handshake does not restart it', async () => {
    const props = {
      sessionId: 'session',
      directory: '/project',
      messageId: 'message',
      entryId: 'entry-1',
      refIndex: 0,
      path: '/tmp/chart.html',
      isIncomplete: false,
    };
    await render(<div data-chat-viewport=""><VisualizationFrame {...props} /></div>);
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    const frameWindow = fakeWindowOf(iframe);
    if (!frameWindow) throw new Error('Missing frame window');
    const hellos = () => frameWindow.posts.filter((post) => post.message.type === 'pialo-visualization-hello').length;
    expect(hellos()).toBe(1);

    await render(<div data-chat-viewport=""><VisualizationFrame {...props} requestedTitle="Latency distribution" /></div>);
    expect(hellos()).toBe(1);

    const accepted = await acceptReady(iframe);
    expect(accepted.posts.filter((post) => post.message.type === 'pialo-visualization-port')).toHaveLength(1);
  });

  test('a widget state write reaches the store with the returned revision', async () => {
    await renderFrame();
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    const frameWindow = await acceptReady(iframe);
    const port = frameWindow.port;
    if (!port) throw new Error('Missing iframe port');
    const record = {
      sessionId: 'session',
      entryId: 'entry-1',
      refIndex: 0,
      state: { modelContent: { filter: 'errors' }, privateContent: null },
      revision: 2,
      updatedAt: 1,
    };
    const { piClient } = await import('@/lib/pi/client');
    const { useVisualizationStateStore } = await import('@/stores/useVisualizationStateStore');
    useVisualizationStateStore.getState().observe('session');
    const write = spyOn(piClient, 'setVisualizationState').mockResolvedValue(record);
    const replies: unknown[] = [];
    port.addEventListener('message', (event) => { replies.push(event.data); });
    await act(async () => {
      port.postMessage({ type: 'pialo:viz:widget-state-write', requestId: 'w1', state: record.state });
      await new Promise<void>((resolve) => { setImmediate(resolve); });
    });

    expect(useVisualizationStateStore.getState().recordOf('session', 'entry-1', 0)?.revision).toBe(2);
    expect(JSON.stringify(replies)).toContain('"type":"pialo:viz:widget-state-result","requestId":"w1","ok":true');
    write.mockRestore();
  });

});


describe('tweak apply failures', () => {
  test('a failed send shows one error toast', async () => {
    const { useSessionUIStore } = await import('@/sync/session-ui-store');
    const { useVisualizationTweakStore } = await import('@/stores/useVisualizationTweakStore');
    const { getRuntimeKey } = await import('@/lib/runtime-switch');
    const { piClient } = await import('@/lib/pi/client');
    const { toast } = await import('sonner');
    useSessionUIStore.setState({ currentSessionId: 'session' });
    await renderFrame();
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    const frameWindow = await acceptReady(iframe);
    const port = frameWindow.port;
    if (!port) throw new Error('Missing iframe port');
    await act(async () => {
      port.postMessage({
        type: 'pialo:viz:tweak-register',
        payload: {
          targets: [{
            groupId: 'card',
            title: 'Pricing card',
            visible: true,
            controls: [{ id: 'card:0', kind: 'range', label: 'Radius', value: 8, min: 0, max: 24, step: 1, unit: 'px' }],
          }],
          activeVariant: null,
        },
      });
      await new Promise<void>((resolve) => { setImmediate(resolve); });
    });
    await flush();
    const partId = visualizationPartId('message', 0);
    act(() => { useVisualizationTweakStore.getState().setEdit(partId, 'card:0', 14, getRuntimeKey()); });
    const trigger = host.querySelector<HTMLButtonElement>('[data-tweak-trigger]');
    if (!trigger) throw new Error('Missing tweak trigger');
    await act(async () => { trigger.click(); });
    await flush();
    const apply = document.querySelector<HTMLButtonElement>('[data-tweak-action="apply"]');
    if (!apply) throw new Error('Missing apply button');
    expect(apply.disabled).toBe(false);

    const send = spyOn(piClient, 'sendMessage').mockRejectedValue(new Error('offline'));
    const error = spyOn(toast, 'error').mockImplementation(() => '');
    try {
      await act(async () => { apply.click(); });
      await flush();
      const sendButton = document.querySelector<HTMLButtonElement>('[data-slot="dialog-footer"] button:last-child');
      if (!sendButton) throw new Error('Missing send button');
      await act(async () => {
        sendButton.click();
        await new Promise<void>((resolve) => { setImmediate(resolve); });
      });
      await flush();
      expect(send).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledTimes(1);
    } finally {
      send.mockRestore();
      error.mockRestore();
      useSessionUIStore.setState({ currentSessionId: null });
    }
  });
});

describe('hover toolbar', () => {
  test('keeps its hidden row above the card and only reveals from that row on hover, focus or an open popover', async () => {
    await renderFrame();
    expect(host.querySelector('[data-visualization-toolbar]')).toBeNull();
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    await acceptReady(iframe);

    const container = host.querySelector('[data-visualization-frame]');
    const row = container?.querySelector<HTMLElement>('[data-visualization-toolbar-row]');
    const toolbar = host.querySelector<HTMLElement>('[data-visualization-toolbar]');
    if (!container || !row || !toolbar) throw new Error('Missing toolbar');
    expect(container.classList.contains('group/viz')).toBe(true);
    expect(row.classList.contains('group/toolbar')).toBe(true);
    for (const className of [
      'opacity-0',
      'pointer-events-none',
      'transition-opacity',
      'duration-150',
      'delay-[400ms]',
      'motion-reduce:transition-none',
    ]) {
      expect(toolbar.classList.contains(className)).toBe(true);
    }
    expect(toolbar.classList.contains('absolute')).toBe(false);
    for (const className of [
      'group-hover/toolbar:pointer-fine:opacity-100',
      'group-hover/toolbar:pointer-fine:delay-150',
      'group-has-[:focus-visible]/viz:opacity-100',
      'group-has-[:focus-visible]/viz:delay-0',
      'group-has-[[data-tweak-trigger][aria-expanded=true]]/viz:opacity-100',
      'group-has-[[data-tweak-trigger][aria-expanded=true]]/viz:delay-0',
      'pointer-coarse:data-[open=false]:hidden',
      'pointer-coarse:data-[open=true]:opacity-100',
      'pointer-coarse:data-[open=true]:delay-0',
    ]) {
      expect(toolbar.classList.contains(className)).toBe(true);
    }
    expect(toolbar.classList.contains('group-hover/viz:opacity-100')).toBe(false);
    expect(toolbar.classList.contains('group-has-[[aria-expanded=true]]/viz:opacity-100')).toBe(false);
    expect(toolbar.classList.contains('pointer-coarse:opacity-100')).toBe(false);
    expect(toolbar.getAttribute('data-open')).toBe('false');
    const viewport = container.querySelector('[data-visualization-viewport]');
    expect(row.nextElementSibling).toBe(viewport);
    expect(row.contains(toolbar)).toBe(true);

    const fullscreen = toolbar.querySelector<HTMLButtonElement>('button[aria-label="Open full screen"]');
    if (!fullscreen) throw new Error('Missing fullscreen button');
    fullscreen.focus();
    expect(document.activeElement).toBe(fullscreen);
  });

  test('shows no title text and gives coarse pointers a toggle that opens the toolbar', async () => {
    await renderFrame();
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    await acceptReady(iframe);

    expect(host.textContent).not.toContain('Latency distribution');
    const row = host.querySelector('[data-visualization-toolbar-row]');
    const toolbar = host.querySelector<HTMLElement>('[data-visualization-toolbar]');
    const toggle = host.querySelector<HTMLButtonElement>('[data-visualization-toolbar-toggle]');
    if (!row || !toolbar || !toggle) throw new Error('Missing toolbar toggle');
    expect(toggle.parentElement).toBe(row);
    expect(toggle.classList.contains('hidden')).toBe(true);
    expect(toggle.classList.contains('inline-flex')).toBe(false);
    expect(toggle.classList.contains('pointer-coarse:inline-flex')).toBe(true);
    expect(toggle.getAttribute('aria-label')).toBe('More actions');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.hasAttribute('aria-pressed')).toBe(false);
    expect(toggle.getAttribute('aria-controls')).toBe(toolbar.id);

    await act(async () => { toggle.click(); });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.classList.contains('bg-interactive-selection')).toBe(true);
    expect(toolbar.getAttribute('data-open')).toBe('true');

    await act(async () => { toggle.click(); });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.classList.contains('bg-interactive-selection')).toBe(false);
    expect(toolbar.getAttribute('data-open')).toBe('false');
  });
});

describe('fullscreen, wide mode, source and export', () => {
  const anchor = { text: 'latency', prefix: '', suffix: '', start: 0 };

  test('closing the fullscreen mirror keeps the inline quote registration', async () => {
    await renderFrame();
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    await acceptReady(iframe);
    const partId = visualizationPartId('message', 0);
    expect(revealPageAnchor(partId, anchor)).toBe(true);
    const inlineHeight = heightOf(host);

    const fullscreen = host.querySelector<HTMLButtonElement>('button[aria-label="Open full screen"]');
    if (!fullscreen) throw new Error('Missing fullscreen button');
    await act(async () => { fullscreen.click(); });
    await flush();
    expect(document.querySelector('[data-slot="dialog-content"]')).not.toBeNull();

    const close = document.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]');
    if (!close) throw new Error('Missing close button');
    await act(async () => { close.click(); });
    await flush();
    expect(revealPageAnchor(partId, anchor)).toBe(true);
    expect(heightOf(host)).toBe(inlineHeight);
  });

  test('the fullscreen title keeps the close button clear of a right-to-left title', async () => {
    await renderFrame();
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    await acceptReady(iframe);

    const fullscreen = host.querySelector<HTMLButtonElement>('button[aria-label="Open full screen"]');
    if (!fullscreen) throw new Error('Missing fullscreen button');
    await act(async () => { fullscreen.click(); });
    await flush();

    const heading = document.querySelector('[data-slot="dialog-title"]');
    if (heading === null) throw new Error('Missing dialog title');
    expect(heading.getAttribute('dir')).toBeNull();
    expect(heading.querySelector('span[dir="auto"]')?.textContent).toBe('Latency distribution');
  });

  test('the fullscreen mirror hands its port to the document it renders', async () => {
    await renderFrame();
    const inline = iframeOf(host);
    if (!inline) throw new Error('Missing iframe');
    await acceptReady(inline);

    const fullscreen = host.querySelector<HTMLButtonElement>('button[aria-label="Open full screen"]');
    if (!fullscreen) throw new Error('Missing fullscreen button');
    await act(async () => { fullscreen.click(); });
    await flush();

    const dialog = document.querySelector('[data-slot="dialog-content"]');
    const mirror = dialog?.querySelector<HTMLIFrameElement>('iframe') ?? null;
    if (!mirror) throw new Error('Missing mirror iframe');
    expect(mirror.parentElement?.classList.contains('border')).toBe(false);
    expect(mirror.parentElement?.classList.contains('bg-card')).toBe(false);
    expect(nonceOf(mirror.getAttribute('srcdoc') ?? '')).toBe(nonceOf(inline.getAttribute('srcdoc') ?? ''));

    const mirrorWindow = await acceptReady(mirror);
    expect(mirrorWindow.port).not.toBeNull();
    expect(dialog?.textContent).not.toContain('chat.visualize.failed');
  });

  test('the fullscreen mirror can write widget state and ask for a follow-up', async () => {
    const { piClient } = await import('@/lib/pi/client');
    const { useSessionUIStore } = await import('@/sync/session-ui-store');
    useSessionUIStore.setState({ currentSessionId: 'session' });
    const write = spyOn(piClient, 'setVisualizationState').mockResolvedValue({
      sessionId: 'session',
      entryId: 'entry-1',
      refIndex: 0,
      state: { modelContent: { filter: 'errors' }, privateContent: null },
      revision: 3,
      updatedAt: 1,
    });
    const send = spyOn(piClient, 'sendMessage').mockResolvedValue('message-id');
    try {
      await renderFrame();
      const inline = iframeOf(host);
      if (!inline) throw new Error('Missing iframe');
      await acceptReady(inline);

      const fullscreen = host.querySelector<HTMLButtonElement>('button[aria-label="Open full screen"]');
      if (!fullscreen) throw new Error('Missing fullscreen button');
      await act(async () => { fullscreen.click(); });
      await flush();
      const dialog = document.querySelector('[data-slot="dialog-content"]');
      const mirror = dialog?.querySelector<HTMLIFrameElement>('iframe') ?? null;
      if (!mirror) throw new Error('Missing mirror iframe');
      const mirrorWindow = await acceptReady(mirror);
      const mirrorPort = mirrorWindow.port;
      if (!mirrorPort) throw new Error('Missing mirror port');
      const replies: unknown[] = [];
      mirrorPort.addEventListener('message', (event) => { replies.push(event.data); });

      await act(async () => {
        mirrorPort.postMessage({
          type: 'pialo:viz:widget-state-write',
          requestId: 'w1',
          state: { modelContent: { filter: 'errors' }, privateContent: null },
        });
        await new Promise<void>((resolve) => { setImmediate(resolve); });
      });
      expect(write).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(replies)).toContain('"ok":true');

      await act(async () => {
        mirrorPort.postMessage({ type: 'pialo:viz:follow-up', requestId: 'f1', prompt: 'Why is it slow?' });
        await new Promise<void>((resolve) => { setImmediate(resolve); });
      });
      expect(document.querySelector('textarea')?.value).toContain('Why is it slow?');
      const sendButton = [...document.querySelectorAll('button')].find((button) => button.textContent?.includes('Send'));
      await act(async () => {
        sendButton?.click();
        await new Promise<void>((resolve) => { setImmediate(resolve); });
      });
      expect(send).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(replies)).toContain('"type":"pialo:viz:follow-up-result","requestId":"f1","sent":true');
    } finally {
      write.mockRestore();
      send.mockRestore();
      useSessionUIStore.setState({ currentSessionId: null });
    }
  });

  test('toggles the wide canvas and keeps the viewport flag counted', async () => {
    resolvePlan = () => ({ ...READY_RESPONSE, mode: 'wide' });
    await renderFrame();
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    await acceptReady(iframe);
    const frame = host.querySelector<HTMLElement>('[data-visualization-frame]');
    const viewport = host.querySelector<HTMLElement>('[data-chat-viewport]');
    if (!frame || !viewport) throw new Error('Missing visualization frame or viewport');
    expect(frame.classList.contains('viz-wide-container')).toBe(true);
    expect(viewport.getAttribute('data-has-wide-viz')).toBe('true');

    const regular = host.querySelector<HTMLButtonElement>('button[aria-label="Standard width"]');
    if (!regular) throw new Error('Missing standard-width button');
    await act(async () => { regular.click(); });
    expect(frame.classList.contains('viz-wide-container')).toBe(false);
    expect(viewport.getAttribute('data-has-wide-viz')).toBeNull();

    const wide = host.querySelector<HTMLButtonElement>('button[aria-label="Wide layout"]');
    if (!wide) throw new Error('Missing wide button');
    await act(async () => { wide.click(); });
    expect(frame.classList.contains('viz-wide-container')).toBe(true);
    expect(viewport.getAttribute('data-has-wide-viz')).toBe('true');

    await act(async () => { root.render(<I18nProvider>{null}</I18nProvider>); });
    expect(viewport.getAttribute('data-has-wide-viz')).toBeNull();
  });

  test('shows the snapshot source and exports an offline standalone document', async () => {
    await renderFrame({ requestedTitle: 'Latency distribution' });
    const iframe = iframeOf(host);
    if (!iframe) throw new Error('Missing iframe');
    await acceptReady(iframe);

    const source = host.querySelector<HTMLButtonElement>('button[aria-label="View source"]');
    if (!source) throw new Error('Missing source button');
    await act(async () => { source.click(); });
    await flush();
    const sourceText = document.querySelector('[data-slot="dialog-content"] pre')?.textContent ?? '';
    expect(sourceText).toContain('class="tr-box"');
    const closeSource = document.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]');
    if (closeSource) await act(async () => { closeSource.click(); });
    await flush();

    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const originalClick = windowInstance.HTMLAnchorElement.prototype.click;
    const saved: File[] = [];
    URL.createObjectURL = (blob: Blob) => {
      if (blob instanceof File) saved.push(blob);
      return 'blob:visualization';
    };
    URL.revokeObjectURL = () => {};
    windowInstance.HTMLAnchorElement.prototype.click = () => {};
    try {
      const download = host.querySelector<HTMLButtonElement>('button[aria-label="Download as HTML"]');
      if (!download) throw new Error('Missing download button');
      await act(async () => { download.click(); });
      await flush();
      const file = saved[0];
      if (!file) throw new Error('Missing saved file');
      expect(file.name).toBe('Latency distribution.html');
      const html = await file.text();
      expect(html).toContain('default-src \'none\'');
      expect(html).not.toContain('https://esm.sh');
      expect(html).toContain('latency');
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
      windowInstance.HTMLAnchorElement.prototype.click = originalClick;
    }
  });

  test('names an untitled export safely', () => {
    expect(visualizationFileName('a/b: c')).toBe('a-b- c.html');
    expect(visualizationFileName('')).toBe('visualization.html');
    expect(visualizationFileName('Chart.HTML')).toBe('Chart.HTML');
  });
});
