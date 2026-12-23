import { z } from 'zod';

import {
  VISUALIZATION_HELLO_MESSAGE,
  VISUALIZATION_MAX_HEIGHT,
  VISUALIZATION_PORT_MESSAGE,
  VISUALIZATION_READY_MESSAGE,
  VISUALIZATION_SELECTION_MAX_LENGTH,
} from './visualizationBootstrap';

import {
  SIZE_MESSAGE,
  OPEN_LINK_MESSAGE,
  SELECTION_MESSAGE,
  SELECTION_ESCAPE_MESSAGE,
  MARK_CLICK_MESSAGE,
  SCROLL_MESSAGE,
  THEME_MESSAGE,
  MARKS_MESSAGE,
  REVEAL_MESSAGE,
  CLEAR_SELECTION_MESSAGE,
  POINTER_MESSAGE,
  WIDGET_STATE_MESSAGE,
  WIDGET_STATE_WRITE_MESSAGE,
  WIDGET_STATE_RESULT_MESSAGE,
  FOLLOW_UP_MESSAGE,
  FOLLOW_UP_RESULT_MESSAGE,
  TWEAK_REGISTER_MESSAGE,
  TWEAK_UPDATE_MESSAGE,
  TWEAK_DISPOSE_MESSAGE,
  TWEAK_PREVIEW_MESSAGE,
  TWEAK_RESEND_MESSAGE,
} from './visualizationMessages';

import type { ChatQuoteAnchor } from '@/lib/chatQuoteAnchor';
import type { JsonValue } from '@/lib/pi/model';
import {
  VISUALIZATION_FOLLOW_UP_MAX_CONTEXT_BYTES,
  validateTweakRegistration,
  validateVisualizationStatePayload,
  type TweakRegistrationMessage,
  type TweakValue,
  type VisualizationWidgetStatePayload,
} from '@pialo/contracts';
import type { FrameScrollDirection } from '@/components/chat/lib/scroll/timelineScrollIntent';
import type { VisualizationThemePayload } from './visualizationTheme';



export interface VisualizationFollowUpInput {
  requestId: string;
  prompt: string;
  title?: string;
  context?: JsonValue;
}

export interface VisualizationMessageRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface VisualizationSelection {
  text: string;
  rect: VisualizationMessageRect;
  anchor?: ChatQuoteAnchor;
  dismiss?: boolean;
}

export type VisualizationInboundMessage =
  | { kind: 'size'; height: number }
  | { kind: 'open-link'; url: string }
  | ({ kind: 'selection' } & VisualizationSelection)
  | { kind: 'selection-escape' }
  | { kind: 'mark-click'; id: string; rect: VisualizationMessageRect }
  | { kind: 'scroll'; direction: FrameScrollDirection }
  | { kind: 'widget-state-write'; requestId: string; state: VisualizationWidgetStatePayload }
  | ({ kind: 'follow-up' } & VisualizationFollowUpInput)
  | { kind: 'tweak-register'; registration: TweakRegistrationMessage }
  | { kind: 'tweak-update'; registration: TweakRegistrationMessage }
  | { kind: 'tweak-dispose'; groupId: string };

export interface VisualizationMark {
  id: string;
  anchor: ChatQuoteAnchor;
  focused: boolean;
  number?: number;
  readOnly?: boolean;
}

const rectSchema = z.object({
  top: z.number().finite(),
  left: z.number().finite(),
  width: z.number().finite().min(0),
  height: z.number().finite().min(0),
});

const anchorSchema = z.object({
  text: z.string().min(1).max(VISUALIZATION_SELECTION_MAX_LENGTH),
  prefix: z.string().max(64),
  suffix: z.string().max(64),
  start: z.number().int().min(0),
});

const inboundSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal(SIZE_MESSAGE), height: z.number().finite().positive().max(VISUALIZATION_MAX_HEIGHT) }),
  z.object({ type: z.literal(OPEN_LINK_MESSAGE), url: z.string().regex(/^(?:https?:\/\/|mailto:)/i) }),
  z.object({
    type: z.literal(SELECTION_MESSAGE),
    text: z.string().max(VISUALIZATION_SELECTION_MAX_LENGTH),
    rect: rectSchema,
    dismiss: z.boolean().optional(),
    anchor: anchorSchema.nullish().catch(null),
  }),
  z.object({ type: z.literal(SELECTION_ESCAPE_MESSAGE) }),
  z.object({ type: z.literal(MARK_CLICK_MESSAGE), id: z.string().max(200), rect: rectSchema }),
  z.object({ type: z.literal(SCROLL_MESSAGE), direction: z.enum(['up', 'down']) }),
  z.object({
    type: z.literal(WIDGET_STATE_WRITE_MESSAGE),
    requestId: z.string().min(1).max(64),
    state: z.object({ modelContent: z.json(), privateContent: z.json() }),
  }),
  z.object({
    type: z.literal(FOLLOW_UP_MESSAGE),
    requestId: z.string().min(1).max(64),
    prompt: z.string().min(1).max(4000),
    title: z.string().max(250).optional(),
    context: z.json().optional(),
  }),
  z.object({ type: z.literal(TWEAK_REGISTER_MESSAGE), payload: z.json() }),
  z.object({ type: z.literal(TWEAK_UPDATE_MESSAGE), payload: z.json() }),
  z.object({ type: z.literal(TWEAK_DISPOSE_MESSAGE), groupId: z.string().min(1).max(64) }),
]);

const readySchema = z.object({
  type: z.literal(VISUALIZATION_READY_MESSAGE),
  nonce: z.string().min(1),
});

const pageAnchor = ({ text, prefix, suffix, start }: ChatQuoteAnchor): ChatQuoteAnchor => ({ text, prefix, suffix, start });

export function readVisualizationPortMessage(data: JsonValue): VisualizationInboundMessage | null {
  const parsed = inboundSchema.safeParse(data);
  if (!parsed.success) return null;
  const message = parsed.data;
  if (message.type === SIZE_MESSAGE) return { kind: 'size', height: message.height };
  if (message.type === OPEN_LINK_MESSAGE) return { kind: 'open-link', url: message.url };
  if (message.type === SELECTION_ESCAPE_MESSAGE) return { kind: 'selection-escape' };
  if (message.type === MARK_CLICK_MESSAGE) return { kind: 'mark-click', id: message.id, rect: message.rect };
  if (message.type === SCROLL_MESSAGE) return { kind: 'scroll', direction: message.direction };
  if (message.type === WIDGET_STATE_WRITE_MESSAGE) {
    const validated = validateVisualizationStatePayload(message.state);
    if (!validated.ok) return null;
    return { kind: 'widget-state-write', requestId: message.requestId, state: validated.data };
  }
  if (message.type === TWEAK_REGISTER_MESSAGE || message.type === TWEAK_UPDATE_MESSAGE) {
    const registration = validateTweakRegistration(message.payload);
    if (!registration.ok) return null;
    return {
      kind: message.type === TWEAK_REGISTER_MESSAGE ? 'tweak-register' : 'tweak-update',
      registration: registration.data,
    };
  }
  if (message.type === TWEAK_DISPOSE_MESSAGE) return { kind: 'tweak-dispose', groupId: message.groupId };
  if (message.type === FOLLOW_UP_MESSAGE) {
    if (message.context !== undefined
      && new TextEncoder().encode(JSON.stringify(message.context)).length > VISUALIZATION_FOLLOW_UP_MAX_CONTEXT_BYTES) {
      return null;
    }
    const request: VisualizationFollowUpInput = { requestId: message.requestId, prompt: message.prompt };
    if (message.title !== undefined) request.title = message.title;
    if (message.context !== undefined) request.context = message.context;
    return { kind: 'follow-up', ...request };
  }
  const selection: VisualizationSelection & { kind: 'selection' } = {
    kind: 'selection',
    text: message.text.trim(),
    rect: message.rect,
  };
  if (selection.text !== '' && message.anchor) selection.anchor = message.anchor;
  if (message.dismiss === true) selection.dismiss = true;
  return selection;
}

export const visualizationThemeMessage = (theme: VisualizationThemePayload) => ({
  type: THEME_MESSAGE,
  ...theme,
});

export const visualizationPointerMessage = (over: boolean) => ({ type: POINTER_MESSAGE, over });

export const visualizationClearSelectionMessage = () => ({ type: CLEAR_SELECTION_MESSAGE });

export const visualizationTweakResendMessage = () => ({ type: TWEAK_RESEND_MESSAGE });

export const visualizationTweakPreviewMessage = (preview: Record<string, TweakValue>) => ({
  type: TWEAK_PREVIEW_MESSAGE,
  preview,
});

export const visualizationFollowUpResultMessage = (requestId: string, sent: boolean) => ({
  type: FOLLOW_UP_RESULT_MESSAGE,
  requestId,
  sent,
});

export const visualizationWidgetStateMessage = (state: VisualizationWidgetStatePayload | null) => ({
  type: WIDGET_STATE_MESSAGE,
  state: state ?? { modelContent: null, privateContent: null },
});

export const visualizationWidgetStateResultMessage = (requestId: string, ok: boolean, error?: string) => {
  if (error === undefined) return { type: WIDGET_STATE_RESULT_MESSAGE, requestId, ok };
  return { type: WIDGET_STATE_RESULT_MESSAGE, requestId, ok, error };
};

export const visualizationMarksMessage = (marks: readonly VisualizationMark[]) => ({
  type: MARKS_MESSAGE,
  marks: marks.map(({ id, anchor, focused, number, readOnly }) => {
    const mark: VisualizationMark = { id, anchor: pageAnchor(anchor), focused };
    if (number !== undefined) mark.number = number;
    if (readOnly !== undefined) mark.readOnly = readOnly;
    return mark;
  }),
});

export const visualizationRevealMessage = (anchor: ChatQuoteAnchor) => ({
  type: REVEAL_MESSAGE,
  anchor: pageAnchor(anchor),
});

export interface VisualizationHandshakeMessage {
  type: string;
  nonce: string;
}

export interface VisualizationFrameWindow {
  postMessage(message: VisualizationHandshakeMessage, targetOrigin: string, transfer: MessagePort[]): void;
}

export interface VisualizationPortOptions {
  frameWindow: VisualizationFrameWindow;
  nonce: string;
  signal?: AbortSignal;
}

export function awaitVisualizationPort({ frameWindow, nonce, signal }: VisualizationPortOptions): Promise<MessagePort> {
  return new Promise<MessagePort>((resolve, reject) => {
    const stop = (): void => {
      window.removeEventListener('message', handler, true);
      signal?.removeEventListener('abort', abort);
    };
    const abort = (): void => {
      stop();
      reject(new DOMException('The visualization handshake was aborted', 'AbortError'));
    };
    const handler = (event: MessageEvent): void => {
      if (!Object.is(event.source, frameWindow)) return;
      const ready = readySchema.safeParse(event.data);
      if (!ready.success || ready.data.nonce !== nonce) return;
      stop();
      const channel = new MessageChannel();
      frameWindow.postMessage({ type: VISUALIZATION_PORT_MESSAGE, nonce }, '*', [channel.port2]);
      resolve(channel.port1);
    };
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener('abort', abort, { once: true });
    window.addEventListener('message', handler, true);
    frameWindow.postMessage({ type: VISUALIZATION_HELLO_MESSAGE, nonce }, '*', []);
  });
}

export interface VisualizationBridgeHandlers {
  onSize: (height: number) => void;
  onWidgetStateWrite?: (
    requestId: string,
    state: VisualizationWidgetStatePayload,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onFollowUp?: (request: VisualizationFollowUpInput) => Promise<boolean>;
  onTweakRegister?: (registration: TweakRegistrationMessage) => void;
  onTweakUpdate?: (registration: TweakRegistrationMessage) => void;
  onTweakDispose?: (groupId: string) => void;
  onOpenLink: (url: string) => void;
  onSelection: (selection: VisualizationSelection) => void;
  onSelectionEscape: () => void;
  onMarkClick: (id: string, rect: VisualizationMessageRect) => void;
  onScroll: (direction: FrameScrollDirection) => void;
}

export function attachVisualizationPort(port: MessagePort, handlers: VisualizationBridgeHandlers): () => void {
  const listener = (event: MessageEvent): void => {
    const message = readVisualizationPortMessage(event.data);
    if (!message) return;
    if (message.kind === 'size') {
      handlers.onSize(message.height);
      return;
    }
    if (message.kind === 'open-link') {
      handlers.onOpenLink(message.url);
      return;
    }
    if (message.kind === 'selection-escape') {
      handlers.onSelectionEscape();
      return;
    }
    if (message.kind === 'mark-click') {
      handlers.onMarkClick(message.id, message.rect);
      return;
    }
    if (message.kind === 'scroll') {
      handlers.onScroll(message.direction);
      return;
    }
    if (message.kind === 'tweak-register') {
      handlers.onTweakRegister?.(message.registration);
      return;
    }
    if (message.kind === 'tweak-update') {
      handlers.onTweakUpdate?.(message.registration);
      return;
    }
    if (message.kind === 'tweak-dispose') {
      handlers.onTweakDispose?.(message.groupId);
      return;
    }
    if (message.kind === 'follow-up') {
      const followUp = handlers.onFollowUp;
      if (followUp === undefined) {
        port.postMessage(visualizationFollowUpResultMessage(message.requestId, false));
        return;
      }
      const request: VisualizationFollowUpInput = { requestId: message.requestId, prompt: message.prompt };
      if (message.title !== undefined) request.title = message.title;
      if (message.context !== undefined) request.context = message.context;
      void followUp(request).then(
        (sent) => port.postMessage(visualizationFollowUpResultMessage(message.requestId, sent)),
        () => port.postMessage(visualizationFollowUpResultMessage(message.requestId, false)),
      );
      return;
    }
    if (message.kind === 'widget-state-write') {
      const write = handlers.onWidgetStateWrite;
      if (write === undefined) {
        port.postMessage(visualizationWidgetStateResultMessage(message.requestId, false, 'The host cannot store widget state'));
        return;
      }
      void write(message.requestId, message.state).then(
        (result) => port.postMessage(visualizationWidgetStateResultMessage(
          message.requestId,
          result.ok,
          result.ok ? undefined : result.error,
        )),
        (error) => port.postMessage(visualizationWidgetStateResultMessage(
          message.requestId,
          false,
          error instanceof Error ? error.message : String(error),
        )),
      );
      return;
    }
    const selection: VisualizationSelection = { text: message.text, rect: message.rect };
    if (message.anchor) selection.anchor = message.anchor;
    if (message.dismiss) selection.dismiss = true;
    handlers.onSelection(selection);
  };
  port.addEventListener('message', listener);
  port.start();
  return () => port.removeEventListener('message', listener);
}

export function connectVisualizationPort(port: MessagePort, handlers: VisualizationBridgeHandlers): () => void {
  const detach = attachVisualizationPort(port, handlers);
  return () => {
    detach();
    port.close();
  };
}

export {
  VISUALIZATION_HELLO_MESSAGE,
  VISUALIZATION_MAX_HEIGHT,
  VISUALIZATION_PORT_MESSAGE,
  VISUALIZATION_READY_MESSAGE,
  VISUALIZATION_SELECTION_MAX_LENGTH,
  VISUALIZATION_WIDGET_STATE_MAX_BYTES,
  buildVisualizationBootstrapScript,
  type VisualizationBootstrapOptions,
} from './visualizationBootstrap';
