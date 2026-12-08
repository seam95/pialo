import type { AssistantMessage } from '@earendil-works/pi-ai';
import type {
  ExtensionAPI,
  MessageEndEvent,
  MessageEndEventResult,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { WireJson } from '@pialo/contracts';

import { z } from 'zod';

import { isRecord, isString } from '../shared/object-guards.js';
import {
  toolResponseMessageText,
  type ToolResponseRegistry,
} from './tool-responses.js';

export const ASK_USER_QUESTION_TOOL = 'ask_user_question';
export const ASK_USER_QUESTION_MAX = 4;

export interface AskUserOption {
  label: string;
  description?: string;
}

export interface AskUserQuestion {
  question: string;
  header?: string;
  options?: AskUserOption[];
  multiSelect?: boolean;
  allowOther?: boolean;
}

export interface AskUserArguments {
  questions: AskUserQuestion[];
}

const parameters = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      minItems: 1,
      maxItems: ASK_USER_QUESTION_MAX,
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          header: { type: 'string' },
          options: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string' },
                description: { type: 'string' },
              },
              required: ['label'],
            },
          },
          multiSelect: { type: 'boolean' },
          allowOther: { type: 'boolean' },
        },
        required: ['question'],
      },
    },
  },
  required: ['questions'],
  additionalProperties: false,
};
// SAFETY: Pi validates tool arguments against this JSON Schema through TypeBox, whose schema type is structural.
const toolParameters = parameters as ToolDefinition['parameters'];

function questionsOf(value: WireJson): AskUserQuestion[] {
  if (!isRecord(value) || !Array.isArray(value.questions)) return [];
  const questions: AskUserQuestion[] = [];
  for (const raw of value.questions.slice(0, ASK_USER_QUESTION_MAX)) {
    if (!isRecord(raw) || !isString(raw.question)) continue;
    const question: AskUserQuestion = { question: raw.question };
    if (isString(raw.header)) question.header = raw.header;
    if (Array.isArray(raw.options)) {
      const options: AskUserOption[] = [];
      for (const option of raw.options) {
        if (!isRecord(option) || !isString(option.label)) continue;
        const parsed: AskUserOption = { label: option.label };
        if (isString(option.description)) parsed.description = option.description;
        options.push(parsed);
      }
      if (options.length > 0) question.options = options;
    }
    const multiSelect = z.boolean().safeParse(raw.multiSelect);
    if (multiSelect.success) question.multiSelect = multiSelect.data;
    const allowOther = z.boolean().safeParse(raw.allowOther);
    if (allowOther.success) question.allowOther = allowOther.data;
    questions.push(question);
  }
  return questions;
}

function answerLines(response: WireJson): string {
  if (!isRecord(response)) return toolResponseMessageText('', response);
  const answers = response.answers;
  if (!isRecord(answers)) return toolResponseMessageText('', response);
  const lines: string[] = [];
  for (const [question, answer] of Object.entries(answers)) {
    const text = Array.isArray(answer) ? answer.map(String).join(', ') : String(answer);
    lines.push(`- ${question}: ${text}`);
  }
  return lines.length > 0 ? `The user answered:\n${lines.join('\n')}` : toolResponseMessageText('', response);
}

function firstAskCallId(message: MessageEndEvent['message']): string | null {
  if (!isRecord(message) || message.role !== 'assistant' || !Array.isArray(message.content)) return null;
  for (const block of message.content) {
    if (!isRecord(block) || block.type !== 'toolCall' || block.name !== ASK_USER_QUESTION_TOOL) continue;
    if (isString(block.id)) return block.id;
  }
  return null;
}

export function isolateAskUserQuestionBatch(message: MessageEndEvent['message']): AssistantMessage | null {
  if (!isRecord(message) || message.role !== 'assistant' || !Array.isArray(message.content)) return null;
  let seen = 0;
  let removed = false;
  const content = message.content.filter((block) => {
    if (!isRecord(block) || block.type !== 'toolCall' || block.name !== ASK_USER_QUESTION_TOOL) return true;
    seen += 1;
    if (seen === 1) return true;
    removed = true;
    return false;
  });
  if (!removed) return null;
  // SAFETY: the assistant message keeps its role and fields; only duplicate tool calls were removed.
  return { ...message, content } as AssistantMessage;
}

export function createAskUserQuestionExtension(registry: ToolResponseRegistry, options?: { blocked?: (() => boolean) | undefined }): (pi: ExtensionAPI) => void {
  return (pi: ExtensionAPI): void => {
    pi.registerTool({
      name: ASK_USER_QUESTION_TOOL,
      label: 'Ask user',
      description:
        'Ask the user one to four questions and wait for their answers. Use when the answer changes what you do next.',
      parameters: toolParameters,
      executionMode: 'sequential',
      async execute(toolCallId, rawArguments, signal, onUpdate, ctx) {
        if (options?.blocked?.() === true) {
          return {
            content: [{ type: 'text', text: 'This managed subsession cannot ask the user questions. Report what you need in your turn report and let the parent session decide.' }],
            details: { error: 'blocked-in-managed' },
            isError: true,
          };
        }
        // SAFETY: the tool schema validates the question arguments before execute runs.
        const questions = questionsOf(rawArguments as WireJson);
        if (questions.length === 0) {
          return {
            content: [{ type: 'text', text: 'The tool needs at least one question.' }],
            details: { error: 'no-questions' },
            isError: true,
          };
        }
        const mailbox = registry.forSession(ctx.sessionManager.getSessionId());
        mailbox.expect(toolCallId);
        onUpdate?.({
          content: [{ type: 'text', text: 'Waiting for the user to answer.' }],
          details: { kind: 'waiting' },
        });
        const outcome = await mailbox.wait(toolCallId, signal);
        if (outcome.kind === 'ack') {
          return {
            content: [{ type: 'text', text: 'The question was skipped because the turn moved on.' }],
            details: { kind: 'ack' },
            terminate: true,
          };
        }
        return {
          content: [{ type: 'text', text: answerLines(outcome.response) }],
          details: outcome.response,
        };
      },
    });
    pi.on('message_end', (event: MessageEndEvent, ctx): MessageEndEventResult | void => {
      const first = firstAskCallId(event.message);
      if (first !== null) registry.forSession(ctx.sessionManager.getSessionId()).expect(first);
      const replacement = isolateAskUserQuestionBatch(event.message);
      if (!replacement) return;
      return { message: replacement };
    });
  };
}
