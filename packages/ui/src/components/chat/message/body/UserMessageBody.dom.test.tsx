import React, { act } from 'react';
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { ToolPopupContent } from '../types';

let dom: Window;
const globals = new Map<string, PropertyDescriptor | undefined>();
let host: HTMLDivElement;
let root: ReturnType<typeof import('react-dom/client').createRoot>;
let renderMessageBody: (node: React.ReactNode) => React.ReactElement;
let userRecord: typeof import('@/lib/pi/user-projection').userRecord;
let CONTEXT_METADATA_KEY: typeof import('@/lib/messages/contextParts').CONTEXT_METADATA_KEY;
let UserMessageBody: typeof import('./UserMessageBody').UserMessageBody;

beforeAll(async () => {
  dom = new Window({ url: 'http://localhost' });
  for (const [name, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    Node: dom.Node,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
    HTMLButtonElement: dom.HTMLButtonElement,
    SVGElement: dom.SVGElement,
    Event: dom.Event,
    MouseEvent: dom.MouseEvent,
    PointerEvent: dom.PointerEvent,
    CustomEvent: dom.CustomEvent,
    MutationObserver: dom.MutationObserver,
    ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }

  const [{ createRoot }, { I18nProvider }, { ChildStoreManager }, { SessionMessageLoader }, { SyncContext, SyncRuntimeContext }, markdownLoader, projection, contextParts, bodyModule] = await Promise.all([
    import('react-dom/client'),
    import('@/lib/i18n'),
    import('@/sync/child-store'),
    import('@/sync/session-message-loader'),
    import('@/sync/sync-runtime-context'),
    import('../../markdownRendererLoader'),
    import('@/lib/pi/user-projection'),
    import('@/lib/messages/contextParts'),
    import('./UserMessageBody'),
  ]);

  await markdownLoader.loadMarkdownRendererModule();
  userRecord = projection.userRecord;
  CONTEXT_METADATA_KEY = contextParts.CONTEXT_METADATA_KEY;
  UserMessageBody = bodyModule.UserMessageBody;

  const childStores = new ChildStoreManager();
  const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
  const syncRuntime = {
    directory: '/fixture',
    childStores,
    sdk,
    runtimeKey: 'test',
    messageLoader: new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' }),
    currentDirectory: { get: () => '/fixture', subscribe: () => () => undefined },
  };
  renderMessageBody = (node: React.ReactNode) => (
    <SyncContext.Provider value={syncRuntime}>
      <SyncRuntimeContext.Provider value={syncRuntime}>
        <I18nProvider>{node}</I18nProvider>
      </SyncRuntimeContext.Provider>
    </SyncContext.Provider>
  );

  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterAll(async () => {
  await act(async () => root.unmount());
  host.remove();
  await dom.happyDOM.close();
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

test('cited text and image attachments omit top cards and open their content when their inline chips are clicked', async () => {
  const projected = userRecord(
    {
      role: 'user',
      timestamp: 1,
      content: [
        {
          type: 'text',
          text: 'File: pasted-context-1.txt\n\n第一行粘贴内容\n\n第二行粘贴内容\n\n[pasted-context-1.txt] [image-1.png] 这是为什么',
        },
        {
          type: 'image',
          mimeType: 'image/png',
          data: 'iVBORw0KGgo=',
        },
      ],
      inputDisplay: {
        text: '[pasted-context-1.txt] [image-1.png] 这是为什么',
        imageNames: ['image-1.png'],
        textAttachmentNames: ['pasted-context-1.txt'],
      },
    },
    'session-1',
    'msg-1',
  );

  const popups: ToolPopupContent[] = [];
  await act(async () => {
    root.render(renderMessageBody(
      <UserMessageBody
        parts={projected.parts}
        isMobile={false}
        onShowPopup={(popup) => popups.push(popup)}
      />,
    ));
  });

  expect(host.querySelector('button[aria-label="pasted-context-1.txt"]')).toBeNull();
  expect(host.querySelector('button[aria-label="image-1.png"]')).toBeNull();

  const textChip = host.querySelector<HTMLElement>('[data-attachment-open="pasted-context-1.txt"]');
  const imageChip = host.querySelector<HTMLElement>('[data-attachment-open="image-1.png"]');
  expect(textChip).not.toBeNull();
  expect(imageChip).not.toBeNull();

  await act(async () => {
    textChip?.click();
  });
  expect(popups[0]).toMatchObject({
    open: true,
    title: 'pasted-context-1.txt',
    content: '第一行粘贴内容\n\n第二行粘贴内容',
  });

  await act(async () => {
    imageChip?.click();
  });
  expect(popups[1]).toMatchObject({
    open: true,
    title: 'image-1.png',
    image: {
      url: 'data:image/png;base64,iVBORw0KGgo=',
      mimeType: 'image/png',
      filename: 'image-1.png',
    },
  });
});

test('clicking an attachment chip inside a comment context opens the attachment without drawing a top card', async () => {
  const popups: ToolPopupContent[] = [];
  await act(async () => {
    root.render(renderMessageBody(
      <UserMessageBody
        parts={[
          {
            id: 'ctx-1',
            sessionID: 'session-1',
            messageID: 'msg-2',
            type: 'text',
            text: 'fallback',
            metadata: {
              [CONTEXT_METADATA_KEY]: {
                kind: 'code-comment',
                source: 'file',
                fileLabel: 'app.ts',
                startLine: 1,
                endLine: 1,
                language: 'ts',
                code: 'const x = 1;',
                text: 'look at [shot.png]',
              },
            },
          },
          {
            id: 'file-1',
            sessionID: 'session-1',
            messageID: 'msg-2',
            type: 'file',
            mime: 'image/png',
            filename: 'shot.png',
            url: 'data:image/png;base64,iVBORw0KGgo=',
          },
        ]}
        isMobile={false}
        onShowPopup={(popup) => popups.push(popup)}
      />,
    ));
  });

  expect(host.querySelector('button[aria-label="shot.png"]')).toBeNull();
  const commentChip = host.querySelector<HTMLElement>('[data-attachment-open="shot.png"]');
  expect(commentChip).not.toBeNull();
  expect(commentChip?.closest('[role="button"]')).toBeNull();

  await act(async () => {
    commentChip?.click();
  });
  expect(popups[0]).toMatchObject({
    open: true,
    title: 'shot.png',
    image: {
      url: 'data:image/png;base64,iVBORw0KGgo=',
      mimeType: 'image/png',
      filename: 'shot.png',
    },
  });
});

test('opening an uncited top image card still includes cited inline images in the gallery', async () => {
  const popups: ToolPopupContent[] = [];
  await act(async () => {
    root.render(renderMessageBody(
      <UserMessageBody
        parts={[
          {
            id: 't1',
            sessionID: 'session-1',
            messageID: 'msg-3',
            type: 'text',
            text: 'see [cited.png]',
          },
          {
            id: 'f1',
            sessionID: 'session-1',
            messageID: 'msg-3',
            type: 'file',
            mime: 'image/png',
            filename: 'cited.png',
            url: 'data:image/png;base64,aaaa',
          },
          {
            id: 'f2',
            sessionID: 'session-1',
            messageID: 'msg-3',
            type: 'file',
            mime: 'image/png',
            filename: 'uncited.png',
            url: 'data:image/png;base64,bbbb',
          },
        ]}
        isMobile={false}
        onShowPopup={(popup) => popups.push(popup)}
      />,
    ));
  });

  expect(host.querySelector('button[aria-label="cited.png"]')).toBeNull();
  const topImageCard = host.querySelector<HTMLButtonElement>('button[aria-label="uncited.png"]');
  expect(topImageCard).not.toBeNull();

  await act(async () => {
    topImageCard?.click();
  });
  expect(popups[0]?.image?.gallery?.map((item) => item.filename)).toEqual(['cited.png', 'uncited.png']);
  expect(popups[0]?.image?.index).toBe(1);
});

test('user message actions expose rollback on desktop and mobile sheet, and hide it in peek mode', async () => {
  const { TooltipProvider } = await import('@/components/ui/tooltip');
  const { ChatSurfaceContext } = await import('@/components/chat/chatSurfaceContextValue');
  let revertCalls = 0;

  await act(async () => {
    root.render(renderMessageBody(
      <TooltipProvider>
        <UserMessageBody
          parts={[]}
          isMobile={false}
          userMessagePart="actions"
          onRevertMessage={() => { revertCalls += 1; }}
          onShowPopup={() => undefined}
        />
      </TooltipProvider>,
    ));
  });
  const desktopButton = host.querySelector<HTMLButtonElement>('button[aria-label="Roll back to here"]');
  expect(desktopButton).not.toBeNull();
  await act(async () => desktopButton?.click());
  expect(revertCalls).toBe(1);

  await act(async () => {
    root.render(renderMessageBody(
      <TooltipProvider>
        <UserMessageBody
          parts={[]}
          isMobile={true}
          userMessagePart="actions"
          onRevertMessage={() => { revertCalls += 1; }}
          onShowPopup={() => undefined}
        />
      </TooltipProvider>,
    ));
  });
  const moreButton = host.querySelector<HTMLButtonElement>('button[aria-label="More actions"]');
  expect(moreButton).not.toBeNull();
  await act(async () => moreButton?.click());
  const mobileRow = [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find((candidate) => candidate.textContent?.includes('Roll back to here'));
  expect(mobileRow ?? null).not.toBeNull();
  await act(async () => mobileRow?.click());
  expect(revertCalls).toBe(2);

  await act(async () => {
    root.render(renderMessageBody(
      <TooltipProvider>
        <ChatSurfaceContext.Provider value="peek">
          <UserMessageBody
            parts={[]}
            isMobile={false}
            userMessagePart="actions"
            onRevertMessage={() => { revertCalls += 1; }}
            onShowPopup={() => undefined}
          />
        </ChatSurfaceContext.Provider>
      </TooltipProvider>,
    ));
  });
  expect(host.querySelector('button[aria-label="Roll back to here"]')).toBeNull();
});
