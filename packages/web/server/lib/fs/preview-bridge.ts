
const PREVIEW_BRIDGE_CHANNEL = 'pialo-preview-bridge';

export const SANDBOX_STORAGE_SOURCE = `(function () {
  var makeStorage = function () {
    var values = {};
    var keys = [];
    var own = function (key) { return Object.prototype.hasOwnProperty.call(values, key); };
    return {
      get length() { return keys.length; },
      key: function (index) { return keys[index] === undefined ? null : keys[index]; },
      getItem: function (key) { key = String(key); return own(key) ? values[key] : null; },
      setItem: function (key, value) { key = String(key); if (!own(key)) keys.push(key); values[key] = String(value); },
      removeItem: function (key) { key = String(key); if (!own(key)) return; delete values[key]; keys = Object.keys(values); },
      clear: function () { values = {}; keys = []; }
    };
  };
  var install = function (name) {
    var storage = makeStorage();
    try {
      var current = window[name];
      if (current && typeof current.getItem === 'function' && current.length >= 0) return;
    } catch (error) {}
    try {
      Object.defineProperty(window, name, { configurable: true, get: function () { return storage; } });
    } catch (error) {}
  };
  install('localStorage');
  install('sessionStorage');
  var cookieReadable = true;
  try { void document.cookie; } catch (error) { cookieReadable = false; }
  if (!cookieReadable) {
    try {
      Object.defineProperty(document, 'cookie', { configurable: true, get: function () { return ''; }, set: function () {} });
    } catch (error) {}
  }
})();`;

const BRIDGE_SOURCE = `(function () {
  if (window.parent === window) return;
  var CHANNEL = '${PREVIEW_BRIDGE_CHANNEL}';
  var describe = function (error) { return String((error && error.message) || error); };
  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || data.channel !== CHANNEL || data.type !== 'eval') return;
    if (typeof data.id !== 'string' || typeof data.code !== 'string') return;
    var target = event.origin && event.origin !== 'null' ? event.origin : '*';
    var reply = function (ok, value) {
      try {
        window.parent.postMessage({ channel: CHANNEL, type: 'result', id: data.id, ok: ok, value: value }, target);
      } catch (error) {
        window.parent.postMessage({ channel: CHANNEL, type: 'result', id: data.id, ok: false, value: describe(error) }, target);
      }
    };
    var result;
    try {
      result = (0, eval)(data.code);
    } catch (error) {
      reply(false, describe(error));
      return;
    }
    Promise.resolve(result).then(
      function (value) { reply(true, value === undefined ? null : value); },
      function (error) { reply(false, describe(error)); }
    );
  });
})();`;

const BRIDGE_TAG = `<script data-pialo-preview-bridge>${BRIDGE_SOURCE}</script>`;

const SANDBOX_STORAGE_TAG = `<script data-pialo-sandbox-storage>${SANDBOX_STORAGE_SOURCE}</script>`;

const INJECTED_TAGS = SANDBOX_STORAGE_TAG + BRIDGE_TAG;

const UTF8_BOM = [0xef, 0xbb, 0xbf];

const startsWithBytes = (content: Buffer, bytes: number[]) => bytes.every((byte, index) => content[index] === byte);

export const injectPreviewBridge = (content: Buffer) => {
  if (startsWithBytes(content, [0xfe, 0xff]) || startsWithBytes(content, [0xff, 0xfe])) {
    return content;
  }
  const text = content.toString('latin1');
  const anchor = /<head\b[^>]*>/i.exec(text) ?? /<html\b[^>]*>/i.exec(text) ?? /<!doctype\b[^>]*>/i.exec(text);
  const at = anchor
    ? anchor.index + anchor[0].length
    : (startsWithBytes(content, UTF8_BOM) ? UTF8_BOM.length : 0);
  return Buffer.concat([content.subarray(0, at), Buffer.from(INJECTED_TAGS, 'latin1'), content.subarray(at)]);
};
