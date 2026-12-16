import { AsyncLocalStorage } from 'node:async_hooks';

import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AgentSession, SessionEntry } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import type { ImageContent, PromptDisplay } from '@pialo/contracts';
import { isString } from '../shared/object-guards.js';

type UserMessage = Extract<AgentMessage, { role: 'user' }>;
type Agent = AgentSession['agent'];
export type TurnOrigin = 'user' | 'agent';
type Capture = {
  agent: Agent;
  display: PromptDisplay | undefined;
  images: readonly ImageContent[];
  origin: TurnOrigin | undefined;
};

const active = new AsyncLocalStorage<Capture>();
const observed = new WeakSet<Agent>();
const pending = new WeakMap<UserMessage, Capture>();
const deferredDelivery = new WeakSet<AgentMessage>();
const starting = new WeakMap<Agent, Capture>();
const capturedDisplay = new WeakMap<UserMessage, PromptDisplay>();
const capturedOrigin = new WeakMap<UserMessage, TurnOrigin>();
const observedManagers = new WeakSet<AgentSession['sessionManager']>();
const ENTRY_TYPE = 'pialo:prompt-display';

const promptDisplaySchema = z.object({
  text: z.string().optional(),
  fileMentions: z.array(z.object({ name: z.string().min(1), path: z.string().min(1) })).optional(),
  imageNames: z.array(z.string().min(1).nullable()).optional(),
  textAttachmentNames: z.array(z.string().min(1)).optional(),
  textAttachmentPaths: z.array(z.string().min(1).nullable()).optional(),
  contextParts: z.array(z.object({ text: z.string().optional(), metadata: z.record(z.string(), z.json()) })).optional(),
}).transform(({ text, fileMentions, imageNames, textAttachmentNames, textAttachmentPaths, contextParts }): PromptDisplay => {
  const display: PromptDisplay = {};
  if (text !== undefined) display.text = text;
  if (fileMentions?.length) display.fileMentions = fileMentions;
  if (imageNames?.some(Boolean)) display.imageNames = imageNames;
  if (textAttachmentNames?.length) display.textAttachmentNames = textAttachmentNames;
  if (textAttachmentPaths?.some(Boolean) && textAttachmentPaths.length === textAttachmentNames?.length) {
    display.textAttachmentPaths = textAttachmentPaths;
  }
  if (contextParts?.length) {
    display.contextParts = contextParts.map(({ text, metadata }) => text === undefined ? { metadata } : { text, metadata });
  }
  return display;
});

export const promptMessageParams = z.object({
  sessionId: z.string().min(1),
  text: z.string(),
  images: z.array(z.object({ type: z.literal('image'), data: z.string(), mimeType: z.string() })).optional(),
  inputDisplay: promptDisplaySchema.optional(),
});

const displayEntrySchema = z.object({ timestamp: z.number(), display: promptDisplaySchema });

export function readPromptDisplayEntry(entry: SessionEntry | undefined, timestamp: number): PromptDisplay | undefined {
  if (entry?.type !== 'custom' || entry.customType !== ENTRY_TYPE) return undefined;
  const result = displayEntrySchema.safeParse(entry.data);
  return result.success && result.data.timestamp === timestamp ? result.data.display : undefined;
}

export const promptDisplayOf = (message: AgentMessage): PromptDisplay | undefined => (
  message.role === 'user' ? capturedDisplay.get(message) : undefined
);

export const turnOriginOf = (message: AgentMessage): TurnOrigin | undefined => (
  message.role === 'user' ? capturedOrigin.get(message) : undefined
);

function observeTranscript(manager: AgentSession['sessionManager']): void {
  if (observedManagers.has(manager)) return;
  observedManagers.add(manager);
  const appendMessage = manager.appendMessage.bind(manager);
  manager.appendMessage = (message) => {
    const display = promptDisplayOf(message);
    if (display) {
      try {
        manager.appendCustomEntry(ENTRY_TYPE, { timestamp: message.timestamp, display });
      } catch (error) {
        console.warn('[pi] Could not save prompt display metadata', error);
      }
    }
    return appendMessage(message);
  };
}

function captureMessage(agent: Agent, message: AgentMessage | undefined): void {
  const capture = starting.get(agent) ?? active.getStore();
  if (capture?.agent !== agent || message?.role !== 'user') return;
  starting.delete(agent);
  if (capture.origin) capturedOrigin.set(message, capture.origin);
  if (capture.display) pending.set(message, capture);
}

function observeAgent(agent: Agent): void {
  if (observed.has(agent)) return;
  observed.add(agent);

  const prompt = agent.prompt.bind(agent);
  agent.prompt = (input: string | AgentMessage | AgentMessage[], images?: ImageContent[]) => {
    if (isString(input)) return prompt(input, images);
    captureMessage(agent, Array.isArray(input) ? input.find((message) => message.role === 'user') : input);
    return prompt(input);
  };
  const steer = agent.steer.bind(agent);
  agent.steer = (message) => {
    deferDelivery(message);
    captureMessage(agent, message);
    active.exit(() => steer(message));
  };
  const followUp = agent.followUp.bind(agent);
  agent.followUp = (message) => {
    deferDelivery(message);
    captureMessage(agent, message);
    active.exit(() => followUp(message));
  };
}

function deferDelivery(message: AgentMessage): void {
  if (message.role === 'user') deferredDelivery.add(message);
}

export function stampDeferredDelivery(message: AgentMessage): void {
  if (!deferredDelivery.delete(message)) return;
  message.timestamp = Date.now();
}

export function startPromptCapture(
  session: AgentSession,
  display: PromptDisplay | undefined,
  images: readonly ImageContent[] | undefined,
  origin: TurnOrigin | undefined,
): void {
  if (display === undefined && origin === undefined) return;
  const agent = session.agent;
  observeAgent(agent);
  if (display) observeTranscript(session.sessionManager);
  starting.set(agent, { agent, display, images: images ?? [], origin });
}

export function withQueuedPrompt<T>(
  session: AgentSession,
  display: PromptDisplay | undefined,
  images: readonly ImageContent[] | undefined,
  send: () => T,
  origin?: TurnOrigin | undefined,
): T {
  const agent = session.agent;
  observeAgent(agent);
  if (display) observeTranscript(session.sessionManager);
  return active.run({ agent, display, images: images ?? [], origin }, send);
}

export function applyPromptDisplay(message: UserMessage): void {
  const capture = pending.get(message);
  if (!capture?.display) return;
  const { imageNames, ...rest } = capture.display;
  const display: PromptDisplay = rest;
  if (imageNames && Array.isArray(message.content)) {
    const available = capture.images.map((image, index) => ({ data: image.data, name: imageNames[index] ?? null }));
    const names = message.content.flatMap((block) => {
      if (block.type !== 'image') return [];
      const index = available.findIndex((image) => image.data === block.data);
      return [index < 0 ? null : available.splice(index, 1)[0]?.name ?? null];
    });
    if (names.some(Boolean)) display.imageNames = names;
  }
  capturedDisplay.set(message, display);
}
