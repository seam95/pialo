import { afterAll, afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { HostPiSettings, HostPiSettingsUpdate } from '@pialo/contracts';

const browser = new Window({ url: 'http://localhost/' });
const globalNames = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLTextAreaElement',
  'Event',
  'FocusEvent',
  'CustomEvent',
  'MutationObserver',
  'ResizeObserver',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;
const savedGlobals = new Map<string, PropertyDescriptor | undefined>(
  globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
);
Object.assign(globalThis, {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  sessionStorage: browser.sessionStorage,
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLTextAreaElement: browser.HTMLTextAreaElement,
  Event: browser.Event,
  FocusEvent: browser.FocusEvent,
  CustomEvent: browser.CustomEvent,
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
});

// React's input-event support is detected when react-dom loads.
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { usePiSettingsStore } = await import('@/stores/usePiSettingsStore');
const { useMessageQueueStore } = await import('@/stores/messageQueueStore');
const { BehaviorPage } = await import('./BehaviorPage');
const { AgentsMdEditor } = await import('./AgentsMdEditor');
const { ChatAndSessionsPage } = await import('@/components/sections/pialo/ChatAndSessionsPage');

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const createFetchSpy = () => spyOn(globalThis, 'fetch');
let fetchSpy: ReturnType<typeof createFetchSpy>;

const piSettings = (overrides: Partial<HostPiSettings> = {}): HostPiSettings => ({
  transport: 'auto',
  steeringMode: 'one-at-a-time',
  followUpMode: 'one-at-a-time',
  compaction: { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 },
  retry: { enabled: true, maxRetries: 3 },
  modelThinkingLevels: {},
  shellPath: null,
  npmCommand: null,
  codemodeEnabled: true,
  ...overrides,
});

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  fetchSpy = createFetchSpy();
  usePiSettingsStore.setState({
    settings: piSettings(),
    status: 'ready',
    saving: false,
    error: null,
    load: async () => undefined,
    update: async () => true,
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  fetchSpy.mockRestore();
});

afterAll(() => {
  browser.close();
  for (const [name, descriptor] of savedGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

test('a slow prompt save preserves and then persists the newer blurred draft', async () => {
  const writes: Array<{ content: string; expectedContent: string | null; finish: () => void }> = [];
  const settingsWrites: Array<() => void> = [];
  let persisted = 'initial';
  fetchSpy.mockImplementation(async (input, init) => {
    const request = new Request(input instanceof Request ? input : new URL(input, window.location.href), init);
    const pathname = new URL(request.url).pathname;
    if (pathname === '/api/behavior/agents-md') {
      if (request.method === 'GET') {
        return Response.json({ content: persisted, exists: true, path: '/test/AGENTS.md' });
      }
      const body: { content: string; expectedContent: string | null } = await request.json();
      return new Promise<Response>((resolve) => {
        writes.push({ content: body.content, expectedContent: body.expectedContent, finish: () => {
          persisted = body.content;
          resolve(Response.json({ success: true }));
        } });
      });
    }
    if (pathname === '/api/config/settings') {
      if (request.method === 'GET') return Response.json({});
      const body = await request.text();
      const reply = () => new Response(body, { headers: { 'Content-Type': 'application/json' } });
      // The directory store loads with Settings and saves the home folder it
      // resolves; on a slow run that write misses the prompt's debounce window.
      const keys = Object.keys(JSON.parse(body));
      if (keys.length === 1 && keys[0] === 'homeDirectory') return reply();
      return new Promise<Response>((resolve) => {
        settingsWrites.push(() => resolve(reply()));
      });
    }
    throw new Error(`Unexpected request: ${request.method} ${pathname}`);
  });

  const settle = async () => {
    for (let step = 0; step < 6; step += 1) {
      await act(async () => { await Promise.resolve(); });
    }
  };
  await act(async () => { root.render(<I18nProvider><BehaviorPage /></I18nProvider>); });
  await settle();
  const prompt = container.querySelector<HTMLTextAreaElement>('textarea[rows="12"]');
  if (!prompt) throw new Error('Missing system prompt field');
  expect(prompt.disabled).toBe(false);
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  if (!setValue) throw new Error('Missing native textarea setter');
  const edit = async (value: string) => {
    await act(async () => {
      setValue.call(prompt, value);
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { prompt.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    await settle();
  };

  await edit('older');
  await edit('newer');
  expect(writes.map((write) => write.content)).toEqual(['older\n']);
  await act(async () => { writes[0].finish(); });
  expect(prompt.value).toBe('newer');

  // The shared settings mirror is debounced separately from the AGENTS.md PUT.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
  expect(settingsWrites).toHaveLength(1);
  await act(async () => { settingsWrites[0](); });
  await settle();
  expect(writes.map((write) => write.content)).toEqual(['older\n', 'newer\n']);
  // Each write names the file it replaces, so an edit made elsewhere is refused.
  expect(writes.map((write) => write.expectedContent)).toEqual(['initial', 'older\n']);
  await act(async () => { writes[1].finish(); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
  expect(settingsWrites).toHaveLength(2);
  await act(async () => { settingsWrites[1](); });
  expect(prompt.value).toBe('newer\n');
  expect(persisted).toBe('newer\n');

  // An edit made in another editor shows up when the window is focused again.
  persisted = 'edited elsewhere\n';
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await settle();
  expect(prompt.value).toBe('edited elsewhere\n');
});

test('BehaviorPage houses defaults, queue delivery modes, compaction, and global AGENTS.md on one page', async () => {
  const piUpdates: HostPiSettingsUpdate[] = [];
  useMessageQueueStore.setState({ followUpBehavior: 'steer' });
  usePiSettingsStore.setState({
    settings: piSettings({ steeringMode: 'one-at-a-time', followUpMode: 'one-at-a-time' }),
    status: 'ready',
    saving: false,
    error: null,
    load: async () => undefined,
    update: async (patch) => {
      piUpdates.push(patch);
      return true;
    },
  });
  fetchSpy.mockImplementation(async (input) => {
    const pathname = new URL(input instanceof Request ? input.url : String(input), window.location.href).pathname;
    if (pathname === '/api/behavior/agents-md') {
      return Response.json({ content: 'rules\n', exists: true, path: '/home/user/.pi/agent/AGENTS.md' });
    }
    return Response.json({});
  });

  await act(async () => { root.render(<I18nProvider><BehaviorPage /></I18nProvider>); });
  for (let step = 0; step < 6; step += 1) {
    await act(async () => { await Promise.resolve(); });
  }

  expect(container.querySelector('[role="tablist"]')).toBeNull();
  for (const anchor of [
    'sessions.default-model',
    'sessions.permission-default',
    'chat.follow-up-behavior',
    'behavior.steering-mode',
    'behavior.follow-up-mode',
    'sessions.compaction-auto',
    'behavior.system-prompt',
  ]) {
    expect(container.querySelector(`[data-settings-item="${anchor}"]`)).not.toBeNull();
  }
  expect(container.textContent).toContain('/home/user/.pi/agent/AGENTS.md');

  const clickChip = async (anchor: string, label: string) => {
    const row = container.querySelector(`[data-settings-item="${anchor}"]`);
    const button = [...(row?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
      .find((entry) => entry.textContent?.trim() === label);
    if (!button) throw new Error(`Missing chip ${label} in ${anchor}`);
    await act(async () => { button.click(); });
  };

  await clickChip('chat.follow-up-behavior', 'Queue');
  expect(useMessageQueueStore.getState().followUpBehavior).toBe('queue');

  await clickChip('behavior.steering-mode', 'All at once');
  await clickChip('behavior.follow-up-mode', 'All at once');
  expect(piUpdates).toEqual([{ steeringMode: 'all' }, { followUpMode: 'all' }]);
});

test('project AgentsMdEditor reads and writes with directory query and never mirrors to global settings', async () => {
  const requests: Array<{ method: string; url: string; body: unknown }> = [];
  fetchSpy.mockImplementation(async (input, init) => {
    const request = new Request(input instanceof Request ? input.url : new URL(String(input), window.location.href), init);
    const parsed = new URL(request.url);
    const body = request.method === 'PUT' ? await request.json() : null;
    requests.push({ method: request.method, url: `${parsed.pathname}${parsed.search}`, body });
    if (parsed.pathname === '/api/behavior/agents-md') {
      if (request.method === 'GET') {
        return Response.json({ content: '', exists: false, path: '/repo/demo/AGENTS.md' });
      }
      return Response.json({ success: true });
    }
    throw new Error(`Unexpected request: ${request.method} ${parsed.pathname}`);
  });

  await act(async () => {
    root.render(
      <I18nProvider>
        <AgentsMdEditor
          directory="/repo/demo"
          title="Project AGENTS.md"
          info={(filePath) => <p>{filePath}</p>}
          placeholder="Project instructions"
          settingsItem="projects.capability.instructions"
        />
      </I18nProvider>,
    );
  });
  for (let step = 0; step < 6; step += 1) {
    await act(async () => { await Promise.resolve(); });
  }

  expect(container.textContent).toContain('/repo/demo/AGENTS.md');
  const prompt = container.querySelector<HTMLTextAreaElement>('textarea');
  if (!prompt) throw new Error('Missing project AGENTS.md textarea');
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  await act(async () => {
    setValue?.call(prompt, 'project only');
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { prompt.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
  for (let step = 0; step < 6; step += 1) {
    await act(async () => { await Promise.resolve(); });
  }

  expect(requests).toEqual([
    { method: 'GET', url: '/api/behavior/agents-md?directory=%2Frepo%2Fdemo', body: null },
    {
      method: 'PUT',
      url: '/api/behavior/agents-md?directory=%2Frepo%2Fdemo',
      body: { content: 'project only\n', expectedContent: null },
    },
  ]);
});

test('ChatAndSessionsPage renders messages, composer, and retention on one page without tabs', async () => {
  await act(async () => { root.render(<I18nProvider><ChatAndSessionsPage /></I18nProvider>); });

  expect(container.querySelector('[role="tablist"]')).toBeNull();
  expect(container.querySelector('[data-settings-item="chat.message-appearance"]')).not.toBeNull();
  expect(container.querySelector('[data-settings-item="chat.composer"]')).not.toBeNull();
  expect(container.querySelector('[data-settings-item="sessions.auto-cleanup"]')).not.toBeNull();
  expect(container.querySelector('[data-settings-item="chat.follow-up-behavior"]')).toBeNull();
  expect(container.querySelector('[data-settings-item="sessions.default-model"]')).toBeNull();
  expect(container.querySelector('[data-settings-item="sessions.compaction-auto"]')).toBeNull();
});

test('AgentsMdEditor surfaces load failures and keeps the field disabled instead of posing as empty', async () => {
  fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ error: 'Permission denied' }), { status: 500 }));

  await act(async () => {
    root.render(
      <I18nProvider>
        <AgentsMdEditor
          directory="/repo/broken"
          title="Project AGENTS.md"
          info={(filePath) => <p>{filePath}</p>}
          placeholder="Project instructions"
        />
      </I18nProvider>,
    );
  });
  for (let step = 0; step < 6; step += 1) {
    await act(async () => { await Promise.resolve(); });
  }

  const alert = container.querySelector('[role="alert"]');
  expect(alert?.textContent).toBe('Permission denied');
  expect(container.textContent).not.toContain('Not created yet');
  const prompt = container.querySelector<HTMLTextAreaElement>('textarea');
  expect(prompt?.disabled).toBe(true);
});

test('focus refresh clears clean content on external deletion and preserves conflict detection for dirty drafts', async () => {
  let exists = true;
  let diskContent = 'from disk\n';
  const putPayloads: Array<{ content: string; expectedContent: string | null }> = [];
  fetchSpy.mockImplementation(async (input, init) => {
    const request = new Request(input instanceof Request ? input.url : new URL(String(input), window.location.href), init);
    if (request.method === 'GET') {
      return Response.json({ content: exists ? diskContent : '', exists, path: '/repo/demo/AGENTS.md' });
    }
    const payload: { content: string; expectedContent: string | null } = await request.json();
    putPayloads.push(payload);
    return new Response(JSON.stringify({ error: 'Conflict' }), { status: 409 });
  });

  const flush = async () => {
    for (let step = 0; step < 6; step += 1) {
      await act(async () => { await Promise.resolve(); });
    }
  };

  await act(async () => {
    root.render(
      <I18nProvider>
        <AgentsMdEditor
          directory="/repo/demo"
          title="Project AGENTS.md"
          info={(filePath) => <p>{filePath}</p>}
          placeholder="Project instructions"
        />
      </I18nProvider>,
    );
  });
  await flush();

  const prompt = container.querySelector<HTMLTextAreaElement>('textarea');
  if (!prompt) throw new Error('Missing textarea');
  expect(prompt.value).toBe('from disk\n');

  // Dirty draft: external deletion must not overwrite expectedContent with null.
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  await act(async () => {
    setValue?.call(prompt, 'local draft');
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
  });
  exists = false;
  diskContent = '';
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await flush();
  await act(async () => { prompt.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
  await flush();
  expect(putPayloads).toEqual([{ content: 'local draft\n', expectedContent: 'from disk\n' }]);

  // Clean state: external deletion clears the shown text on focus refresh.
  exists = true;
  diskContent = 'recreated\n';
  await act(async () => { root.unmount(); });
  root = createRoot(container);
  await act(async () => {
    root.render(
      <I18nProvider>
        <AgentsMdEditor
          directory="/repo/demo"
          title="Project AGENTS.md"
          info={(filePath) => <p>{filePath}</p>}
          placeholder="Project instructions"
        />
      </I18nProvider>,
    );
  });
  await flush();
  const freshPrompt = container.querySelector<HTMLTextAreaElement>('textarea');
  expect(freshPrompt?.value).toBe('recreated\n');

  exists = false;
  diskContent = '';
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await flush();
  expect(freshPrompt?.value).toBe('');
});
