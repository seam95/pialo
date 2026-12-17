import { z } from 'zod';
import type { WireBackgroundCommand } from '@pialo/contracts';
import type { ToolPart } from '@/lib/pi/model';
import { normalizeToolName } from '@/lib/pi/tool-name';

export type BackgroundCommandPhase =
  | { kind: 'running'; output: string }
  | { kind: 'ended'; command: WireBackgroundCommand; output: string }
  | { kind: 'unknown' };

const HOST_COMMAND_ID = /^bg-[0-9a-f-]{36}$/;

export const readBackgroundCommandID = (part: ToolPart): string | undefined => {
  if (normalizeToolName(part.tool) !== 'background_command') return undefined;
  const { state } = part;
  if (state.status !== 'completed') return undefined;
  const action = state.input?.action;
  const inputId = action === 'output' || action === 'stop' ? state.input?.commandId : undefined;
  const parsed = z.string().regex(HOST_COMMAND_ID).safeParse(state.metadata?.commandId ?? inputId);
  return parsed.success ? parsed.data : undefined;
};

export const inputCommandOf = (part: ToolPart): string | undefined => {
  if (part.state.status === 'pending') return undefined;
  const parsed = z.string().trim().min(1).safeParse(part.state.input?.command);
  return parsed.success ? parsed.data : undefined;
};

export const toBackgroundCommandPart = (
  part: ToolPart,
  phase: BackgroundCommandPhase,
  stoppedNotice: string,
): ToolPart => {
  const state = part.state;
  if (state.status !== 'completed') return part;
  const start = state.time.start;
  switch (phase.kind) {
    case 'running':
      return {
        ...part,
        state: { status: 'running', input: state.input, metadata: { output: phase.output }, time: { start } },
      };
    case 'ended': {
      const { command } = phase;
      const output = state.input?.action === 'stop' ? state.output : phase.output;
      const end = Math.max(start, command.endedAt ?? Date.now());
      if (command.status === 'failed') {
        return {
          ...part,
          state: {
            status: 'error',
            input: state.input,
            error: `exited (${command.exitCode ?? 'unknown'})`,
            output,
            time: { start, end },
          },
        };
      }
      const savedOutput = state.input?.action === 'output' ? state.output : '';
      const text = output || savedOutput || (command.status === 'stopped' ? stoppedNotice : '');
      return { ...part, state: { ...state, output: text, time: { start, end } } };
    }
    case 'unknown':
      return part;
  }
};
