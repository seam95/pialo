export const REPLY_COMMAND_EXTENSION_NAME = 'pialo-reply-command';

export const REPLY_COMMAND_SECTION = 'pialo-reply-command';

export const REPLY_COMMAND_GUIDANCE = "A command the user should run themselves, such as one that deletes or publishes something:"
  + " put it in a ```bash block in your reply and end the turn. The block has a Run button; the command runs in this session's folder with no input,"
  + " so nothing that prompts, and when it ends you get its output and continue on your own without a message from the user.";

export interface ReplyCommandStartEvent {
  systemPromptOptions: { sections: Record<string, string> };
}

export interface ReplyCommandApi {
  on: (
    event: 'before_agent_start',
    handler: (event: ReplyCommandStartEvent) => Promise<void>,
  ) => void;
}

export function createReplyCommandExtension(): (pi: ReplyCommandApi) => void {
  return (pi: ReplyCommandApi): void => {
    pi.on('before_agent_start', async (event): Promise<void> => {
      event.systemPromptOptions.sections[REPLY_COMMAND_SECTION] = REPLY_COMMAND_GUIDANCE;
    });
  };
}
