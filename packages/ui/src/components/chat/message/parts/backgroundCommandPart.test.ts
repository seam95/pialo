import { describe, expect, test } from 'bun:test';
import type { ToolPart } from '@/lib/pi/model';
import { inputCommandOf, readBackgroundCommandID, toBackgroundCommandPart } from './backgroundCommandPart';

const COMMAND_ID = 'bg-11111111-1111-4111-8111-111111111111';

const completedState = {
  status: 'completed' as const,
  input: { action: 'start', command: 'sleep 60' },
  output: 'Started background command bg-11111111-1111-4111-8111-111111111111: sleep 60',
  metadata: { commandId: COMMAND_ID },
  time: { start: 1000, end: 1100 },
};

const call: ToolPart = {
  id: 'prt_1',
  sessionID: 'ses_1',
  messageID: 'msg_1',
  type: 'tool',
  callID: 'call_1',
  tool: 'background_command',
  state: completedState,
};

describe('readBackgroundCommandID', () => {
  test('takes the command id from a background_command result', () => {
    expect(readBackgroundCommandID(call)).toBe(COMMAND_ID);
  });

  test('only completed output and stop calls can take a host id from their input', () => {
    for (const action of ['output', 'stop', 'list', 'start']) {
      const input = { action, commandId: COMMAND_ID };
      const part: ToolPart = { ...call, state: { ...completedState, metadata: {}, input } };
      expect(readBackgroundCommandID(part)).toBe(action === 'output' || action === 'stop' ? COMMAND_ID : undefined);
    }
  });

  test('leaves an old numeric id to the transcript text', () => {
    const legacy: ToolPart = { ...call, state: { ...completedState, metadata: { commandId: 'bg-1' } } };
    expect(readBackgroundCommandID(legacy)).toBeUndefined();
    expect(readBackgroundCommandID({ ...call, tool: 'shell' })).toBeUndefined();
  });
});

describe('inputCommandOf', () => {
  test('reads the command a start call launched', () => {
    expect(inputCommandOf(call)).toBe('sleep 60');
  });

  test('an output or stop call carries no command, and neither does a pending call', () => {
    const output: ToolPart = { ...call, state: { ...completedState, input: { action: 'output', commandId: COMMAND_ID } } };
    expect(inputCommandOf(output)).toBeUndefined();
    expect(inputCommandOf({ ...call, state: { status: 'pending', input: { action: 'start', command: 'sleep 60' }, raw: '' } })).toBeUndefined();
    expect(inputCommandOf({ ...call, state: { ...completedState, input: { action: 'start', command: '   ' } } })).toBeUndefined();
  });
});

describe('toBackgroundCommandPart', () => {
  test('a running command shows the host tail as it arrives', () => {
    expect(toBackgroundCommandPart(call, { kind: 'running', output: 'tick\n' }, 'Stopped.').state).toEqual({
      status: 'running',
      input: { action: 'start', command: 'sleep 60' },
      metadata: { output: 'tick\n' },
      time: { start: 1000 },
    });
  });

  test('an exited command keeps its final output and end time', () => {
    const state = toBackgroundCommandPart(call, {
      kind: 'ended',
      command: { id: COMMAND_ID, command: 'sleep 60', status: 'exited', startedAt: 1000, endedAt: 61_000, exitCode: 0, truncated: false },
      output: 'done\n',
    }, 'Stopped.').state;
    expect(state).toMatchObject({ status: 'completed', output: 'done\n', time: { start: 1000, end: 61_000 } });
  });

  test('a failed command reads as a failed tool call with its exit code', () => {
    const state = toBackgroundCommandPart(call, {
      kind: 'ended',
      command: { id: COMMAND_ID, command: 'sleep 60', status: 'failed', startedAt: 1000, endedAt: 61_000, exitCode: 2, truncated: false },
      output: 'boom\n',
    }, 'Stopped.').state;
    expect(state).toMatchObject({ status: 'error', error: 'exited (2)', output: 'boom\n' });
  });

  test('a stopped command without output shows the stopped notice', () => {
    const state = toBackgroundCommandPart(call, {
      kind: 'ended',
      command: { id: COMMAND_ID, command: 'sleep 60', status: 'stopped', startedAt: 1000, endedAt: 2000, truncated: false },
      output: '',
    }, 'Stopped by you.').state;
    expect(state).toMatchObject({ status: 'completed', output: 'Stopped by you.' });
  });

  test('the stop action keeps its own receipt when the command finished before the stop', () => {
    const output = 'The command is not running.';
    const stop: ToolPart = { ...call, state: { ...completedState, input: { action: 'stop', commandId: COMMAND_ID }, output } };
    const result = toBackgroundCommandPart(stop, {
      kind: 'ended',
      command: { id: COMMAND_ID, command: 'sleep 60', status: 'exited', startedAt: 1000, endedAt: 2000, truncated: false },
      output: 'earlier command log',
    }, 'Stopped.');
    expect(result.state).toMatchObject({ output });
  });

  test('an output action keeps its historical snapshot across running, exited, and failed phases', () => {
    const saved = 'FIRST_FAILURE';
    const outputPart: ToolPart = { ...call, state: { ...completedState, input: { action: 'output', commandId: COMMAND_ID }, output: saved } };
    expect(toBackgroundCommandPart(outputPart, { kind: 'running', output: 'NEW_LIVE' }, 'Stopped.')).toBe(outputPart);
    expect(toBackgroundCommandPart(outputPart, {
      kind: 'ended',
      command: { id: COMMAND_ID, command: 'sleep 60', status: 'exited', startedAt: 1000, endedAt: 2000, truncated: false },
      output: 'FINAL_LOG',
    }, 'Stopped.')).toBe(outputPart);
    expect(toBackgroundCommandPart(outputPart, {
      kind: 'ended',
      command: { id: COMMAND_ID, command: 'sleep 60', status: 'failed', startedAt: 1000, endedAt: 2000, exitCode: 1, truncated: false },
      output: 'LATER_ERROR',
    }, 'Stopped.')).toBe(outputPart);
  });

  test('an unknown command keeps the transcript text', () => {
    expect(toBackgroundCommandPart(call, { kind: 'unknown' }, 'Stopped.')).toBe(call);
  });
});
