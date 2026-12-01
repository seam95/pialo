export const SANDBOX_STORAGE_SCRIPT = `(function () {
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

export const SANDBOX_STORAGE_ATTRIBUTE = 'data-pialo-sandbox-storage';

export function sandboxStorageMarkup(): string {
  return `<script ${SANDBOX_STORAGE_ATTRIBUTE}>${SANDBOX_STORAGE_SCRIPT}</script>`;
}

export function injectSandboxStorage(html: string): string {
  const markup = sandboxStorageMarkup();
  const head = /<head\b[^>]*>/i.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + markup + html.slice(at);
  }
  const root = /<html\b[^>]*>/i.exec(html);
  if (root) {
    const at = root.index + root[0].length;
    return `${html.slice(0, at)}<head>${markup}</head>${html.slice(at)}`;
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) {
    const at = doctype[0].length;
    return `${html.slice(0, at)}<head>${markup}</head>${html.slice(at)}`;
  }
  return `<!doctype html><head>${markup}</head>${html}`;
}
