import { asNonEmptyString, hasProperties } from '../shared/object-guards.js';
import type { ScheduledTaskInput } from './contracts.js';

export const MAX_TASK_NAME_LENGTH = 80;
export const MAX_TASK_PROMPT_LENGTH = 20_000;

export const assertTaskTextWithinLimits = <Task extends Pick<ScheduledTaskInput, 'name' | 'execution'>>(task: Task): Task => {
  const prompt = hasProperties(task.execution) ? task.execution.prompt : undefined;
  for (const [field, text, max] of [
    ['task.name', asNonEmptyString(task.name), MAX_TASK_NAME_LENGTH],
    ['execution.prompt', asNonEmptyString(prompt), MAX_TASK_PROMPT_LENGTH],
  ] as const) {
    if (text && text.length > max) {
      throw new Error(`${field} is invalid: at most ${max} characters, got ${text.length}`);
    }
  }
  return task;
};
