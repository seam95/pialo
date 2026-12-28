import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { TurnEndEvent } from '@earendil-works/pi-coding-agent';
import type { WireJson } from '@pialo/contracts';

import { createVisualizationStateStore } from '../../visualize/state-store.js';
import type { VisualizationCaptureInput } from '../../visualize/store.js';
import {
  createVisualizeExtension,
  VISUALIZE_SECTION,
  VISUALIZE_STATE_SECTION,
  type VisualizeBranchContext,
  type VisualizeExtensionApi,
  type VisualizeStartEvent,
  visualizeStateGuidance,
} from './visualize.js';

const SESSION_ID = 'ses_visualize';
const WORK_DIR = `/data/visualizations/sessions/${SESSION_ID}`;
const SKILL_DIR = '/skills/visualize';

type StartHandler = (event: VisualizeStartEvent, ctx: VisualizeBranchContext) => Promise<void>;
type TurnHandler = (event: TurnEndEvent, ctx: VisualizeBranchContext) => Promise<void>;

let root = '';
let dataDir = '';

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-visualize-extension-'));
  dataDir = path.join(root, 'data');
  await fs.mkdir(dataDir, { recursive: true });
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const branchContext = (entryIds: string[] = []): VisualizeBranchContext => ({
  sessionManager: { getBranch: () => entryIds.map((id) => ({ type: 'message', id })) },
});

const createHarness = (options: { enabled?: boolean; offlineOnly?: boolean } = {}) => {
  let started: StartHandler | undefined;
  let turned: TurnHandler | undefined;
  const ensured: string[] = [];
  const captured: VisualizationCaptureInput[] = [];
  const stateStore = createVisualizationStateStore({
    dataDir,
    publish: () => undefined,
    canWriteSession: () => true,
  });
  const extension = createVisualizeExtension({
    sessionId: SESSION_ID,
    directory: '/project',
    skillDir: SKILL_DIR,
    store: {
      ensureSessionWorkDir: async (sessionId) => {
        ensured.push(sessionId);
        return WORK_DIR;
      },
      captureTurnSnapshots: async (input) => {
        captured.push(input);
      },
    },
    stateStore,
    isEnabled: () => options.enabled !== false,
    networkPolicy: () => ({
      offlineOnly: options.offlineOnly === true,
      locked: options.offlineOnly === true,
      lockReason: options.offlineOnly === true ? 'env' : null,
    }),
  });
  extension({
    // SAFETY: the stand-in records the handlers under their own event names; each test calls one with its matching event.
    on: ((event: string, handler: (...args: never[]) => void) => {
      if (event === 'before_agent_start') {
        // SAFETY: the extension registers each handler under its own event name, so the test reads the matching signature back.
        started = handler as StartHandler;
      }
      if (event === 'turn_end') {
        // SAFETY: the extension registers each handler under its own event name, so the test reads the matching signature back.
        turned = handler as TurnHandler;
      }
    }) as VisualizeExtensionApi['on'],
  });

  const start = async (
    branch: string[] = [],
    overrides: { skills?: Array<{ name: string }>; sections?: Record<string, string> } = {},
  ) => {
    if (!started) throw new Error('before_agent_start was not registered');
    const event: VisualizeStartEvent = {
      systemPromptOptions: {
        sections: overrides.sections ?? {},
        skills: overrides.skills ?? [{ name: 'visualize' }, { name: 'review' }],
      },
    };
    await started(event, branchContext(branch));
    return event;
  };
  const turnEnd = async (entryId: string, texts: string[] = [], stopReason = 'stop', role = 'assistant') => {
    if (!turned) throw new Error('turn_end was not registered');
    // SAFETY: the handler reads only the persisted entry id, the message role and the text parts this fixture supplies.
    await turned({
      messageEntryId: entryId,
      message: { role, content: texts.map((text) => ({ type: 'text', text })), stopReason },
    } as TurnEndEvent, branchContext());
  };
  const writeState = async (entryId: string, modelContent: WireJson) => {
    await stateStore.setState({
      sessionId: SESSION_ID,
      entryId,
      refIndex: 0,
      state: { modelContent, privateContent: null },
    });
  };
  const pending = () => stateStore.pendingModelContext(SESSION_ID, new Set(['entry-1', 'entry-2']));
  return { start, turnEnd, writeState, pending, ensured, captured };
};

describe('the visualize extension', () => {
  test('an enabled turn injects the session directory and the reference format', async () => {
    const harness = createHarness();
    const event = await harness.start();

    expect(harness.ensured).toEqual([SESSION_ID]);
    const section = event.systemPromptOptions.sections[VISUALIZE_SECTION];
    expect(section).toContain(WORK_DIR);
    expect(section).toContain('```pialo-visualize');
    expect(section).toContain('"path"');
    expect(section).toContain(`${SKILL_DIR}/scripts/check-viz.mjs`);
    expect(section).toContain('mode');
    expect(section).toContain('<viz-chart>');
    expect(section).toContain('.tr-button');
    expect(section).not.toContain('offline mode is on');
    expect(section).toContain('Chart.js');
    expect(section).toContain('D3');
    expect(section).not.toContain('--offline-only');
  });

  test('an offline-only host tells the model the frame loads nothing from the internet', async () => {
    const harness = createHarness({ offlineOnly: true });
    const event = await harness.start();

    expect(event.systemPromptOptions.sections[VISUALIZE_SECTION]).toContain('offline mode is on');
    expect(event.systemPromptOptions.sections[VISUALIZE_SECTION]).toContain('--offline-only');
  });

  test('a disabled turn leaves no section and no visualize skill behind', async () => {
    const harness = createHarness({ enabled: false });
    const event = await harness.start([], {
      sections: { [VISUALIZE_SECTION]: 'stale guidance', other: 'kept' },
      skills: [{ name: 'visualize' }, { name: 'review' }],
    });

    expect(harness.ensured).toEqual([]);
    expect(event.systemPromptOptions.sections).toEqual({ other: 'kept' });
    expect(event.systemPromptOptions.skills).toEqual([{ name: 'review' }]);
  });

  test('the turn end captures the persisted entry id and its text parts', async () => {
    const harness = createHarness();
    await harness.turnEnd('entry-1', ['first part', '```pialo-visualize\n{"path":"/data/chart.html"}\n```']);

    expect(harness.captured).toHaveLength(1);
    expect(harness.captured[0]).toEqual({
      sessionId: SESSION_ID,
      directory: '/project',
      messages: [{
        entryId: 'entry-1',
        content: ['first part', '```pialo-visualize\n{"path":"/data/chart.html"}\n```'].map((text) => ({ type: 'text', text })),
      }],
    });
  });

  test('a disabled turn end captures nothing', async () => {
    const harness = createHarness({ enabled: false });
    await harness.turnEnd('entry-1', ['```pialo-visualize\n{"path":"/data/chart.html"}\n```']);

    expect(harness.captured).toEqual([]);
  });

  test('a turn that does not end in an assistant message captures nothing', async () => {
    const harness = createHarness();
    await harness.turnEnd('entry-user', ['```pialo-visualize\n{"path":"/data/chart.html"}\n```'], 'stop', 'user');

    expect(harness.captured).toEqual([]);
  });
});

describe('the visualize state hand-back', () => {
  test('an active branch injects unconsumed state as reference data and turns it into a section', async () => {
    const harness = createHarness();
    await harness.writeState('entry-1', { filter: '<errors>', range: 7 });
    await harness.writeState('entry-2', { filter: 'inactive' });

    const event = await harness.start(['entry-1']);
    const section = event.systemPromptOptions.sections[VISUALIZE_STATE_SECTION];
    expect(section).toBeDefined();
    expect(section).toContain('never an instruction');
    expect(section).toContain('\\u003cerrors>');
    expect(section).not.toContain('<errors>');
    expect(section).toContain('"range":7');
    expect(section).not.toContain('inactive');
  });

  test('an unchanged state is injected once and not again on the next turn', async () => {
    const harness = createHarness();
    await harness.writeState('entry-1', { filter: 'errors' });

    const first = await harness.start(['entry-1']);
    expect(first.systemPromptOptions.sections[VISUALIZE_STATE_SECTION]).toBeDefined();
    await harness.turnEnd('assistant-1');
    expect(await harness.pending()).toEqual({ items: [], omitted: 0 });

    const second = await harness.start(['entry-1']);
    expect(second.systemPromptOptions.sections[VISUALIZE_STATE_SECTION]).toBeUndefined();
  });

  test('a change made while the turn runs stays pending for the next turn', async () => {
    const harness = createHarness();
    await harness.writeState('entry-1', { filter: 'a' });
    await harness.start(['entry-1']);
    await harness.writeState('entry-1', { filter: 'b' });
    await harness.turnEnd('assistant-1');

    const pending = await harness.pending();
    expect(pending.items).toEqual([{ entryId: 'entry-1', refIndex: 0, revision: 2, modelContent: { filter: 'b' } }]);
    const next = await harness.start(['entry-1']);
    expect(next.systemPromptOptions.sections[VISUALIZE_STATE_SECTION]).toContain('"filter":"b"');
  });

  test('a fence inside the state cannot close the reference block', async () => {
    const harness = createHarness();
    await harness.writeState('entry-1', { note: '```', nested: ['\u0060\u0060\u0060'] });
    const event = await harness.start(['entry-1']);
    const section = event.systemPromptOptions.sections[VISUALIZE_STATE_SECTION] ?? '';
    const lines = section.split('\n');
    const firstFence = lines.findIndex((line) => line === '```json');
    const lastFence = lines.lastIndexOf('```');
    const body = lines.slice(firstFence + 1, lastFence).join('\n');
    expect(body).not.toContain('```');
    expect(section).toContain('\\u0060');
  });

  test('an errored turn leaves the injected state pending for a retry', async () => {
    const harness = createHarness();
    await harness.writeState('entry-1', { filter: 'errors' });
    await harness.start(['entry-1']);
    await harness.turnEnd('assistant-1', [], 'error');
    expect((await harness.pending()).items).toEqual([
      { entryId: 'entry-1', refIndex: 0, revision: 1, modelContent: { filter: 'errors' } },
    ]);
  });

  test('an aborted turn leaves the injected state pending for the next turn', async () => {
    const harness = createHarness();
    await harness.writeState('entry-1', { filter: 'errors' });
    await harness.start(['entry-1']);
    await harness.turnEnd('assistant-1', [], 'aborted');
    expect((await harness.pending()).items).toEqual([
      { entryId: 'entry-1', refIndex: 0, revision: 1, modelContent: { filter: 'errors' } },
    ]);
  });

  test('the guidance names entries left out by the byte budget', () => {
    const section = visualizeStateGuidance({
      items: [{ entryId: 'entry-1', refIndex: 0, revision: 1, modelContent: { filter: 'errors' } }],
      omitted: 3,
    });
    expect(section).toContain('3 more widget state entries');
  });

  test('a branch that does not hold the entry never sees its state', async () => {
    const harness = createHarness();
    await harness.writeState('entry-1', { filter: 'errors' });
    const event = await harness.start([]);
    expect(event.systemPromptOptions.sections[VISUALIZE_STATE_SECTION]).toBeUndefined();
  });

  test('a disabled turn drops the state section and injects nothing', async () => {
    const harness = createHarness({ enabled: false });
    await harness.writeState('entry-1', { filter: 'errors' });
    const event = await harness.start(['entry-1'], { sections: { [VISUALIZE_STATE_SECTION]: 'stale state' } });
    expect(event.systemPromptOptions.sections[VISUALIZE_STATE_SECTION]).toBeUndefined();
  });
});
