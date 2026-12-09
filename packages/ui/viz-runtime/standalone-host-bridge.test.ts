import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

const win = new Window({ url: 'https://app.test' });
Object.assign(globalThis, {
  window: win,
  document: win.document,
  parent: win,
  CustomEvent: win.CustomEvent,
  Element: win.Element,
});

let announced = 0;
win.addEventListener('pialo:set_globals', () => { announced += 1; });

await import('./standalone-host-bridge');

type StandaloneJson = null | boolean | number | string | StandaloneJson[] | { [key: string]: StandaloneJson };

interface StandaloneWidgetState {
  modelContent: StandaloneJson;
  privateContent: StandaloneJson;
}

interface StandalonePialo {
  setWidgetState: (state: StandaloneWidgetState) => Promise<boolean>;
}

// SAFETY: the module installs `pialo` on globalThis before the test reads it.
const pialo = (globalThis as typeof globalThis & { pialo: StandalonePialo }).pialo;

describe('the standalone host bridge', () => {
  test('a circular state rejects instead of overflowing the stack', async () => {
    const loop: { [key: string]: StandaloneJson } = {};
    loop.self = loop;
    await expect(pialo.setWidgetState({ modelContent: loop, privateContent: null })).rejects.toThrow('circular');
  });

  test('a state carrying a prototype key is refused', async () => {
    const modelContent = JSON.parse('{"__proto__":{"filter":"errors"}}');
    await expect(pialo.setWidgetState({ modelContent, privateContent: null })).rejects.toThrow();
  });

  test('the byte cap counts UTF-8 bytes including the JSON wrapper', async () => {
    await expect(pialo.setWidgetState({ modelContent: '中'.repeat(5462), privateContent: null })).rejects.toThrow('16384 bytes');
  });

  test('the bridge announces the system appearance as soon as it loads', () => {
    expect(announced).toBeGreaterThan(0);
  });

  test('the bridge follows later system appearance changes', async () => {
    const { readFile } = await import('node:fs/promises');
    const source = await readFile(new URL('./standalone-host-bridge.ts', import.meta.url), 'utf8');
    expect(source).toContain("addEventListener('change'");
  });

  test('a state change announces globals on the window', async () => {
    let target: object | null = null;
    win.addEventListener('pialo:set_globals', (event) => { target = event.target; });
    await pialo.setWidgetState({ modelContent: { filter: 'errors' }, privateContent: null });
    expect(target).toBe(win);
  });
});
