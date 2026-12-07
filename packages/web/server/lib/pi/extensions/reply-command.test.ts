import { describe, expect, test } from 'vitest';

import {
  createReplyCommandExtension,
  REPLY_COMMAND_GUIDANCE,
  REPLY_COMMAND_SECTION,
} from './reply-command.js';

const collect = () => {
  const handlers: Array<(event: { systemPromptOptions: { sections: Record<string, string> } }) => Promise<void>> = [];
  createReplyCommandExtension()({
    on: (_event, handler) => {
      handlers.push(handler);
    },
  });
  return handlers;
};

describe('reply command guidance', () => {
  test('every turn carries the runnable bash block guidance', async () => {
    const sections: Record<string, string> = {};
    const event = { systemPromptOptions: { sections } };
    for (const handler of collect()) await handler(event);

    expect(sections[REPLY_COMMAND_SECTION]).toBe(REPLY_COMMAND_GUIDANCE);
  });

  test('the guidance tells the model to end the turn on a bash block the user runs', () => {
    expect(REPLY_COMMAND_GUIDANCE).toContain('```bash');
    expect(REPLY_COMMAND_GUIDANCE).toContain('Run button');
    expect(REPLY_COMMAND_GUIDANCE).toContain('end the turn');
  });

  test('a section left by an earlier turn is replaced, so the prompt never doubles it', async () => {
    const sections = { [REPLY_COMMAND_SECTION]: 'stale guidance' };
    const event = { systemPromptOptions: { sections } };
    for (const handler of collect()) await handler(event);

    expect(sections[REPLY_COMMAND_SECTION]).toBe(REPLY_COMMAND_GUIDANCE);
  });
});
