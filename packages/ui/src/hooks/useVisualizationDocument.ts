import * as React from 'react';
import type {
  TweakRegistrationMessage,
  TweakValue,
  VisualizationMode,
  VisualizationResolveResponse,
  VisualizationStateRecord,
  VisualizationWidgetStatePayload,
} from '@pialo/contracts';

import type { ChatQuoteAnchor } from '@/lib/chatQuoteAnchor';
import { openExternalUrl } from '@/lib/url';
import { loadVisualizationModuleDataUrls, loadVisualizationShellAssets, type VisualizationShellAssets } from '@/lib/pi/visualize-assets';
import { collectUsedVizSpecifiers } from '@/components/chat/visualization/exportModules';
import { previewVisualization, resolveVisualization } from '@/lib/pi/visualize-client';
import { withAbortDeadline } from '@/lib/timing/withAbortDeadline';
import { dispatchFrameScroll } from '@/components/chat/lib/scroll/timelineScrollIntent';
import { dispatchFrameSelection, type FrameSelection } from '@/components/chat/message/frameSelection';
import {
  clearOtherPageSelections,
  notifyPageMarkClick,
  registerPageFrame,
  type PageFrameHandle,
  type PageQuoteMark,
} from '@/components/chat/message/pageQuoteBridge';
import { useChatQuoteHighlightApi } from '@/components/chat/hooks/chatQuoteHighlightStore';
import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import {
  VISUALIZATION_MAX_HEIGHT,
  attachVisualizationPort,
  awaitVisualizationPort,
  visualizationClearSelectionMessage,
  visualizationMarksMessage,
  visualizationPointerMessage,
  visualizationRevealMessage,
  visualizationThemeMessage,
  visualizationTweakPreviewMessage,
  visualizationTweakResendMessage,
  visualizationWidgetStateMessage,
  type VisualizationBridgeHandlers,
  type VisualizationFollowUpInput,
  type VisualizationSelection,
} from '@/components/chat/visualization/visualizationBridge';
import {
  buildVisualizationDocument,
  type VisualizationDocumentInput,
} from '@/components/chat/visualization/visualizationDocument';
import { createVisualizationNonce } from '@/components/chat/markdown/remarkVisualizationRefs';
import { MAX_SNAPSHOT_REBUILDS, loadMeansNavigation } from '@/components/chat/visualization/visualizationFrameModel';
import { useVisualizationTheme } from './useVisualizationTheme';

export type ReadyVisualization = Extract<VisualizationResolveResponse, { status: 'ready' }>;
export type NoticeVisualization = Extract<VisualizationResolveResponse, { status: 'missing' | 'invalid' | 'disabled' }>;
export type VisualizationPhase = 'waiting' | 'loading' | 'notice' | 'error' | 'ready';

export interface ProvidedVisualizationDocument {
  response: ReadyVisualization;
  shell: VisualizationShellAssets;
  srcDoc: string;
  nonce: string;
}

export interface VisualizationDocumentOptions {
  sessionId: string;
  directory: string;
  messageId: string;
  entryId: string | undefined;
  refIndex: number;
  path: string;
  enabled: boolean;
  preview?: boolean;
  requestedTitle?: string | undefined;
  requestedMode?: VisualizationMode | undefined;
  partId: string;
  quoteBridge: boolean;
  contained?: boolean;
  lazy?: boolean;
  initialHeight?: number;
  onHeight?: (height: number) => void;
  provided?: ProvidedVisualizationDocument | null;
  widgetRecord?: VisualizationStateRecord | null;
  widgetLoaded?: boolean;
  onWidgetStateWrite?: (
    state: VisualizationWidgetStatePayload,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onFollowUp?: (request: VisualizationFollowUpInput) => Promise<boolean>;
  tweakPreview?: Readonly<Record<string, TweakValue>>;
  onTweakRegister?: (registration: TweakRegistrationMessage) => void;
  onTweakUpdate?: (registration: TweakRegistrationMessage) => void;
  onTweakDispose?: (groupId: string) => void;
  frameRef: React.RefObject<HTMLIFrameElement | null>;
  containerRef: React.RefObject<HTMLDivElement | null>;
}

interface ResolveState {
  kind: 'idle' | 'loading' | 'ready' | 'notice' | 'error';
  response?: ReadyVisualization;
  notice?: NoticeVisualization;
  message?: string;
  provisional?: boolean;
}

interface DocumentState {
  kind: 'idle' | 'loading' | 'ready' | 'error';
  shell?: VisualizationShellAssets;
  srcDoc?: string;
  message?: string;
}

interface VisualizationHandlersRef {
  onHeight?: VisualizationDocumentOptions['onHeight'];
  onWidgetStateWrite?: VisualizationDocumentOptions['onWidgetStateWrite'];
  onFollowUp?: VisualizationDocumentOptions['onFollowUp'];
  onTweakRegister?: VisualizationDocumentOptions['onTweakRegister'];
  onTweakUpdate?: VisualizationDocumentOptions['onTweakUpdate'];
  onTweakDispose?: VisualizationDocumentOptions['onTweakDispose'];
  quoteApi: ReturnType<typeof useChatQuoteHighlightApi>;
}

export interface VisualizationDocumentHandle {
  nonce: string;
  frameKey: number;
  phase: VisualizationPhase;
  notice: NoticeVisualization | null;
  errorMessage: string | null;
  handshakeFailed: boolean;
  response: ReadyVisualization | null;
  shell: VisualizationShellAssets | null;
  srcDoc: string | null;
  height: number;
  connected: boolean;
  theme: ReturnType<typeof useVisualizationTheme>;
  postPointer: (over: boolean) => void;
  retry: () => void;
}

const VISUALIZATION_MIN_HEIGHT = 120;
const VISUALIZATION_DEFAULT_HEIGHT = 320;
const HANDSHAKE_TIMEOUT_MS = 8_000;
const WIDGET_STATE_READY_TIMEOUT_MS = 300;
const LAZY_MARGIN_PX = 600;
const NO_RECT = { top: 0, left: 0, width: 0, height: 0 };
const EMPTY_TWEAK_PREVIEW: Record<string, TweakValue> = {};

const clampHeight = (height: number): number => (
  Math.min(VISUALIZATION_MAX_HEIGHT, Math.max(VISUALIZATION_MIN_HEIGHT, Math.round(height)))
);

const messageOf = (error: Error | string): string => (error instanceof Error ? error.message : error);

export function useVisualizationDocument({
  sessionId,
  directory,
  messageId,
  entryId,
  refIndex,
  path,
  enabled,
  preview = false,
  requestedTitle,
  requestedMode,
  partId,
  quoteBridge,
  contained = false,
  lazy = true,
  initialHeight = VISUALIZATION_DEFAULT_HEIGHT,
  onHeight,
  provided = null,
  widgetRecord = null,
  widgetLoaded = true,
  onWidgetStateWrite,
  onFollowUp,
  tweakPreview = EMPTY_TWEAK_PREVIEW,
  onTweakRegister,
  onTweakUpdate,
  onTweakDispose,
  frameRef,
  containerRef,
}: VisualizationDocumentOptions): VisualizationDocumentHandle {
  const theme = useVisualizationTheme();
  const runtimeKey = React.useSyncExternalStore(subscribeRuntimeEndpointChanged, getRuntimeKey);
  const [nonce] = React.useState(() => provided?.nonce ?? createVisualizationNonce());
  const [frameKey, setFrameKey] = React.useState(0);
  const loadsRef = React.useRef(0);
  const rebuildsRef = React.useRef(0);
  const [height, setHeight] = React.useState(() => clampHeight(initialHeight));
  const [near, setNear] = React.useState(() => !lazy);
  const [attempt, setAttempt] = React.useState(0);
  const [resolveState, setResolveState] = React.useState<ResolveState>(() => (
    provided ? { kind: 'ready', response: provided.response } : { kind: 'idle' }
  ));
  const [documentState, setDocumentState] = React.useState<DocumentState>(() => (
    provided ? { kind: 'ready', shell: provided.shell, srcDoc: provided.srcDoc } : { kind: 'idle' }
  ));
  const [connected, setConnected] = React.useState(false);
  const [handshakeFailed, setHandshakeFailed] = React.useState(false);
  const loadedKeyRef = React.useRef<string | null>(provided ? `${sessionId}:${messageId}:${refIndex}:${path}` : null);
  const assembledKeyRef = React.useRef<string | null>(provided ? `${provided.response.snapshotId}:${provided.response.vizAssetsVersion}` : null);
  const themeRef = React.useRef(theme);
  themeRef.current = theme;
  const quoteApi = useChatQuoteHighlightApi();
  const handlersRef = React.useRef<VisualizationHandlersRef>({ quoteApi });
  handlersRef.current = {
    onHeight,
    onWidgetStateWrite,
    onFollowUp,
    onTweakRegister,
    onTweakUpdate,
    onTweakDispose,
    quoteApi,
  };
  const portRef = React.useRef<{ frame: HTMLIFrameElement; srcDoc: string; port: MessagePort } | null>(null);
  const marksRef = React.useRef<readonly PageQuoteMark[]>([]);
  const pendingRevealRef = React.useRef<ChatQuoteAnchor | null>(null);
  const pointerRef = React.useRef(false);
  const widgetRef = React.useRef<VisualizationStateRecord | null>(widgetRecord);
  widgetRef.current = widgetRecord;
  const widgetLoadedRef = React.useRef(widgetLoaded);
  widgetLoadedRef.current = widgetLoaded;
  const widgetWaitersRef = React.useRef(new Set<() => void>());
  const widgetSyncReadyRef = React.useRef(false);
  const tweakPreviewRef = React.useRef(tweakPreview);
  tweakPreviewRef.current = tweakPreview;
  const resolveKey = `${runtimeKey}:${sessionId}:${messageId}:${entryId ?? (preview ? `preview:${requestedMode ?? ''}:${requestedTitle ?? ''}` : '')}:${refIndex}:${path}:${attempt}`;

  React.useEffect(() => {
    if (!lazy) {
      setNear(true);
      return;
    }
    const container = containerRef.current;
    if (!container) {
      setNear(true);
      return;
    }
    if (near) return;
    const rect = container.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0
      || (rect.top < window.innerHeight + LAZY_MARGIN_PX && rect.bottom > -LAZY_MARGIN_PX)) {
      setNear(true);
      return;
    }
    if (!('IntersectionObserver' in window)) {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setNear(true);
        observer.disconnect();
      }
    }, { rootMargin: `${LAZY_MARGIN_PX}px` });
    observer.observe(container);
    return () => observer.disconnect();
  }, [containerRef, lazy, near]);

  React.useEffect(() => {
    if (provided || !enabled || !near || (!entryId && !preview)) return;
    if (loadedKeyRef.current === resolveKey) return;
    const controller = new AbortController();
    const provisional = entryId === undefined;
    setResolveState((current) => (
      !provisional && current.kind === 'ready' && current.provisional === true ? current : { kind: 'loading' }
    ));
    const request = provisional
      ? previewVisualization({ sessionId, directory, refIndex, path, title: requestedTitle, mode: requestedMode, signal: controller.signal })
      : resolveVisualization({ sessionId, directory, entryId, refIndex, path, signal: controller.signal });
    request.then((response) => {
      if (controller.signal.aborted) return;
      if (provisional) {
        if (response.status !== 'ready') return;
        loadedKeyRef.current = resolveKey;
        setResolveState({ kind: 'ready', response, provisional: true });
        return;
      }
      loadedKeyRef.current = resolveKey;
      if (response.status === 'ready') setResolveState({ kind: 'ready', response });
      else setResolveState({ kind: 'notice', notice: response });
    }, (error) => {
      if (controller.signal.aborted) return;
      if (provisional) return;
      setResolveState({ kind: 'error', message: messageOf(error) });
    });
    return () => controller.abort();
  }, [directory, enabled, entryId, near, path, preview, provided, refIndex, requestedMode, requestedTitle, resolveKey, sessionId]);

  React.useEffect(() => {
    if (provided || !near) return;
    if (resolveState.kind !== 'ready' || !resolveState.response) return;
    const response = resolveState.response;
    const assembledKey = `${response.snapshotId}:${response.vizAssetsVersion}`;
    if (assembledKeyRef.current === assembledKey) return;
    const controller = new AbortController();
    setDocumentState({ kind: 'loading' });
    Promise.all([
      loadVisualizationShellAssets(response.vizAssetsVersion, controller.signal),
      loadVisualizationModuleDataUrls(response.vizAssetsVersion, collectUsedVizSpecifiers(response.html), controller.signal),
    ]).then(([shell, modules]) => {
      const input: VisualizationDocumentInput = {
        html: response.html,
        title: response.title,
        nonce,
        offlineOnly: response.offlineOnly,
        theme: themeRef.current,
        shell,
        modules,
      };
      const srcDoc = buildVisualizationDocument(input);
      if (controller.signal.aborted) return;
      assembledKeyRef.current = assembledKey;
      setDocumentState({ kind: 'ready', shell, srcDoc });
    }, (error) => {
      if (!controller.signal.aborted) setDocumentState({ kind: 'error', message: messageOf(error) });
    });
    return () => controller.abort();
  }, [near, nonce, provided, resolveState]);

  React.useEffect(() => {
    if (!enabled || documentState.kind !== 'ready' || !documentState.srcDoc) return;
    const frame = frameRef.current;
    const frameWindow = frame?.contentWindow;
    if (!frame || !frameWindow) return;
    const srcDoc = documentState.srcDoc;
    const controller = new AbortController();
    let disposed = false;
    let detach: (() => void) | null = null;
    let activePort: MessagePort | null = null;
    let widgetWaiter: (() => void) | null = null;

    const postMarks = (port: MessagePort): void => {
      if (marksRef.current.length > 0) port.postMessage(visualizationMarksMessage(marksRef.current));
    };
    const postPending = (port: MessagePort): void => {
      const pending = pendingRevealRef.current;
      if (!pending) return;
      pendingRevealRef.current = null;
      port.postMessage(visualizationRevealMessage(pending));
    };
    const postPointerState = (port: MessagePort): void => {
      if (pointerRef.current) port.postMessage(visualizationPointerMessage(true));
    };
    const applySelection = (selection: VisualizationSelection): void => {
      if (!quoteBridge) return;
      if (selection.text || selection.dismiss) {
        window.getSelection()?.removeAllRanges();
        clearOtherPageSelections(partId, Boolean(selection.text));
      }
      const payload: FrameSelection = {
        text: selection.text,
        rect: selection.rect,
        clear: () => {
          portRef.current?.port.postMessage(visualizationClearSelectionMessage());
        },
      };
      if (selection.anchor) payload.anchor = { ...selection.anchor, page: { partId } };
      if (selection.dismiss) payload.dismiss = true;
      dispatchFrameSelection(frame, payload);
    };
    const handlers: VisualizationBridgeHandlers = {
      onSize: (contentHeight) => {
        if (contained) return;
        const next = clampHeight(contentHeight);
        setHeight(next);
        handlersRef.current.onHeight?.(next);
      },
      onOpenLink: (url) => {
        if (/^(?:https?:|mailto:)/i.test(url)) void openExternalUrl(url);
      },
      onSelection: applySelection,
      onSelectionEscape: () => {
        portRef.current?.port.postMessage(visualizationClearSelectionMessage());
        dispatchFrameSelection(frame, { text: '', rect: NO_RECT, dismiss: true });
      },
      onMarkClick: (id, rect) => {
        if (!quoteBridge) return;
        if (id) handlersRef.current.quoteApi?.focusMark(id);
        notifyPageMarkClick({
          partId,
          id,
          rect,
          frame,
          portal: frame.closest<HTMLElement>('[role="dialog"]'),
        });
      },
      onScroll: (direction) => dispatchFrameScroll(frame, direction),
    };
    handlers.onWidgetStateWrite = (_requestId, state) => (
      handlersRef.current.onWidgetStateWrite?.(state)
      ?? Promise.resolve({ ok: false, error: 'The host cannot store widget state' })
    );
    handlers.onFollowUp = (request) => handlersRef.current.onFollowUp?.(request) ?? Promise.resolve(false);
    handlers.onTweakRegister = (registration) => {
      handlersRef.current.onTweakRegister?.(registration);
      if (Object.keys(tweakPreviewRef.current).length > 0) {
        activePort?.postMessage(visualizationTweakPreviewMessage(tweakPreviewRef.current));
      }
    };
    handlers.onTweakUpdate = (registration) => {
      handlersRef.current.onTweakUpdate?.(registration);
      if (Object.keys(tweakPreviewRef.current).length > 0) {
        activePort?.postMessage(visualizationTweakPreviewMessage(tweakPreviewRef.current));
      }
    };
    handlers.onTweakDispose = (groupId) => { handlersRef.current.onTweakDispose?.(groupId); };

    const connect = async (): Promise<void> => {
      const cached = portRef.current;
      if (cached && cached.frame === frame && cached.srcDoc === srcDoc) {
        detach = attachVisualizationPort(cached.port, handlers);
        setHandshakeFailed(false);
        activePort = cached.port;
        setConnected(true);
        widgetSyncReadyRef.current = true;
        cached.port.postMessage(visualizationThemeMessage(themeRef.current));
        cached.port.postMessage(visualizationWidgetStateMessage(widgetRef.current?.state ?? null));
        if (Object.keys(tweakPreviewRef.current).length > 0) {
          cached.port.postMessage(visualizationTweakPreviewMessage(tweakPreviewRef.current));
        }
        cached.port.postMessage(visualizationTweakResendMessage());
        postMarks(cached.port);
        postPending(cached.port);
        postPointerState(cached.port);
        return;
      }
      if (cached) {
        cached.port.close();
        portRef.current = null;
      }
      setConnected(false);
      setHandshakeFailed(false);
      const outcome = await withAbortDeadline(
        awaitVisualizationPort({ frameWindow, nonce, signal: controller.signal }),
        null,
        { timeoutMs: HANDSHAKE_TIMEOUT_MS, signal: controller.signal },
      );
      if (disposed) {
        if (outcome.status === 'completed' && outcome.value) outcome.value.close();
        return;
      }
      if (outcome.status !== 'completed' || !outcome.value) {
        if (outcome.status === 'timed-out' || outcome.status === 'failed') {
          controller.abort();
          setHandshakeFailed(true);
        }
        return;
      }
      const port = outcome.value;
      activePort = port;
      portRef.current = { frame, srcDoc, port };
      detach = attachVisualizationPort(port, handlers);
      setConnected(true);
      port.postMessage(visualizationThemeMessage(themeRef.current));
      postMarks(port);
      postPending(port);
      postPointerState(port);
      widgetSyncReadyRef.current = false;
      const waitForState = widgetLoadedRef.current
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
          widgetWaiter = () => resolve();
          widgetWaitersRef.current.add(widgetWaiter);
        });
      void withAbortDeadline(waitForState, undefined, {
        timeoutMs: WIDGET_STATE_READY_TIMEOUT_MS,
        signal: controller.signal,
      }).then(() => {
        if (disposed || portRef.current?.port !== port) return;
        widgetSyncReadyRef.current = true;
        port.postMessage(visualizationWidgetStateMessage(widgetRef.current?.state ?? null));
        if (Object.keys(tweakPreviewRef.current).length > 0) {
          port.postMessage(visualizationTweakPreviewMessage(tweakPreviewRef.current));
        }
        port.postMessage(visualizationTweakResendMessage());
      });
    };
    void connect();

    return () => {
      disposed = true;
      controller.abort();
      detach?.();
      if (widgetWaiter !== null) widgetWaitersRef.current.delete(widgetWaiter);
      const cached = portRef.current;
      if (cached && !cached.frame.isConnected) {
        cached.port.close();
        portRef.current = null;
      }
    };
  }, [contained, documentState, enabled, frameKey, frameRef, nonce, partId, quoteBridge]);

  React.useEffect(() => {
    const cached = portRef.current;
    if (!cached) return;
    cached.port.postMessage(visualizationThemeMessage(theme));
  }, [theme]);

  React.useEffect(() => {
    if (!widgetLoaded) return;
    for (const resolve of widgetWaitersRef.current) resolve();
    widgetWaitersRef.current.clear();
  }, [widgetLoaded]);

  React.useEffect(() => {
    if (!widgetSyncReadyRef.current) return;
    portRef.current?.port.postMessage(visualizationWidgetStateMessage(widgetRecord?.state ?? null));
  }, [widgetRecord, sessionId, entryId, refIndex]);

  React.useEffect(() => {
    portRef.current?.port.postMessage(visualizationTweakPreviewMessage(tweakPreview));
  }, [tweakPreview]);

  React.useEffect(() => {
    if (!quoteBridge) return;
    const frame = frameRef.current;
    if (!frame) return;
    const handle: PageFrameHandle = {
      partId,
      reveal: (anchor) => {
        frame.scrollIntoView({ block: 'center', inline: 'nearest' });
        const cached = portRef.current;
        if (cached) cached.port.postMessage(visualizationRevealMessage(anchor));
        else pendingRevealRef.current = anchor;
      },
      setMarks: (marks) => {
        marksRef.current = marks;
        portRef.current?.port.postMessage(visualizationMarksMessage(marks));
      },
      clearSelection: () => {
        portRef.current?.port.postMessage(visualizationClearSelectionMessage());
        dispatchFrameSelection(frame, { text: '', rect: NO_RECT, dismiss: true });
      },
    };
    return registerPageFrame(handle);
  }, [documentState, frameRef, partId, quoteBridge]);

  const postPointer = React.useCallback((over: boolean) => {
    pointerRef.current = over;
    portRef.current?.port.postMessage(visualizationPointerMessage(over));
  }, []);

  const retry = React.useCallback(() => {
    loadedKeyRef.current = null;
    assembledKeyRef.current = null;
    const cached = portRef.current;
    if (cached) {
      cached.port.close();
      portRef.current = null;
    }
    setConnected(false);
    setHandshakeFailed(false);
    setResolveState({ kind: 'idle' });
    setDocumentState({ kind: 'idle' });
    setAttempt((value) => value + 1);
  }, []);

  const snapshotDocument = documentState.kind === 'ready' ? documentState.srcDoc ?? provided?.srcDoc ?? null : null;

  React.useEffect(() => {
    rebuildsRef.current = 0;
    loadsRef.current = 0;
  }, [snapshotDocument]);

  React.useEffect(() => {
    const frame = frameRef.current;
    if (!enabled || !snapshotDocument || !frame) return;
    loadsRef.current = 0;
    const onLoad = () => {
      loadsRef.current += 1;
      if (!loadMeansNavigation(loadsRef.current)) return;
      if (rebuildsRef.current >= MAX_SNAPSHOT_REBUILDS) return;
      rebuildsRef.current += 1;
      queueMicrotask(() => setFrameKey((value) => value + 1));
    };
    frame.addEventListener('load', onLoad);
    return () => frame.removeEventListener('load', onLoad);
  }, [enabled, frameKey, frameRef, snapshotDocument]);

  const notice = resolveState.kind === 'notice' ? resolveState.notice ?? null : null;
  const errorMessage = resolveState.kind === 'error'
    ? resolveState.message ?? null
    : documentState.kind === 'error'
      ? documentState.message ?? null
      : null;
  const phase: VisualizationPhase = !enabled
    ? 'waiting'
    : notice
      ? 'notice'
      : errorMessage || handshakeFailed
        ? 'error'
        : documentState.kind === 'ready' && connected
          ? 'ready'
          : 'loading';
  const response = resolveState.kind === 'ready' && resolveState.response ? resolveState.response : provided?.response ?? null;
  const shell = documentState.kind === 'ready' && documentState.shell ? documentState.shell : provided?.shell ?? null;
  const srcDoc = documentState.kind === 'ready' ? documentState.srcDoc ?? null : provided?.srcDoc ?? null;

  return {
    nonce,
    frameKey,
    phase,
    notice,
    errorMessage,
    handshakeFailed,
    response,
    shell,
    srcDoc,
    height,
    connected,
    theme,
    postPointer,
    retry,
  };
}
