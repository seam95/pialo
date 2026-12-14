import { beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { ensureFileTypeSymbol, setFileTypeSpriteReader } from './fileTypeIcons';

const spriteRead = import('../assets/icons/file-types/sprite.svg?raw').then((module) => module.default);

const installDom = () => {
  const dom = new Window();
  Object.assign(globalThis, { window: dom, document: dom.document });
  return dom;
};

beforeEach(() => {
  setFileTypeSpriteReader(() => spriteRead);
});

// First: the sprite read resolves after the page is gone.
test('a mount requested as the document goes away stays silent', async () => {
  installDom();
  const pending = ensureFileTypeSymbol('typescript');
  Reflect.deleteProperty(globalThis, 'document');
  Reflect.deleteProperty(globalThis, 'window');
  await pending;
  const next = installDom();
  await Promise.resolve();
  expect(next.document.getElementById('tr-file-type-icon-sprite-root')).toBeNull();
});

test('a requested icon mounts only its own symbols and their paint servers', async () => {
  const dom = installDom();
  await ensureFileTypeSymbol('aurelia_light');

  const root = dom.document.getElementById('tr-file-type-icon-sprite-root');
  expect(root).not.toBeNull();
  const symbols = Array.from(root!.querySelectorAll('symbol'), (node) => node.id).sort();
  expect(symbols).toEqual(['aurelia', 'aurelia_light']);

  // iOS WebKit walks the rendered DOM on every text field focus; the full
  // sprite's thousand internal `<use>` elements added about 150 ms.
  expect(root!.querySelectorAll('symbol').length).toBeLessThan(10);

  const referenced = new Set(Array.from(root!.innerHTML.matchAll(/url\(#([^)]+)\)/g), (match) => match[1]));
  expect(referenced.size).toBeGreaterThan(0);
  const unreachable = Array.from(referenced).filter((id) => !dom.document.getElementById(id));
  expect(unreachable).toEqual([]);
});

test('remounts a symbol after the sprite root element is removed from the DOM', async () => {
  const dom = installDom();
  await ensureFileTypeSymbol('typescript');

  const firstRoot = dom.document.getElementById('tr-file-type-icon-sprite-root');
  expect(firstRoot?.querySelector('symbol#typescript')).not.toBeNull();
  firstRoot?.remove();
  expect(dom.document.getElementById('tr-file-type-icon-sprite-root')).toBeNull();

  await ensureFileTypeSymbol('typescript');
  const secondRoot = dom.document.getElementById('tr-file-type-icon-sprite-root');
  expect(secondRoot?.querySelector('symbol#typescript')).not.toBeNull();
});

test('retries after a response that contains no sprite symbols', async () => {
  const dom = installDom();
  let calls = 0;
  setFileTypeSpriteReader(async () => {
    calls += 1;
    return calls === 1 ? '<!doctype html><html><body>fallback</body></html>' : spriteRead;
  });

  await ensureFileTypeSymbol('typescript');
  expect(dom.document.getElementById('tr-file-type-icon-sprite-root')).toBeNull();

  await ensureFileTypeSymbol('typescript');
  expect(dom.document.getElementById('tr-file-type-icon-sprite-root')?.querySelector('symbol#typescript')).not.toBeNull();
  expect(calls).toBe(2);
});
