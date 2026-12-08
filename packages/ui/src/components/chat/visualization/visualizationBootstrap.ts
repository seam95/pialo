import { VISUALIZATION_FOLLOW_UP_MAX_CONTEXT_BYTES } from '@pialo/contracts';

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
  LAYER_ORDER,
} from './visualizationMessages';

export const VISUALIZATION_READY_MESSAGE = 'pialo-visualization-ready';
export const VISUALIZATION_PORT_MESSAGE = 'pialo-visualization-port';
export const VISUALIZATION_HELLO_MESSAGE = 'pialo-visualization-hello';
export const VISUALIZATION_MAX_HEIGHT = 20_000;
export const VISUALIZATION_SELECTION_MAX_LENGTH = 20_000;
export const VISUALIZATION_WIDGET_STATE_MAX_BYTES = 16 * 1024;

export interface VisualizationBootstrapOptions {
  nonce: string;
}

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
  var promiseRejectFn = PromiseCtor.reject;
  var ErrorCtor = Error;
  var TypeErrorCtor = TypeError;
  var RangeErrorCtor = RangeError;
  var encodeFn = TextEncoderCtor && TextEncoderCtor.prototype.encode;
  var timerFn = window.setTimeout;
  var navigatorRef = window.navigator;
  var navigatorProtoCtor = window.Navigator;
  var userActivationDescriptor = navigatorProtoCtor ? descriptorOf(navigatorProtoCtor.prototype, 'userActivation') : null;
  var userActivationGet = userActivationDescriptor && userActivationDescriptor.get ? userActivationDescriptor.get : null;
  var UserActivationCtor = window.UserActivation;
  var isActiveDescriptor = UserActivationCtor ? descriptorOf(UserActivationCtor.prototype, 'isActive') : null;
  var isActiveGet = isActiveDescriptor && isActiveDescriptor.get ? isActiveDescriptor.get : null;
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
          if (key === '__proto__' || key === 'constructor' || key === 'prototype') return 'The widget state cannot hold a prototype key';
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
    if (TextEncoderCtor && encodeFn) {
      try {
        size = callNative(encodeFn, new TextEncoderCtor(), [text]).length;
      } catch (error) {
        size = text.length;
      }
    }
    if (size > widgetStateLimit) return 'The widget state is limited to ' + widgetStateLimit + ' bytes';
    return null;
  }

  function sendFollowUpMessage(request) {
    var activation = userActivationGet ? callNative(userActivationGet, navigatorRef, []) : navigatorRef.userActivation;
    var active = activation && (isActiveGet ? callNative(isActiveGet, activation, []) : activation.isActive);
    if (active !== true) {
      return callNative(promiseRejectFn, PromiseCtor, [new ErrorCtor('Sending a follow-up message requires a user gesture')]);
    }
    var input = request || {};
    var prompt = input.prompt;
    if (typeof prompt !== 'string' || prompt.trim() === '') {
      return callNative(promiseRejectFn, PromiseCtor, [new TypeErrorCtor('A follow-up prompt is required')]);
    }
    var title = input.title;
    if (title !== undefined && (typeof title !== 'string' || title.length > 250)) {
      return callNative(promiseRejectFn, PromiseCtor, [new TypeErrorCtor('The follow-up title is too long')]);
    }
    var context = input.context;
    if (context !== undefined) {
      var contextProblem = jsonProblemOf(context);
      if (contextProblem) return callNative(promiseRejectFn, PromiseCtor, [new TypeErrorCtor(contextProblem)]);
      var contextText = callNative(stringifyFn, JsonCtor, [context]);
      var contextSize = TextEncoderCtor && encodeFn ? callNative(encodeFn, new TextEncoderCtor(), [contextText]).length : contextText.length;
      if (contextSize > ${VISUALIZATION_FOLLOW_UP_MAX_CONTEXT_BYTES}) {
        return callNative(promiseRejectFn, PromiseCtor, [new RangeErrorCtor('The follow-up reference data is limited to ${VISUALIZATION_FOLLOW_UP_MAX_CONTEXT_BYTES} bytes')]);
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
    if (problem) return callNative(promiseRejectFn, PromiseCtor, [new TypeErrorCtor(problem)]);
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
    if (message.type === '${REVEAL_MESSAGE}') { reveal(message.anchor); return; }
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
    var activation = userActivationGet ? callNative(userActivationGet, navigatorRef, []) : navigatorRef.userActivation;
    var active = activation && (isActiveGet ? callNative(isActiveGet, activation, []) : activation.isActive);
    if (active !== true) return;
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
    Object.freeze(pialoApi.tweak);
    Object.freeze(pialoApi);
    Object.defineProperty(window, 'pialo', { configurable: false, writable: false, value: pialoApi });
  } catch (error) {}

  window.addEventListener('message', onWindowMessage, true);
  if (script && script.parentNode) script.parentNode.removeChild(script);
  measure();
  announce();
})();`;
}
