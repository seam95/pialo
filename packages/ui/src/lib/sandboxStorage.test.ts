import { afterAll, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { SANDBOX_STORAGE_ATTRIBUTE, SANDBOX_STORAGE_SCRIPT, injectSandboxStorage } from './sandboxStorage';

const dom = new Window({ url: 'http://localhost/' });
afterAll(() => dom.happyDOM.close());

const runShim = (win: Window): void => {
  new Function('window', 'document', SANDBOX_STORAGE_SCRIPT)(win, win.document);
};

test('an opaque-origin page gets working in-memory storage and an empty cookie', () => {
  const win = new Window({ url: 'http://localhost/' });
  Object.defineProperty(win, 'localStorage', { configurable: true, get() { throw new Error('denied'); } });
  Object.defineProperty(win.document, 'cookie', {
    configurable: true,
    get() { throw new Error('denied'); },
    set() { throw new Error('denied'); },
  });

  runShim(win);
  const storage = win.localStorage;
  storage.setItem('answer', '42');
  storage.setItem('name', 'pialo');
  expect(storage.getItem('answer')).toBe('42');
  expect(storage.getItem('missing')).toBeNull();
  expect(storage.length).toBe(2);
  expect(storage.key(0)).toBe('answer');
  expect(storage.key(9)).toBeNull();
  storage.removeItem('answer');
  expect(storage.length).toBe(1);
  expect(storage.getItem('answer')).toBeNull();
  storage.clear();
  expect(storage.length).toBe(0);

  expect(win.document.cookie).toBe('');
  let thrown: Error | null = null;
  try {
    win.document.cookie = 'session=1';
  } catch (error) {
    thrown = error instanceof Error ? error : new Error(String(error));
  }
  expect(thrown).toBeNull();
  expect(win.document.cookie).toBe('');

  storage.setItem('kept', 'yes');
  runShim(win);
  expect(win.localStorage.getItem('kept')).toBe('yes');
  win.happyDOM.close();
});

test('a page whose storage works keeps it', () => {
  const win = new Window({ url: 'http://localhost/' });
  win.localStorage.setItem('saved', 'still here');
  const storage = win.localStorage;
  runShim(win);
  expect(win.localStorage).toBe(storage);
  expect(win.localStorage.getItem('saved')).toBe('still here');
  win.happyDOM.close();
});

test('the shim runs before the page scripts in front of any markup', () => {
  const page = injectSandboxStorage('<!doctype html><html><head><title>x</title><script src="app.js"></script></head><body></body></html>');
  expect(page.startsWith(`<!doctype html><html><head><script ${SANDBOX_STORAGE_ATTRIBUTE}>`)).toBe(true);
  expect(page.indexOf(SANDBOX_STORAGE_ATTRIBUTE)).toBeLessThan(page.indexOf('<script src="app.js">'));

  expect(injectSandboxStorage('<p>fragment</p>')).toBe(
    `<!doctype html><head><script ${SANDBOX_STORAGE_ATTRIBUTE}>${SANDBOX_STORAGE_SCRIPT}</script></head><p>fragment</p>`,
  );
});
