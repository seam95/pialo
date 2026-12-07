import { z } from 'zod';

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

export const VISUALIZATION_READY_MESSAGE = 'pialo-visualization-ready';
export const VISUALIZATION_PORT_MESSAGE = 'pialo-visualization-port';
export const VISUALIZATION_HELLO_MESSAGE = 'pialo-visualization-hello';
export const VISUALIZATION_MAX_HEIGHT = 20_000;
export const VISUALIZATION_SELECTION_MAX_LENGTH = 20_000;

const SIZE_MESSAGE = 'pialo:viz:size';
const OPEN_LINK_MESSAGE = 'pialo:viz:open-link';
const SELECTION_MESSAGE = 'pialo:viz:selection';
const SELECTION_ESCAPE_MESSAGE = 'pialo:viz:selection-escape';
const MARK_CLICK_MESSAGE = 'pialo:viz:mark-click';
const SCROLL_MESSAGE = 'pialo:viz:scroll';
const THEME_MESSAGE = 'pialo:viz:theme';
const MARKS_MESSAGE = 'pialo:viz:marks';
const REVEAL_MESSAGE = 'pialo:viz:reveal';
const CLEAR_SELECTION_MESSAGE = 'pialo:viz:clear-selection';
const POINTER_MESSAGE = 'pialo:viz:pointer';
const WIDGET_STATE_MESSAGE = 'pialo:viz:widget-state';
const WIDGET_STATE_WRITE_MESSAGE = 'pialo:viz:widget-state-write';
const WIDGET_STATE_RESULT_MESSAGE = 'pialo:viz:widget-state-result';
const FOLLOW_UP_MESSAGE = 'pialo:viz:follow-up';
const FOLLOW_UP_RESULT_MESSAGE = 'pialo:viz:follow-up-result';
const TWEAK_REGISTER_MESSAGE = 'pialo:viz:tweak-register';
const TWEAK_UPDATE_MESSAGE = 'pialo:viz:tweak-update';
const TWEAK_DISPOSE_MESSAGE = 'pialo:viz:tweak-dispose';
const TWEAK_PREVIEW_MESSAGE = 'pialo:viz:tweak-preview';
const TWEAK_RESEND_MESSAGE = 'pialo:viz:tweak-resend';
export const VISUALIZATION_WIDGET_STATE_MAX_BYTES = 16 * 1024;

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
  marks: marks.map(({ id, anchor, focused }) => ({ id, anchor: pageAnchor(anchor), focused })),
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

export interface VisualizationBootstrapOptions {
  nonce: string;
}

const LAYER_ORDER = '@layer theme,base,pialo,components,utilities;';
const FLASH_DURATION_MS = 1600;

const scriptJson = (value: string): string => JSON.stringify(value).replace(/</g, '\\u003c');

export function buildVisualizationBootstrapScript({ nonce }: VisualizationBootstrapOptions): string {
  return `(function () {
  var parentWindow = window.parent;
  if (parentWindow === window) return;
  var doc = document;
  var script = doc.currentScript;
  var descriptorOf = Object.getOwnPropertyDescriptor;
  var trustedDescriptor = descriptorOf(Event.prototype, 'isTrusted') || descriptorOf(new Event('pialo-bootstrap'), 'isTrusted');
  var sourceDescriptor = descriptorOf(MessageEvent.prototype, 'source');
  var dataDescriptor = descriptorOf(MessageEvent.prototype, 'data');
  var portsDescriptor = descriptorOf(MessageEvent.prototype, 'ports');
  if (!trustedDescriptor || !trustedDescriptor.get || !sourceDescriptor || !sourceDescriptor.get ||
      !dataDescriptor || !dataDescriptor.get || !portsDescriptor || !portsDescriptor.get) return;
  var isTrusted = trustedDescriptor.get;
  var sourceOf = sourceDescriptor.get;
  var dataOf = dataDescriptor.get;
  var portsOf = portsDescriptor.get;
  var stopImmediate = Event.prototype.stopImmediatePropagation;
  var postToParent = parentWindow.postMessage;
  var MessagePortCtor = window.MessagePort;
  var portPrototype = MessagePortCtor && MessagePortCtor.prototype;
  var portPostMessage = portPrototype && portPrototype.postMessage;
  var portStart = portPrototype && portPrototype.start;
  var portAddEventListener = portPrototype && portPrototype.addEventListener;
  var windowRemoveEventListener = window.removeEventListener;
  var applyNative = Reflect.apply;
  var hasInstance = MessagePortCtor && MessagePortCtor[Symbol.hasInstance];
  if (!portPostMessage || !portStart || !portAddEventListener || !windowRemoveEventListener || !applyNative || !hasInstance) return;
  var URLCtor = window.URL;
  var MutationObserverCtor = window.MutationObserver;
  var CustomEventCtor = window.CustomEvent;
  var TextEncoderCtor = window.TextEncoder;
  var JsonCtor = window.JSON;
  var stringifyFn = JsonCtor.stringify;
  var ObjectCtor = Object;
  var objectToString = ObjectCtor.prototype.toString;
  var objectHasOwn = ObjectCtor.prototype.hasOwnProperty;
  var objectKeys = ObjectCtor.keys;
  var NumberCtor = window.Number;
  var numberIsFiniteFn = NumberCtor.isFinite;
  var PromiseCtor = Promise;
  var ErrorCtor = Error;
  var TypeErrorCtor = TypeError;
  var RangeErrorCtor = RangeError;
  var timerFn = window.setTimeout;
  var navigatorRef = window.navigator;
  var navigatorProtoCtor = window.Navigator;
  var userActivationDescriptor = navigatorProtoCtor ? descriptorOf(navigatorProtoCtor.prototype, 'userActivation') : null;
  var userActivationGet = userActivationDescriptor && userActivationDescriptor.get ? userActivationDescriptor.get : null;
  var dispatchEvent = window.dispatchEvent;
  var nonce = ${scriptJson(nonce)};
  var selectionLimit = ${VISUALIZATION_SELECTION_MAX_LENGTH};
  var widgetStateLimit = ${VISUALIZATION_WIDGET_STATE_MAX_BYTES};
  var lastTheme = { appearance: 'dark', variables: {} };
  var widgetState = { modelContent: null, privateContent: null };
  var pendingWrites = {};
  var writeSequence = 0;
  var pendingFollowUps = {};
  var followUpSequence = 0;
  var tweakListeners = [];
  var tweakResendListeners = [];
  var lastTweakPreview = null;
  var port = null;
  var queue = [];
  var marks = [];
  var ranges = [];
  var shadowRoots = new WeakSet();
  var lastSelection = '';
  var lastHeight = 0;
  var selecting = false;
  var selectionTimer = 0;
  var rebuildTimer = 0;
  var flashTimer = 0;

  function callNative(target, self, args) {
    return applyNative(target, self, args);
  }

  function send(message) {
    if (port) { callNative(portPostMessage, port, [message]); return; }
    queue.push(message);
  }

  function announce() {
    callNative(postToParent, parentWindow, [{ type: '${VISUALIZATION_READY_MESSAGE}', nonce: nonce }, '*']);
  }

  function bodyText() {
    return doc.body ? doc.body.textContent || '' : '';
  }

  function offsetOf(node, offset) {
    var probe = doc.createRange();
    probe.setStart(doc.body, 0);
    probe.setEnd(node, offset);
    return probe.toString().length;
  }

  function anchorOf(range) {
    if (!doc.body) return null;
    var text = bodyText();
    var start = offsetOf(range.startContainer, range.startOffset);
    var end = offsetOf(range.endContainer, range.endOffset);
    var slice = text.slice(start, end);
    if (!slice.trim() || slice.length > selectionLimit) return null;
    return {
      text: slice,
      prefix: text.slice(Math.max(0, start - 32), start),
      suffix: text.slice(end, end + 32),
      start: start
    };
  }

  function locate(anchor) {
    var text = bodyText();
    var index = anchor && anchor.text ? text.indexOf(anchor.text) : -1;
    var hits = [];
    while (index !== -1 && hits.length < 200) {
      hits.push(index);
      index = text.indexOf(anchor.text, index + 1);
    }
    if (hits.length === 0) return -1;
    if (hits.length === 1) return hits[0];
    var best = -1;
    var bestDistance = Infinity;
    for (var i = 0; i < hits.length; i++) {
      var start = hits[i];
      var prefixOk = text.slice(Math.max(0, start - anchor.prefix.length), start) === anchor.prefix;
      var suffixEnd = start + anchor.text.length + anchor.suffix.length;
      var suffixOk = text.slice(start + anchor.text.length, suffixEnd) === anchor.suffix;
      if (!prefixOk || !suffixOk) continue;
      var distance = Math.abs(start - anchor.start);
      if (distance < bestDistance) { bestDistance = distance; best = start; }
    }
    return best;
  }

  function rangeOf(anchor) {
    if (!anchor || !anchor.text) return null;
    var start = locate(anchor);
    if (start < 0) return null;
    var end = start + anchor.text.length;
    var walker = doc.createTreeWalker(doc.body, 4);
    var range = doc.createRange();
    var consumed = 0;
    var started = false;
    var node = walker.nextNode();
    while (node) {
      var length = node.data.length;
      if (!started && start < consumed + length) {
        range.setStart(node, start - consumed);
        started = true;
      }
      if (started && end <= consumed + length) {
        range.setEnd(node, end - consumed);
        return range;
      }
      consumed += length;
      node = walker.nextNode();
    }
    return null;
  }

  function paint(name, list) {
    if (!window.Highlight || !window.CSS || !window.CSS.highlights) return;
    if (list.length) window.CSS.highlights.set(name, new window.Highlight(list));
    else window.CSS.highlights.delete(name);
  }

  function rebuild() {
    ranges = [];
    var all = [];
    var focused = [];
    for (var index = 0; index < marks.length; index++) {
      var range = rangeOf(marks[index].anchor);
      if (!range) continue;
      ranges.push({ id: marks[index].id, range: range });
      all.push(range);
      if (marks[index].focused) focused.push(range);
    }
    paint('tr-chat-quote', all);
    paint('tr-chat-quote-focus', focused);
  }

  function applyTheme(message) {
    var style = doc.getElementById('pialo-viz-theme');
    if (!style || !message.variables) return;
    var declarations = ':root{color-scheme:' + (message.appearance === 'light' ? 'light' : 'dark') + ';';
    for (var name in message.variables) {
      if (/^--[a-z0-9-]+$/.test(name)) {
        declarations += name + ':' + String(message.variables[name]).replace(/[;{}<>]/g, '') + ';';
      }
    }
    style.textContent = ${scriptJson(LAYER_ORDER)} + '@layer pialo{' + declarations + '}';
    lastTheme = { appearance: message.appearance === 'light' ? 'light' : 'dark', variables: message.variables };
    announceGlobals();
  }

  function announceGlobals() {
    if (!CustomEventCtor || !dispatchEvent) return;
    var globalsEvent = null;
    try {
      globalsEvent = new CustomEventCtor('pialo:set_globals', { detail: { appearance: lastTheme.appearance, variables: lastTheme.variables } });
    } catch (error) {
      globalsEvent = null;
    }
    if (globalsEvent) callNative(dispatchEvent, window, [globalsEvent]);
  }

  function jsonProblemOf(value) {
    var stack = [];
    function check(item) {
      if (item === null) return null;
      var tag = callNative(objectToString, item, []);
      if (tag === '[object String]' || tag === '[object Boolean]') return null;
      if (tag === '[object Number]') return callNative(numberIsFiniteFn, NumberCtor, [item]) ? null : 'The widget state cannot hold NaN or Infinity';
      if (tag !== '[object Array]' && tag !== '[object Object]') return 'The widget state can only hold JSON values';
      if (tag === '[object Object]' && item.type === 'image') return 'The widget state cannot hold an image attachment';
      if (stack.indexOf(item) !== -1) return 'The widget state cannot be circular';
      stack.push(item);
      if (tag === '[object Array]') {
        for (var index = 0; index < item.length; index++) {
          var itemProblem = check(item[index]);
          if (itemProblem) return itemProblem;
        }
      } else {
        for (var key in item) {
          if (!callNative(objectHasOwn, item, [key])) continue;
          var nestedProblem = check(item[key]);
          if (nestedProblem) return nestedProblem;
        }
      }
      stack.pop();
      return null;
    }
    return check(value);
  }

  function stateProblemOf(value) {
    if (!value || callNative(objectToString, value, []) !== '[object Object]') return 'The widget state must be an object';
    if (!callNative(objectHasOwn, value, ['modelContent']) || !callNative(objectHasOwn, value, ['privateContent'])) {
      return 'modelContent and privateContent are required';
    }
    var modelProblem = jsonProblemOf(value.modelContent);
    if (modelProblem) return modelProblem;
    var privateProblem = jsonProblemOf(value.privateContent);
    if (privateProblem) return privateProblem;
    var text;
    try {
      text = callNative(stringifyFn, JsonCtor, [{ modelContent: value.modelContent, privateContent: value.privateContent }]);
    } catch (error) {
      return 'The widget state must be JSON serializable';
    }
    if (!text) return 'The widget state must be JSON serializable';
    var size = text.length;
    if (TextEncoderCtor) {
      try {
        size = new TextEncoderCtor().encode(text).length;
      } catch (error) {
        size = text.length;
      }
    }
    if (size > widgetStateLimit) return 'The widget state is limited to ' + widgetStateLimit + ' bytes';
    return null;
  }

  function sendFollowUpMessage(request) {
    var activation = navigator.userActivation;
    if (!activation || activation.isActive !== true) {
      return Promise.reject(new Error('Sending a follow-up message requires a user gesture'));
    }
    var input = request || {};
    var prompt = input.prompt;
    if (typeof prompt !== 'string' || prompt.trim() === '') {
      return callNative(PromiseCtor.reject, PromiseCtor, [new TypeErrorCtor('A follow-up prompt is required')]);
    }
    var title = input.title;
    if (title !== undefined && (typeof title !== 'string' || title.length > 250)) {
      return callNative(PromiseCtor.reject, PromiseCtor, [new TypeErrorCtor('The follow-up title is too long')]);
    }
    var context = input.context;
    if (context !== undefined) {
      var contextProblem = jsonProblemOf(context);
      if (contextProblem) return callNative(PromiseCtor.reject, PromiseCtor, [new TypeErrorCtor(contextProblem)]);
      var contextText = callNative(stringifyFn, JsonCtor, [context]);
      var contextSize = TextEncoderCtor ? new TextEncoderCtor().encode(contextText).length : contextText.length;
      if (contextSize > 16384) {
        return callNative(PromiseCtor.reject, PromiseCtor, [new RangeErrorCtor('The follow-up reference data is limited to 16384 bytes')]);
      }
    }
    var requestId = 'f' + (++followUpSequence);
    var message = { type: '${FOLLOW_UP_MESSAGE}', requestId: requestId, prompt: prompt.slice(0, 4000) };
    if (title !== undefined) message.title = title.slice(0, 250);
    if (context !== undefined) message.context = context;
    return new PromiseCtor(function (resolve) {
      pendingFollowUps[requestId] = { resolve: resolve };
      send(message);
      callNative(timerFn, window, [function () {
        var pending = pendingFollowUps[requestId];
        if (!pending) return;
        delete pendingFollowUps[requestId];
        pending.resolve(false);
      }, 60000]);
    });
  }

  function setWidgetState(next) {
    var problem = stateProblemOf(next);
    if (problem) return Promise.reject(new TypeError(problem));
    var normalized = { modelContent: next.modelContent, privateContent: next.privateContent };
    var previous = widgetState;
    widgetState = normalized;
    announceGlobals();
    var requestId = 'w' + (++writeSequence);
    return new PromiseCtor(function (resolve, reject) {
      pendingWrites[requestId] = { resolve: resolve, reject: reject, previous: previous };
      send({ type: '${WIDGET_STATE_WRITE_MESSAGE}', requestId: requestId, state: normalized });
      callNative(timerFn, window, [function () {
        var pending = pendingWrites[requestId];
        if (!pending) return;
        delete pendingWrites[requestId];
        widgetState = previous;
        announceGlobals();
        reject(new ErrorCtor('The host did not confirm the widget state in time'));
      }, 30000]);
    });
  }

  function editable(node) {
    var element = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!element) return false;
    if (element.tagName === 'INPUT') return /^(?:text|search|url|tel|email|password|number)$/.test(element.type);
    if (element.tagName === 'TEXTAREA') return true;
    return !/^(?:SELECT|BUTTON)$/.test(element.tagName) && !!element.isContentEditable;
  }

  function activeElement() {
    var element = doc.activeElement;
    while (element && element.shadowRoot && element.shadowRoot.activeElement) element = element.shadowRoot.activeElement;
    return element;
  }

  function watchShadow(root) {
    var element = root;
    while (element && element.shadowRoot) {
      if (!shadowRoots.has(element.shadowRoot)) {
        shadowRoots.add(element.shadowRoot);
        element.shadowRoot.addEventListener('focusin', function () { reportSelection(true); });
      }
      element = element.shadowRoot.activeElement;
    }
  }

  function reportSelection(force) {
    clearTimeout(selectionTimer);
    selectionTimer = 0;
    var editing = editable(activeElement());
    var selection = window.getSelection();
    var text = selection && !editing && !editable(selection.anchorNode) && !editable(selection.focusNode)
      ? selection.toString().trim().slice(0, selectionLimit)
      : '';
    var rect = { top: 0, left: 0, width: 0, height: 0 };
    var anchor = null;
    if (text && selection.rangeCount) {
      var box = selection.getRangeAt(0).getBoundingClientRect();
      rect = { top: box.top, left: box.left, width: box.width, height: box.height };
      anchor = anchorOf(selection.getRangeAt(0));
    } else {
      text = '';
    }
    if (text === lastSelection && !(force && text) && !editing) return;
    lastSelection = text;
    send({ type: '${SELECTION_MESSAGE}', text: text, rect: rect, anchor: anchor, dismiss: editing });
  }

  function reveal(anchor) {
    var range = rangeOf(anchor);
    if (!range) return;
    var node = range.startContainer;
    var element = node && (node.nodeType === 1 ? node : node.parentElement);
    if (element && element.scrollIntoView) element.scrollIntoView({ block: 'center', inline: 'nearest' });
    paint('tr-chat-quote-flash', [range]);
    clearTimeout(flashTimer);
    flashTimer = setTimeout(function () { paint('tr-chat-quote-flash', []); }, ${FLASH_DURATION_MS});
  }

  function onPortMessage(event) {
    var message = callNative(dataOf, event, []);
    if (!message) return;
    if (message.type === '${THEME_MESSAGE}') { applyTheme(message); return; }
    if (message.type === '${POINTER_MESSAGE}') {
      if (message.over === true) doc.documentElement.setAttribute('data-tr-pointer', '');
      else doc.documentElement.removeAttribute('data-tr-pointer');
      return;
    }
    if (message.type === '${MARKS_MESSAGE}') {
      marks = Array.isArray(message.marks) ? message.marks : [];
      rebuild();
      return;
    }
    if (message.type === '${CLEAR_SELECTION_MESSAGE}') {
      lastSelection = '';
      clearTimeout(selectionTimer);
      selectionTimer = 0;
      var selection = window.getSelection();
      if (selection && !editable(activeElement())) selection.removeAllRanges();
      return;
    }
    if (message.type === '${REVEAL_MESSAGE}') reveal(message.anchor);
    if (message.type === '${WIDGET_STATE_MESSAGE}') {
      var incoming = message.state;
      widgetState = incoming && typeof incoming === 'object'
        ? {
          modelContent: incoming.modelContent === undefined ? null : incoming.modelContent,
          privateContent: incoming.privateContent === undefined ? null : incoming.privateContent
        }
        : { modelContent: null, privateContent: null };
      announceGlobals();
      return;
    }
    if (message.type === '${TWEAK_RESEND_MESSAGE}') {
      for (var resendIndex = 0; resendIndex < tweakResendListeners.length; resendIndex++) {
        try { tweakResendListeners[resendIndex](); } catch (error) {}
      }
      return;
    }
    if (message.type === '${TWEAK_PREVIEW_MESSAGE}') {
      var preview = message.preview && typeof message.preview === 'object' ? message.preview : {};
      if (callNative(objectKeys, ObjectCtor, [preview]).length > 0) lastTweakPreview = preview;
      for (var tweakIndex = 0; tweakIndex < tweakListeners.length; tweakIndex++) {
        try { tweakListeners[tweakIndex](preview); } catch (error) {}
      }
      return;
    }
    if (message.type === '${FOLLOW_UP_RESULT_MESSAGE}') {
      var pendingFollowUp = pendingFollowUps[message.requestId];
      if (!pendingFollowUp) return;
      delete pendingFollowUps[message.requestId];
      pendingFollowUp.resolve(message.sent === true);
      return;
    }
    if (message.type === '${WIDGET_STATE_RESULT_MESSAGE}') {
      var pending = pendingWrites[message.requestId];
      if (!pending) return;
      delete pendingWrites[message.requestId];
      if (message.ok === true) { pending.resolve(true); return; }
      widgetState = pending.previous;
      announceGlobals();
      pending.reject(new ErrorCtor(typeof message.error === 'string' ? message.error : 'The widget state was not saved'));
      return;
    }
  }

  function onWindowMessage(event) {
    if (callNative(isTrusted, event, []) !== true) return;
    if (callNative(sourceOf, event, []) !== parentWindow) return;
    var message = callNative(dataOf, event, []);
    if (!message || message.nonce !== nonce) return;
    if (message.type === '${VISUALIZATION_HELLO_MESSAGE}') { callNative(stopImmediate, event, []); announce(); return; }
    if (message.type !== '${VISUALIZATION_PORT_MESSAGE}') return;
    var ports = callNative(portsOf, event, []);
    var received = ports && ports[0];
    if (callNative(hasInstance, MessagePortCtor, [received]) !== true) return;
    callNative(stopImmediate, event, []);
    callNative(windowRemoveEventListener, window, ['message', onWindowMessage, true]);
    port = received;
    callNative(portAddEventListener, port, ['message', onPortMessage]);
    callNative(portStart, port, []);
    for (var index = 0; index < queue.length; index++) callNative(portPostMessage, port, [queue[index]]);
    queue.length = 0;
  }

  function measure() {
    var root = doc.documentElement;
    var body = doc.body;
    var height = Math.max(root.scrollHeight, root.getBoundingClientRect().height, body ? body.getBoundingClientRect().height : 0);
    var inset = window.innerHeight - root.clientHeight;
    if (inset > 0) height += inset;
    height = Math.max(1, Math.ceil(height));
    if (height === lastHeight) return;
    lastHeight = height;
    send({ type: '${SIZE_MESSAGE}', height: height });
  }

  doc.addEventListener('click', function (event) {
    var target = event.target;
    var link = target && target.closest ? target.closest('a[href]') : null;
    if (!link) return;
    var url;
    try { url = new URLCtor(link.getAttribute('href'), doc.baseURI); } catch (error) { return; }
    if (!/^(?:https?:|mailto:)$/.test(url.protocol)) return;
    if (callNative(isTrusted, event, []) !== true) return;
    var activation = navigator.userActivation;
    if (!activation || activation.isActive !== true) return;
    event.preventDefault();
    send({ type: '${OPEN_LINK_MESSAGE}', url: url.href });
  }, true);

  doc.addEventListener('focusin', function () { watchShadow(activeElement()); });
  doc.addEventListener('selectionchange', function () {
    if (selecting) return;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(function () { reportSelection(false); }, 200);
  });
  doc.addEventListener('mousedown', function () { selecting = true; }, true);
  doc.addEventListener('mouseup', function () {
    selecting = false;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(function () { reportSelection(true); }, 10);
  }, true);
  window.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' || !lastSelection || event.isComposing) return;
    if (callNative(isTrusted, event, []) !== true) return;
    send({ type: '${SELECTION_ESCAPE_MESSAGE}' });
  }, true);

  doc.addEventListener('click', function (event) {
    var selection = window.getSelection();
    if (!ranges.length || (selection && !selection.isCollapsed)) return;
    var x = event.clientX;
    var y = event.clientY;
    var id = '';
    var rect = { top: y, left: x, width: 0, height: 0 };
    for (var index = 0; index < ranges.length && !id; index++) {
      var boxes = ranges[index].range.getClientRects();
      for (var boxIndex = 0; boxIndex < boxes.length; boxIndex++) {
        var box = boxes[boxIndex];
        if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
          id = ranges[index].id;
          var bounds = ranges[index].range.getBoundingClientRect();
          rect = { top: bounds.top, left: bounds.left, width: bounds.width, height: bounds.height };
          break;
        }
      }
    }
    send({ type: '${MARK_CLICK_MESSAGE}', id: id, rect: rect });
  });

  function nestedScroll(target) {
    var element = target && (target.nodeType === 1 ? target : target.parentElement);
    while (element && element !== doc.documentElement && element !== doc.body) {
      if (element.scrollTop > 0 && /^(?:auto|scroll)$/.test(window.getComputedStyle(element).overflowY)) return true;
      element = element.parentElement;
    }
    var scrolling = doc.scrollingElement;
    return !!(scrolling && scrolling.scrollTop > 0);
  }

  window.addEventListener('wheel', function (event) {
    if (callNative(isTrusted, event, []) !== true || event.defaultPrevented || event.ctrlKey || event.deltaY >= 0) return;
    if (!nestedScroll(event.target)) send({ type: '${SCROLL_MESSAGE}', direction: 'up' });
  }, { passive: true });
  var touchX = null;
  var touchY = null;
  window.addEventListener('touchstart', function (event) {
    var touch = event.touches[0];
    touchX = touch ? touch.clientX : null;
    touchY = touch ? touch.clientY : null;
  }, { passive: true });
  window.addEventListener('touchmove', function (event) {
    var touch = event.touches[0];
    if (!touch || touchX === null || touchY === null) return;
    var dx = touch.clientX - touchX;
    var dy = touch.clientY - touchY;
    touchX = touch.clientX;
    touchY = touch.clientY;
    if (callNative(isTrusted, event, []) !== true || event.defaultPrevented || Math.abs(dy) <= Math.abs(dx)) return;
    if (dy < 0) send({ type: '${SCROLL_MESSAGE}', direction: 'down' });
    else if (!nestedScroll(event.target)) send({ type: '${SCROLL_MESSAGE}', direction: 'up' });
  }, { passive: true });

  new MutationObserverCtor(function () {
    if (!marks.length) return;
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(rebuild, 100);
  }).observe(doc.documentElement, { subtree: true, childList: true, characterData: true });

  window.addEventListener('resize', measure);
  var ResizeObserverCtor = window.ResizeObserver;
  if (ResizeObserverCtor) {
    var observer = new ResizeObserverCtor(function () { measure(); });
    observer.observe(doc.documentElement);
    doc.addEventListener('DOMContentLoaded', function () { if (doc.body) observer.observe(doc.body); });
  }
  doc.addEventListener('DOMContentLoaded', measure);
  window.addEventListener('load', measure);

  var pialoApi = {};
  try {
    Object.defineProperty(pialoApi, 'widgetState', { enumerable: true, get: function () { return widgetState; } });
  } catch (error) {}
  pialoApi.setWidgetState = setWidgetState;
  pialoApi.sendFollowUpMessage = sendFollowUpMessage;
  pialoApi.tweak = {
    register: function (payload) { send({ type: '${TWEAK_REGISTER_MESSAGE}', payload: payload }); },
    update: function (payload) { send({ type: '${TWEAK_UPDATE_MESSAGE}', payload: payload }); },
    dispose: function (groupId) { send({ type: '${TWEAK_DISPOSE_MESSAGE}', groupId: groupId }); },
    subscribe: function (listener) {
      tweakListeners.push(listener);
      if (lastTweakPreview) {
        try { listener(lastTweakPreview); } catch (error) {}
      }
      return function () {
        var index = tweakListeners.indexOf(listener);
        if (index !== -1) tweakListeners.splice(index, 1);
      };
    },
    resend: function (listener) {
      tweakResendListeners.push(listener);
      return function () {
        var index = tweakResendListeners.indexOf(listener);
        if (index !== -1) tweakResendListeners.splice(index, 1);
      };
    }
  };
  try {
    Object.defineProperty(window, 'pialo', { configurable: true, value: pialoApi });
  } catch (error) {}

  window.addEventListener('message', onWindowMessage, true);
  if (script && script.parentNode) script.parentNode.removeChild(script);
  measure();
  announce();
})();`;
}
