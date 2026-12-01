import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { CustomEntry, ExtensionToolContext, ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { WireJson } from '@pialo/contracts';

import { createExtensionsHost } from '../extensions-host.js';
import { createRenderHost, type RenderHost } from '../render-host.js';
import { createToolResponseRegistry, type ToolResponseMailbox, type ToolResponseRegistry } from '../tool-responses.js';
import { RENDER_PAGE_MAX_HTML_LENGTH, PIALO_RENDER_TOOL, createRenderExtension, type RenderToolApi } from './render.js';

type Execute = ToolDefinition['execute'];
type ExecuteResult = Awaited<ReturnType<Execute>>;
type BeforeAgentStart = (
  event: { systemPromptOptions: { selectedTools: string[]; sections: Record<string, string> } },
  ctx: { sessionManager: { getBranch: () => CustomEntry[] } },
) => Promise<void>;

interface Harness {
  tool: () => ToolDefinition;
  mailbox: ToolResponseMailbox;
  renderHost: RenderHost;
  loadout: () => string[];
  sections: () => Record<string, string>;
  start: () => Promise<void>;
  expected: () => Promise<void>;
  run: (args: Record<string, WireJson>, options?: { callId?: string; signal?: AbortSignal; pending?: boolean; subagent?: boolean }) => Promise<ExecuteResult>;
}

let dataDir = '';
let directory = '';
let delivered: string[] = [];
let entrySequence = 0;

const textOf = (result: ExecuteResult): string => {
  const block = result.content[0];
  return block?.type === 'text' ? block.text : '';
};

const customEntry = (customType: string): CustomEntry => ({
  type: 'custom',
  id: `entry-${entrySequence += 1}`,
  parentId: null,
  timestamp: new Date(0).toISOString(),
  customType,
  data: {},
});

const createHarness = (options: { enabled?: boolean } = {}): Harness => {
  let notifyExpected: (() => void) | null = null;
  const expected = () => new Promise<void>((resolve) => { notifyExpected = resolve; });
  const toolResponses: ToolResponseRegistry = createToolResponseRegistry({
    onChange: () => {
      notifyExpected?.();
      notifyExpected = null;
    },
  });
  const mailbox = toolResponses.forSession('session-1');
  const renderHost = createRenderHost({
    dataDir,
    publish: () => {},
    deliverPrompt: async (_sessionId, text) => {
      delivered.push(text);
    },
  });
  let registered: ToolDefinition | undefined;
  let started: BeforeAgentStart | undefined;
  let loadout = [PIALO_RENDER_TOOL];
  let sections: Record<string, string> | undefined;
  const api: RenderToolApi = {
    registerTool: (tool: ToolDefinition) => {
      registered = tool;
    },
    on: (event: 'before_agent_start', handler: BeforeAgentStart) => {
      if (event === 'before_agent_start') started = handler;
    },
    getActiveTools: () => [...loadout],
    getAllTools: () => [{ name: PIALO_RENDER_TOOL }],
    setActiveTools: (names: string[]) => {
      loadout = names;
    },
    appendEntry: () => {},
  };
  createRenderExtension({
    isEnabled: async () => options.enabled ?? true,
    renderHost,
    toolResponses,
  })(api);

  const context = (state: { pending: boolean; subagent: boolean }): ExtensionToolContext => {
    const members = {
      cwd: directory,
      hasPendingMessages: () => state.pending,
      sessionManager: {
        getSessionId: () => 'session-1',
        getEntries: () => (state.subagent ? [customEntry('pialo:subagent')] : []),
      },
    };
    // SAFETY: the render tool reads only these three members of the Pi extension context.
    return members as ExtensionToolContext;
  };

  const run: Harness['run'] = async (args, runOptions = {}) => {
    if (!registered) throw new Error('the render tool was not registered');
    const state = { pending: runOptions.pending ?? false, subagent: runOptions.subagent ?? false };
    return registered.execute(
      runOptions.callId ?? 'call-1',
      args,
      runOptions.signal,
      undefined,
      context(state),
    );
  };

  return {
    tool: () => {
      if (!registered) throw new Error('the render tool was not registered');
      return registered;
    },
    mailbox,
    renderHost,
    loadout: () => [...loadout],
    sections: () => ({ ...sections }),
    start: async () => {
      if (!started) throw new Error('before_agent_start was not registered');
      const event = { systemPromptOptions: { selectedTools: [...loadout], sections: {} } };
      await started(event, { sessionManager: { getBranch: () => [] } });
      sections = event.systemPromptOptions.sections;
    },
    expected,
    run,
  };
};

beforeEach(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-render-ext-data-'));
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-render-ext-work-'));
  delivered = [];
});

afterEach(async () => {
  await fs.rm(dataDir, { recursive: true, force: true });
  await fs.rm(directory, { recursive: true, force: true });
});

describe('the render tool', () => {
  test('is a sequential tool named pialo_render', () => {
    const harness = createHarness();
    expect(harness.tool().name).toBe('pialo_render');
    expect(harness.tool().executionMode).toBe('sequential');
    expect(JSON.stringify(harness.tool().parameters)).not.toContain('share');
  });

  test('leaves the active tools when the setting is off and refuses a direct call', async () => {
    const harness = createHarness({ enabled: false });
    await harness.start();
    expect(harness.loadout()).not.toContain(PIALO_RENDER_TOOL);

    const result = await harness.run({ html: '<p>hi</p>' });
    expect(result.isError).toBe(true);
    expect(result.content[0]).toEqual(expect.objectContaining({ text: expect.stringContaining('turned off') }));
  });

  test('keeps the tool when the setting is on', async () => {
    const harness = createHarness();
    await harness.start();
    expect(harness.loadout()).toContain(PIALO_RENDER_TOOL);
  });

  test('describes the UI block language and the page rules only while the tool is on', async () => {
    const on = createHarness();
    await on.start();
    const guidance = on.sections()['pialo-render'] ?? '';
    expect(guidance).toContain('openui-lang');
    expect(guidance).toContain('Components:');
    expect(guidance).toContain('pialo_render tool draws an HTML page');
    expect(guidance).toContain('Run button');
    expect(guidance).toContain('never call it from inside a Code Mode execute script');

    const off = createHarness({ enabled: false });
    await off.start();
    expect(off.sections()).not.toHaveProperty('pialo-render');
  });

  test('refuses html with ui, neither, an oversized page, a long title, and both answer modes', async () => {
    const harness = createHarness();
    const text = async (args: Record<string, WireJson>) => {
      const result = await harness.run(args);
      expect(result.isError).toBe(true);
      return textOf(result);
    };
    expect(await text({ html: '<p>a</p>', ui: 'root = Stack([])' })).toContain('not both');
    expect(await text({})).toContain('is required');
    expect(await text({ html: 'x'.repeat(RENDER_PAGE_MAX_HTML_LENGTH + 1) })).toContain('the limit is 200000');
    expect(await text({ html: '<p>a</p>', title: 'x'.repeat(121) })).toContain('the limit is 120');
    expect(await text({ html: '<p>a</p>', awaitAnswer: true, answerLater: true })).toContain('not both');
  });

  test('refuses both answer modes in a session another agent started', async () => {
    const harness = createHarness();
    const result = await harness.run({ ui: 'root = Stack([])', awaitAnswer: true }, { subagent: true });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Nobody answers pages in this session');
  });

  test('shows a page and names the local images it cannot read', async () => {
    const harness = createHarness();
    const result = await harness.run({
      html: `<img src="${path.join(directory, 'missing.png')}"><p>ok</p>`,
      title: 'Release',
    });
    expect(result.isError).toBeUndefined();
    expect(result.details).toEqual({ pialo: { ok: true, images: { shown: 0, notShown: [{ src: path.join(directory, 'missing.png'), reason: 'file not found' }] } } });
    expect(textOf(result)).toContain('images.notShown');
  });

  test('opens a later page and answers it from the page', async () => {
    const harness = createHarness();
    const result = await harness.run({ ui: 'root = Stack([])', title: 'Pick one', answerLater: true }, { callId: 'call-later' });
    expect(result.details).toEqual({ pialo: { ok: true } });
    expect(await harness.renderHost.listLaterPages('session-1')).toEqual([
      expect.objectContaining({ callId: 'call-later', title: 'Pick one', status: 'waiting' }),
    ]);

    const answered = await harness.renderHost.answerLaterPage({ sessionId: 'session-1', callId: 'call-later', summary: 'Second', data: { pick: 2 } });
    expect(answered.delivered).toBe(true);
    expect(delivered).toEqual([expect.stringContaining('"summary":"Second"')]);
  });
});

describe('a page waiting for an answer', () => {
  const start = (harness: Harness) => harness.run({ html: '<p>Pick</p>', awaitAnswer: true }, { callId: 'call-1' });

  const settleAfter = async (harness: Harness, fn: () => void) => {
    await harness.expected();
    fn();
  };

  test('returns the answer the user gave', async () => {
    const harness = createHarness();
    const running = start(harness);
    await settleAfter(harness, () => harness.mailbox.accept('call-1', { summary: 'Version 2', data: { pick: '2' } }));
    const result = await running;
    expect(result.details).toEqual({ pialo: { ok: true, answer: { answered: true, summary: 'Version 2', data: { pick: '2' } } } });
    expect(textOf(result)).toContain('"summary":"Version 2"');
    expect(textOf(result)).toContain('"pick":"2"');
  });

  test('returns a decline and a page the chat could not draw', async () => {
    const harness = createHarness();
    const declined = start(harness);
    await settleAfter(harness, () => harness.mailbox.accept('call-1', { declined: true }));
    expect((await declined).details).toEqual({ pialo: { ok: true, answer: { answered: false, reason: 'declined' } } });

    const notDrawn = harness.run({ ui: 'root = Stack([])', awaitAnswer: true }, { callId: 'call-2' });
    await settleAfter(harness, () => harness.mailbox.accept('call-2', { notDrawn: { errors: ['root is not a Stack'] } }));
    const result = await notDrawn;
    expect(result.details).toEqual({ pialo: { ok: true, answer: { answered: false, reason: 'ui-not-drawn', errors: ['root is not a Stack'] } } });
    expect(textOf(result)).toContain('root is not a Stack');
  });

  test('closes as answered in the chat when the user writes instead', async () => {
    const harness = createHarness();
    const running = start(harness);
    await settleAfter(harness, () => harness.mailbox.supersede());
    expect((await running).details).toEqual({ pialo: { ok: true, answer: { answered: false, reason: 'answered-in-chat' } } });
  });

  test('fails as an unanswered page when the turn is aborted', async () => {
    const harness = createHarness();
    const controller = new AbortController();
    const running = harness.run({ html: '<p>Pick</p>', awaitAnswer: true }, { callId: 'call-1', signal: controller.signal });
    await settleAfter(harness, () => controller.abort());
    const result = await running;
    expect(result.isError).toBe(true);
  });

  test('does not wait when the user had written before the page appeared', async () => {
    const harness = createHarness();
    const result = await harness.run({ html: '<p>Pick</p>', awaitAnswer: true }, { pending: true });
    expect(result.details).toEqual({ pialo: { ok: true, answer: { answered: false, reason: 'chat-sent-earlier' } } });
  });
});

describe('the extensions host', () => {
  test('treats pialo_render as an interactive tool', () => {
    const host = createExtensionsHost({
      toolResponses: createToolResponseRegistry(),
    });
    expect(host.interactiveToolNames()).toContain(PIALO_RENDER_TOOL);
  });
});
