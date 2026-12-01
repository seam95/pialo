import type { CustomEntry } from '@earendil-works/pi-coding-agent';
import { describe, expect, test } from 'vitest';

import {
  applyToolSettingGate,
  type ToolGateContext,
  type ToolGateEvent,
  type ToolLoadoutApi,
  type ToolSettingGate,
} from './tool-setting-gate.js';

let entrySequence = 0;

const entry = (customType: string, data: CustomEntry['data'] = {}): CustomEntry => ({
  type: 'custom',
  id: `entry-${entrySequence += 1}`,
  parentId: null,
  timestamp: new Date(0).toISOString(),
  customType,
  data,
});

const createPi = (registered: string[], active: string[], branch: CustomEntry[] = []) => {
  const state = { registered: new Set(registered), active: [...active], branch: [...branch], setActiveCalls: 0 };
  const pi: ToolLoadoutApi = {
    getActiveTools: () => [...state.active],
    getAllTools: () => [...state.registered].map((name) => ({ name })),
    setActiveTools: (names) => {
      state.setActiveCalls += 1;
      state.active = names.filter((name) => state.registered.has(name));
    },
    // SAFETY: Pi appends the entry to the session branch, which is what a reopened session reads back.
    appendEntry: (customType, data) => {
      state.branch.push(entry(customType, data));
    },
  };
  const ctx: ToolGateContext = { sessionManager: { getBranch: () => state.branch } };
  return { pi, ctx, state };
};

const beforeAgentStart = (selectedTools: string[]): ToolGateEvent => ({ systemPromptOptions: { selectedTools } });

const SCHEDULE: ToolSettingGate = {
  enabled: Promise.resolve(true),
  toolNames: ['pialo_schedule'],
  entryType: 'pialo-schedule-tools',
};
const TODOS: ToolSettingGate = {
  enabled: Promise.resolve(true),
  toolNames: ['TodoWrite'],
  entryType: 'pialo-todos-tools',
};

const disabled: ToolSettingGate['enabled'] = Promise.resolve(false);
const offSchedule: ToolSettingGate = { ...SCHEDULE, enabled: disabled };

describe('applyToolSettingGate', () => {
  test('takes the tools off the model while the setting is off and leaves the other tools alone', async () => {
    const { pi, ctx, state } = createPi(
      ['read', 'pialo_schedule', 'edit'],
      ['read', 'pialo_schedule', 'edit'],
    );

    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, offSchedule);

    expect(state.active).toEqual(['read', 'edit']);
  });

  test('records only the tools it took off and nothing while the state stays the same', async () => {
    const { pi, ctx, state } = createPi(['read', 'pialo_schedule'], ['read', 'pialo_schedule']);

    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, offSchedule);
    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, offSchedule);

    expect(state.branch.map((record) => record.data)).toEqual([{ suppressed: ['pialo_schedule'] }]);
    expect(state.setActiveCalls).toBe(1);
  });

  test('puts back the tools it took off once the setting is on again', async () => {
    const { pi, ctx, state } = createPi(['read', 'pialo_schedule'], ['read', 'pialo_schedule']);

    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, offSchedule);
    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, SCHEDULE);

    expect(state.active).toEqual(['read', 'pialo_schedule']);
    expect(state.branch.at(-1)?.data).toEqual({ suppressed: [] });
  });

  test('does not touch the loadout or the branch while the setting stays on', async () => {
    const { pi, ctx, state } = createPi(['read', 'pialo_schedule'], ['read', 'pialo_schedule']);

    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, SCHEDULE);
    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, SCHEDULE);

    expect(state.setActiveCalls).toBe(0);
    expect(state.branch).toEqual([]);
  });

  test('restores from the last record of the current branch after the session was reopened', async () => {
    const { pi, ctx, state } = createPi(['read', 'pialo_schedule'], ['read'], [
      entry('other'),
      entry('pialo-schedule-tools', { suppressed: ['pialo_schedule'] }),
      entry('other'),
    ]);

    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, SCHEDULE);

    expect(state.active).toEqual(['read', 'pialo_schedule']);
  });

  test('does not restore a tool that is no longer registered', async () => {
    const { pi, ctx, state } = createPi(['read'], ['read'], [
      entry('pialo-schedule-tools', { suppressed: ['pialo_schedule'] }),
    ]);

    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, SCHEDULE);

    expect(state.active).toEqual(['read']);
  });

  test('restores only the tools it took off itself', async () => {
    const { pi, ctx, state } = createPi(['read', 'edit', 'pialo_schedule'], ['read', 'pialo_schedule']);

    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, offSchedule);

    expect(state.active).toEqual(['read']);
    expect(state.branch[0]?.data).toEqual({ suppressed: ['pialo_schedule'] });
  });

  test('leaves a tool off that another loadout dropped while the setting was off', async () => {
    const { pi, ctx, state } = createPi(['read', 'pialo_schedule'], ['read', 'pialo_schedule']);

    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, offSchedule);
    state.active = [];
    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, SCHEDULE);

    expect(state.active).toEqual(['pialo_schedule']);
  });

  test('stops restoring from a record that an earlier restore already cleared', async () => {
    const { pi, ctx, state } = createPi(['read', 'pialo_schedule'], ['read', 'pialo_schedule']);

    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, offSchedule);
    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, SCHEDULE);
    state.active = ['read'];
    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, SCHEDULE);

    expect(state.active).toEqual(['read']);
  });

  test('clears a stale record when the setting is on and the recorded tools are already active', async () => {
    const { pi, ctx, state } = createPi(['read', 'pialo_schedule'], ['read', 'pialo_schedule'], [
      entry('pialo-schedule-tools', { suppressed: ['pialo_schedule'] }),
    ]);

    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, SCHEDULE);

    expect(state.setActiveCalls).toBe(0);
    expect(state.branch.at(-1)?.data).toEqual({ suppressed: [] });
  });

  test('clears a record whose tools nobody registered any more, without touching the loadout', async () => {
    const { pi, ctx, state } = createPi(['read'], ['read'], [
      entry('pialo-schedule-tools', { suppressed: ['pialo_schedule'] }),
    ]);

    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, SCHEDULE);

    expect(state.active).toEqual(['read']);
    expect(state.setActiveCalls).toBe(0);
    expect(state.branch.at(-1)?.data).toEqual({ suppressed: [] });
  });

  test('declares the loadout it applied to the system prompt options', async () => {
    const { pi, ctx, state } = createPi(['read', 'pialo_schedule'], ['read', 'pialo_schedule']);
    const event = beforeAgentStart(['stale', 'pialo_schedule']);

    await applyToolSettingGate(pi, event, ctx, offSchedule);

    expect(event.systemPromptOptions.selectedTools).toEqual([...state.active]);
  });

  test('keeps the records of two extensions apart', async () => {
    const { pi, ctx, state } = createPi(
      ['read', 'pialo_schedule', 'TodoWrite'],
      ['read', 'pialo_schedule', 'TodoWrite'],
    );

    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, offSchedule);
    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, { ...TODOS, enabled: disabled });
    await applyToolSettingGate(pi, beforeAgentStart([...state.active]), ctx, SCHEDULE);

    expect(state.active).toEqual(['read', 'pialo_schedule']);
  });
});
