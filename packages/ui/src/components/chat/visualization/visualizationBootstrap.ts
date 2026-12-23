import { VISUALIZATION_FOLLOW_UP_MAX_CONTEXT_BYTES } from '@pialo/contracts';

import { createQuoteCapsulePlacer } from '../message/quoteCapsulePlacer';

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
  var portClose = portPrototype && portPrototype.close;
  var reflectRef = Reflect;
  var applyNative = reflectRef.apply;
  var reflectConstruct = reflectRef.construct;
  var hasInstance = MessagePortCtor && MessagePortCtor[Symbol.hasInstance];
  if (!portPostMessage || !portStart || !portAddEventListener || !applyNative || !reflectConstruct || !hasInstance) return;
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
  var objectCreate = ObjectCtor.create;
  var objectGetPrototypeOf = ObjectCtor.getPrototypeOf;
  var ArrayCtor = window.Array;
  var arrayIsArray = ArrayCtor.isArray;
  var StringCtor = window.String;
  var stringTrim = StringCtor.prototype.trim;
  var stringSlice = StringCtor.prototype.slice;
  var stringReplace = StringCtor.prototype.replace;
  var RegExpCtor = window.RegExp;
  var regexpTest = RegExpCtor.prototype.test;
  var themeNamePattern = /^--[a-z0-9-]+$/;
  var themeValuePattern = /[;{}<>]/g;
  var linkProtocolPattern = /^(?:https?:|mailto:)$/;
  var ElementCtor = window.Element;
  var getAttributeFn = ElementCtor && ElementCtor.prototype.getAttribute;
  var NodeCtor = window.Node;
  var DocumentCtor = window.Document;
  var documentBaseUriDescriptor = NodeCtor ? descriptorOf(NodeCtor.prototype, 'baseURI') : null;
  if (!documentBaseUriDescriptor || !documentBaseUriDescriptor.get) {
    documentBaseUriDescriptor = DocumentCtor ? descriptorOf(DocumentCtor.prototype, 'baseURI') : null;
  }
  var documentBaseUriGet = documentBaseUriDescriptor && documentBaseUriDescriptor.get ? documentBaseUriDescriptor.get : null;
  var urlProtocolDescriptor = URLCtor ? descriptorOf(URLCtor.prototype, 'protocol') : null;
  var urlProtocolGet = urlProtocolDescriptor && urlProtocolDescriptor.get ? urlProtocolDescriptor.get : null;
  var urlHrefDescriptor = URLCtor ? descriptorOf(URLCtor.prototype, 'href') : null;
  var urlHrefGet = urlHrefDescriptor && urlHrefDescriptor.get ? urlHrefDescriptor.get : null;
  var NumberCtor = window.Number;
  var numberIsFiniteFn = NumberCtor.isFinite;
  var PromiseCtor = Promise;
  var promiseRejectFn = PromiseCtor.reject;
  var ErrorCtor = Error;
  var TypeErrorCtor = TypeError;
  var RangeErrorCtor = RangeError;
  var encodeFn = TextEncoderCtor && TextEncoderCtor.prototype.encode;
  var typedArrayPrototype = window.Uint8Array ? objectGetPrototypeOf(window.Uint8Array.prototype) : null;
  var typedArrayByteLengthDescriptor = typedArrayPrototype ? descriptorOf(typedArrayPrototype, 'byteLength') : null;
  if (!typedArrayByteLengthDescriptor || !typedArrayByteLengthDescriptor.get) {
    typedArrayByteLengthDescriptor = window.Uint8Array ? descriptorOf(window.Uint8Array.prototype, 'byteLength') : null;
  }
  var typedArrayByteLengthGet = typedArrayByteLengthDescriptor && typedArrayByteLengthDescriptor.get ? typedArrayByteLengthDescriptor.get : null;
  var HighlightCtor = window.Highlight;
  var highlightRegistry = window.CSS ? window.CSS.highlights : null;
  var highlightPrototype = highlightRegistry ? objectGetPrototypeOf(highlightRegistry) : null;
  var highlightsSet = highlightRegistry ? (highlightPrototype && highlightPrototype.set) || highlightRegistry.set : null;
  var highlightsDelete = highlightRegistry ? (highlightPrototype && highlightPrototype.delete) || highlightRegistry.delete : null;
  var getSelectionFn = window.getSelection;
  var SelectionCtor = window.Selection;
  var selectionToString = SelectionCtor && SelectionCtor.prototype.toString;
  var timerFn = window.setTimeout;
  var navigatorRef = window.navigator;
  var userActivationRef = navigatorRef ? navigatorRef.userActivation : null;
  var userActivationPrototype = userActivationRef ? objectGetPrototypeOf(userActivationRef) : null;
  var isActiveDescriptor = userActivationPrototype ? descriptorOf(userActivationPrototype, 'isActive') : null;
  var isActiveGet = isActiveDescriptor && isActiveDescriptor.get ? isActiveDescriptor.get : null;
  var dispatchEvent = window.dispatchEvent;
  var nonce = ${scriptJson(nonce)};
  var selectionLimit = ${VISUALIZATION_SELECTION_MAX_LENGTH};
  var widgetStateLimit = ${VISUALIZATION_WIDGET_STATE_MAX_BYTES};
  var lastTheme = { appearance: 'dark', variables: {} };
  var widgetState = { modelContent: null, privateContent: null };
  var confirmedWidgetState = widgetState;
  var widgetStateVersion = 0;
  var pendingWrites = callNative(objectCreate, ObjectCtor, [null]);
  var writeSequence = 0;
  var pendingFollowUps = callNative(objectCreate, ObjectCtor, [null]);
  var followUpSequence = 0;
  var tweakListeners = [];
  var tweakResendListeners = [];
  var lastTweakPreview = null;
  var port = null;
  var awaitingPort = true;
  var queueHead = null;
  var queueTail = null;
  var marks = [];
  var ranges = [];
  var shadowRoots = new WeakSet();
  var lastSelection = '';
  var lastHeight = 0;
  var overflowContent = -1;
  var overflowHeight = 0;
  var selecting = false;
  var selectionTimer = 0;
  var flashTimer = 0;
  var capsulePlacer = (${createQuoteCapsulePlacer.toString()})();
  var capsuleContainer = null;
  var capsuleObserver = null;
  var capsuleKey = '';
  var capsuleWork = 0;
  var capsuleTimer = 0;

  function callNative(target, self, args) {
    return applyNative(target, self, args);
  }

  function enqueue(message) {
    var node = callNative(objectCreate, ObjectCtor, [null]);
    node.message = message;
    node.next = null;
    if (queueTail === null) queueHead = node;
    else queueTail.next = node;
    queueTail = node;
  }

  function flushQueue() {
    var node = queueHead;
    queueHead = null;
    queueTail = null;
    while (node !== null) {
      callNative(portPostMessage, port, [node.message]);
      node = node.next;
    }
  }

  function send(message) {
    if (port) { callNative(portPostMessage, port, [message]); return; }
    enqueue(message);
  }

  function announce() {
    callNative(postToParent, parentWindow, [{ type: '${VISUALIZATION_READY_MESSAGE}', nonce: nonce }, '*']);
  }

  function gestureActive() {
    if (!userActivationRef || !isActiveGet) return false;
    return callNative(isActiveGet, userActivationRef, []) === true;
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
    if (!HighlightCtor || !highlightsSet || !highlightsDelete) return;
    if (list.length) callNative(highlightsSet, highlightRegistry, [name, callNative(reflectConstruct, reflectRef, [HighlightCtor, list])]);
    else callNative(highlightsDelete, highlightRegistry, [name]);
  }

  function validMark(item) {
    var anchor = item && item.anchor;
    if (!anchor || typeof item.id !== 'string' || typeof anchor.text !== 'string' || typeof anchor.prefix !== 'string' || typeof anchor.suffix !== 'string' || typeof anchor.start !== 'number' || !callNative(numberIsFiniteFn, NumberCtor, [anchor.start])) return false;
    if (item.readOnly !== undefined && typeof item.readOnly !== 'boolean') return false;
    if (item.number === undefined) return true;
    return typeof item.number === 'number' && callNative(numberIsFiniteFn, NumberCtor, [item.number]) && Math.floor(item.number) === item.number && item.number > 0;
  }

  function capsuleAnchors() {
    var docEl = doc.documentElement;
    var sx = window.scrollX || 0;
    var sy = window.scrollY || 0;
    var span = { left: -sx, right: Math.max(docEl.scrollWidth, docEl.clientWidth) - sx };
    var limits = { top: -sy, bottom: Math.max(docEl.scrollHeight, window.innerHeight) - sy };
    var list = [];
    for (var i = 0; i < ranges.length; i++) {
      var found = ranges[i].number && capsulePlacer.lineOf(ranges[i].range);
      if (found) list.push({ id: ranges[i].id, number: ranges[i].number, line: found.line, rtl: found.rtl, text: span, column: span, limits: limits });
    }
    return list;
  }

  function sendMarkClick(id, rect) {
    send({ type: '${MARK_CLICK_MESSAGE}', id: id, rect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height } });
  }

  function buildCapsule(placement) {
    var button = doc.createElement('button');
    button.type = 'button';
    button.className = 'tr-chat-quote-capsule';
    button.setAttribute('data-tr-quote-capsule', placement.id);
    button.style.left = (placement.left + (window.scrollX || 0)) + 'px';
    button.style.top = (placement.top + (window.scrollY || 0)) + 'px';
    button.style.width = placement.width + 'px';
    button.textContent = String(placement.number);
    button.addEventListener('click', function (event) {
      event.stopPropagation();
      for (var i = 0; i < ranges.length; i++) {
        if (ranges[i].id === placement.id) {
          sendMarkClick(placement.id, ranges[i].range.getBoundingClientRect());
          break;
        }
      }
    });
    return button;
  }

  function placeCapsules(force) {
    if (!doc.body) return;
    var anchors = capsuleAnchors();
    var sx = window.scrollX || 0;
    var sy = window.scrollY || 0;
    var nextKey = anchors.map(function (anchor) {
      var line = anchor.line;
      return [anchor.id, line.left + sx, line.top + sy, line.right + sx, line.bottom + sy, anchor.text.right + sx].map(function (value) {
        return typeof value === 'number' ? Math.round(value * 10) : value;
      }).join(' ');
    }).join('\\n');
    if (!force && nextKey === capsuleKey) return;
    capsuleKey = nextKey;
    var placed = capsulePlacer.place(doc.body, anchors);
    var changedDom = false;
    if (placed.length) {
      if (!capsuleContainer) {
        capsuleContainer = doc.createElement('div');
        capsuleContainer.className = 'tr-chat-quote-capsules';
        capsuleContainer.setAttribute('data-tr-quote-capsules', '');
      }
      capsuleContainer.replaceChildren.apply(capsuleContainer, placed.map(buildCapsule));
      if (!capsuleContainer.isConnected) doc.documentElement.appendChild(capsuleContainer);
      changedDom = true;
    } else if (capsuleContainer) {
      capsuleContainer.remove();
      changedDom = true;
    }
    if (changedDom && capsuleObserver) capsuleObserver.takeRecords();
  }

  function scheduleCapsules(work) {
    if (!marks.length) return;
    capsuleWork |= work;
    if (capsuleTimer) return;
    capsuleTimer = setTimeout(function () {
      var due = capsuleWork;
      capsuleTimer = 0;
      capsuleWork = 0;
      if (!doc.body) return;
      if (due & 1) rebuild();
      placeCapsules(Boolean(due & 2));
    }, 100);
  }

  function capsuleWorkFor(records) {
    var work = 0;
    var targets = new Set();
    for (var i = 0; i < records.length; i++) {
      var record = records[i];
      var target = record.target && record.target.nodeType === 1 ? record.target : record.target && record.target.parentElement;
      if (target && target.closest && target.closest('[data-tr-quote-capsules]')) continue;
      if (record.type !== 'attributes') work |= 1;
      if (target) targets.add(target);
    }
    if (targets.size > 20) return work | 2;
    var anchors = capsuleAnchors();
    if (anchors.length) {
      targets.forEach(function (element) {
        if (element && capsulePlacer.isWithinReach(element.getBoundingClientRect(), anchors)) work |= 2;
      });
    }
    return work;
  }

  function rebuild() {
    ranges = [];
    var all = [];
    var focused = [];
    for (var index = 0; index < marks.length; index++) {
      var range = rangeOf(marks[index].anchor);
      if (!range) continue;
      ranges.push({ id: marks[index].id, number: marks[index].number, range: range });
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
      if (callNative(regexpTest, themeNamePattern, [name]) === true) {
        var themeValue = callNative(StringCtor, undefined, [message.variables[name]]);
        declarations += name + ':' + callNative(stringReplace, themeValue, [themeValuePattern, '']) + ';';
      }
    }
    style.textContent = ${scriptJson(LAYER_ORDER)} + '@layer pialo{' + declarations + '}}';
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
    var stack = null;
    function check(item) {
      if (item === null) return null;
      var tag = callNative(objectToString, item, []);
      if (tag === '[object String]' || tag === '[object Boolean]') return null;
      if (tag === '[object Number]') return callNative(numberIsFiniteFn, NumberCtor, [item]) ? null : 'The widget state cannot hold NaN or Infinity';
      if (tag !== '[object Array]' && tag !== '[object Object]') return 'The widget state can only hold JSON values';
      if (tag === '[object Object]' && item.type === 'image') return 'The widget state cannot hold an image attachment';
      var visited = stack;
      while (visited !== null) {
        if (visited.value === item) return 'The widget state cannot be circular';
        visited = visited.next;
      }
      var pushed = callNative(objectCreate, ObjectCtor, [null]);
      pushed.value = item;
      pushed.next = stack;
      stack = pushed;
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
      stack = stack.next;
      return null;
    }
    return check(value);
  }

  function byteLengthOf(text) {
    if (!TextEncoderCtor || !encodeFn) return text.length;
    try {
      var encoded = callNative(encodeFn, new TextEncoderCtor(), [text]);
      return typedArrayByteLengthGet ? callNative(typedArrayByteLengthGet, encoded, []) : encoded.length;
    } catch (error) {
      return text.length;
    }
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
    var size = byteLengthOf(text);
    if (size > widgetStateLimit) return 'The widget state is limited to ' + widgetStateLimit + ' bytes';
    return null;
  }

  function sendFollowUpMessage(request) {
    if (gestureActive() !== true) {
      return callNative(promiseRejectFn, PromiseCtor, [new ErrorCtor('Sending a follow-up message requires a user gesture')]);
    }
    var input = request || {};
    var prompt = input.prompt;
    if (typeof prompt !== 'string' || callNative(stringTrim, prompt, []) === '') {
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
      var contextText;
      try {
        contextText = callNative(stringifyFn, JsonCtor, [context]);
      } catch (error) {
        return callNative(promiseRejectFn, PromiseCtor, [new TypeErrorCtor('The follow-up reference data must be JSON serializable')]);
      }
      if (!contextText) {
        return callNative(promiseRejectFn, PromiseCtor, [new TypeErrorCtor('The follow-up reference data must be JSON serializable')]);
      }
      var contextSize = byteLengthOf(contextText);
      if (contextSize > ${VISUALIZATION_FOLLOW_UP_MAX_CONTEXT_BYTES}) {
        return callNative(promiseRejectFn, PromiseCtor, [new RangeErrorCtor('The follow-up reference data is limited to ${VISUALIZATION_FOLLOW_UP_MAX_CONTEXT_BYTES} bytes')]);
      }
    }
    var requestId = 'f' + (++followUpSequence);
    var message = { type: '${FOLLOW_UP_MESSAGE}', requestId: requestId, prompt: callNative(stringSlice, prompt, [0, 4000]) };
    if (title !== undefined) message.title = callNative(stringSlice, title, [0, 250]);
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
    widgetStateVersion += 1;
    widgetState = normalized;
    announceGlobals();
    var requestId = 'w' + (++writeSequence);
    return new PromiseCtor(function (resolve, reject) {
      pendingWrites[requestId] = { resolve: resolve, reject: reject, state: normalized };
      send({ type: '${WIDGET_STATE_WRITE_MESSAGE}', requestId: requestId, state: normalized });
      callNative(timerFn, window, [function () {
        var pending = pendingWrites[requestId];
        if (!pending) return;
        delete pendingWrites[requestId];
        if (widgetState === pending.state) {
          widgetState = confirmedWidgetState;
          announceGlobals();
        }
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
    var selection = getSelectionFn ? callNative(getSelectionFn, window, []) : window.getSelection();
    var selectedText = selection && selectionToString ? callNative(selectionToString, selection, []) : '';
    var text = selection && !editing && !editable(selection.anchorNode) && !editable(selection.focusNode)
      ? callNative(stringSlice, callNative(stringTrim, selectedText, []), [0, selectionLimit])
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
      var incomingMarks = callNative(arrayIsArray, ArrayCtor, [message.marks]) ? message.marks : [];
      marks = incomingMarks.filter(validMark);
      rebuild();
      placeCapsules(true);
      return;
    }
    if (message.type === '${CLEAR_SELECTION_MESSAGE}') {
      lastSelection = '';
      clearTimeout(selectionTimer);
      selectionTimer = 0;
      var selection = getSelectionFn ? callNative(getSelectionFn, window, []) : window.getSelection();
      if (selection && !editable(activeElement())) selection.removeAllRanges();
      return;
    }
    if (message.type === '${REVEAL_MESSAGE}') { reveal(message.anchor); return; }
    if (message.type === '${WIDGET_STATE_MESSAGE}') {
      var incoming = message.state;
      widgetStateVersion += 1;
      widgetState = incoming && typeof incoming === 'object'
        ? {
          modelContent: incoming.modelContent === undefined ? null : incoming.modelContent,
          privateContent: incoming.privateContent === undefined ? null : incoming.privateContent
        }
        : { modelContent: null, privateContent: null };
      confirmedWidgetState = widgetState;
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
      lastTweakPreview = callNative(objectKeys, ObjectCtor, [preview]).length > 0 ? preview : null;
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
      if (message.ok === true) { confirmedWidgetState = pending.state; pending.resolve(true); return; }
      if (widgetState === pending.state) {
        widgetState = confirmedWidgetState;
        announceGlobals();
      }
      pending.reject(new ErrorCtor(typeof message.error === 'string' ? message.error : 'The widget state was not saved'));
      return;
    }
  }

  function onWindowMessage(event) {
    if (callNative(isTrusted, event, []) !== true) return;
    if (callNative(sourceOf, event, []) !== parentWindow) return;
    var message = callNative(dataOf, event, []);
    if (!message || message.nonce !== nonce) return;
    if (message.type === '${VISUALIZATION_HELLO_MESSAGE}') {
      callNative(stopImmediate, event, []);
      awaitingPort = true;
      announce();
      return;
    }
    if (message.type !== '${VISUALIZATION_PORT_MESSAGE}') return;
    var ports = callNative(portsOf, event, []);
    var received = ports && ports[0];
    if (callNative(hasInstance, MessagePortCtor, [received]) !== true) return;
    callNative(stopImmediate, event, []);
    if (!awaitingPort) return;
    if (port && portClose) callNative(portClose, port, []);
    port = received;
    awaitingPort = false;
    callNative(portAddEventListener, port, ['message', onPortMessage]);
    callNative(portStart, port, []);
    flushQueue();
  }

  function measure() {
    scheduleCapsules(0);
    var root = doc.documentElement;
    var body = doc.body;
    if (!body) return;
    var rootHeight = root.getBoundingClientRect().height;
    var bodyRect = body.getBoundingClientRect();
    var contentHeight = Math.max(rootHeight, bodyRect.height);
    var bodyOverflow = window.getComputedStyle(body).overflowY;
    if (!/^(?:hidden|clip|scroll|auto)$/.test(bodyOverflow)) {
      var scale = body.offsetHeight ? bodyRect.height / body.offsetHeight : 1;
      var bodyBottom = bodyRect.top + (window.scrollY || 0) + (body.clientTop + body.scrollHeight) * scale;
      if (bodyBottom > contentHeight) contentHeight = bodyBottom;
    }
    var height = contentHeight;
    if (root.scrollHeight > root.clientHeight) {
      if (root.scrollHeight > contentHeight) {
        height = root.scrollHeight;
        overflowContent = contentHeight;
        overflowHeight = height;
      } else {
        overflowContent = -1;
        overflowHeight = 0;
      }
    } else if (overflowContent >= 0 && Math.abs(contentHeight - overflowContent) < 1 && root.clientHeight >= overflowHeight) {
      height = overflowHeight;
    } else {
      overflowContent = -1;
      overflowHeight = 0;
    }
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
    var href = getAttributeFn ? callNative(getAttributeFn, link, ['href']) : link.getAttribute('href');
    if (typeof href !== 'string') return;
    var base;
    try {
      base = documentBaseUriGet ? callNative(documentBaseUriGet, doc, []) : doc.baseURI;
    } catch (error) {
      try { base = doc.baseURI; } catch (innerError) { base = window.location.href; }
    }
    var url;
    try { url = new URLCtor(href, base); } catch (error) { return; }
    var protocol = urlProtocolGet ? callNative(urlProtocolGet, url, []) : url.protocol;
    if (callNative(regexpTest, linkProtocolPattern, [protocol]) !== true) return;
    if (callNative(isTrusted, event, []) !== true) return;
    if (gestureActive() !== true) return;
    event.preventDefault();
    var normalized = urlHrefGet ? callNative(urlHrefGet, url, []) : url.href;
    send({ type: '${OPEN_LINK_MESSAGE}', url: normalized });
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
    var selection = getSelectionFn ? callNative(getSelectionFn, window, []) : window.getSelection();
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
    sendMarkClick(id, rect);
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

  capsuleObserver = new MutationObserverCtor(function (records) {
    if (!marks.length) return;
    scheduleCapsules(capsuleWorkFor(records));
  });
  capsuleObserver.observe(doc.documentElement, { subtree: true, childList: true, characterData: true, attributeFilter: ['style', 'class', 'hidden', 'open'] });
  ['load', 'scroll', 'transitionend', 'animationend'].forEach(function (name) {
    doc.addEventListener(name, function () { scheduleCapsules(0); }, { capture: true, passive: true });
  });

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
