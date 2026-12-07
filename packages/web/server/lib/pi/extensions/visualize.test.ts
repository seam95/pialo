import { describe, expect, test } from 'vitest';

import type { TurnEndEvent } from '@earendil-works/pi-coding-agent';

import type { VisualizationCaptureInput } from '../../visualize/store.js';
import { createVisualizeExtension, VISUALIZE_SECTION, type VisualizeExtensionApi, type VisualizeStartEvent } from './visualize.js';

const SESSION_ID = 'ses_visualize';
const WORK_DIR = `/data/visualizations/sessions/${SESSION_ID}`;
const SKILL_DIR = '/skills/visualize';

type StartHandler = (event: VisualizeStartEvent) => Promise<void>;
type TurnHandler = (event: TurnEndEvent) => Promise<void>;

const createHarness = (options: { enabled?: boolean; offlineOnly?: boolean } = {}) => {
  let started: StartHandler | undefined;
  let turned: TurnHandler | undefined;
  const ensured: string[] = [];
  const captured: VisualizationCaptureInput[] = [];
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

  const start = async (overrides: { skills?: Array<{ name: string }>; sections?: Record<string, string> } = {}) => {
    if (!started) throw new Error('before_agent_start was not registered');
    const event: VisualizeStartEvent = {
      systemPromptOptions: {
        sections: overrides.sections ?? {},
        skills: overrides.skills ?? [{ name: 'visualize' }, { name: 'review' }],
      },
    };
    await started(event);
    return event;
  };
  const turnEnd = async (entryId: string, texts: string[]) => {
    if (!turned) throw new Error('turn_end was not registered');
    // SAFETY: the handler reads only the persisted entry id and the text parts this fixture supplies.
    await turned({
      messageEntryId: entryId,
      message: { role: 'assistant', content: texts.map((text) => ({ type: 'text', text })) },
    } as TurnEndEvent);
  };
  return { start, turnEnd, ensured, captured };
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
    expect(section).not.toContain('offline mode is on');
  });

  test('an offline-only host tells the model the frame loads nothing from the internet', async () => {
    const harness = createHarness({ offlineOnly: true });
    const event = await harness.start();

    expect(event.systemPromptOptions.sections[VISUALIZE_SECTION]).toContain('offline mode is on');
  });

  test('a disabled turn leaves no section and no visualize skill behind', async () => {
    const harness = createHarness({ enabled: false });
    const event = await harness.start({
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
});
