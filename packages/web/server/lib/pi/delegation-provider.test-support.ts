import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { z } from 'zod';

import { isRecord, isString } from '../shared/object-guards.js';

export interface ToolArguments {
  readonly [key: string]: string | number | boolean;
}

export interface ToolCall {
  name: string;
  args: ToolArguments;
}

export type Reply =
  | { toolCalls: ToolCall[] }
  | { text: string }
  | { error: { status: number; message: string } }
  | { partialTextThenReset: string };

export interface CapturedRequest {
  model: string;
  tools: string[];
  system: string;
  lastToolResults: string[];
  history: string[];
}

interface StreamToolCall {
  index: number;
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface StreamDelta {
  role?: 'assistant';
  content?: string;
  tool_calls?: StreamToolCall[];
}

const requestSchema = z.object({
  model: z.string(),
  tools: z.array(z.object({ function: z.object({ name: z.string() }).optional() })).default([]),
  messages: z.array(z.object({
    role: z.string(),
    content: z.union([z.string(), z.array(z.unknown()), z.null()]),
  })),
});

type MessageContent = string | unknown[] | null | undefined;

const textsOf = (content: MessageContent): string[] => {
  if (isString(content)) return [content];
  return Array.isArray(content) ? content.flatMap((part) => (isRecord(part) && isString(part.text) ? [part.text] : [])) : [];
};

const FIXTURE_USAGE = {
  prompt_tokens: 24,
  completion_tokens: 12,
  total_tokens: 36,
};

interface StreamChunkPayload {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{ index: number; delta: StreamDelta; finish_reason: string | null }>;
  usage?: typeof FIXTURE_USAGE;
}

function encodeReply(
  model: string,
  reply: Extract<Reply, { toolCalls: ToolCall[] } | { text: string }> | undefined,
): string {
  const chunk = (delta: StreamDelta, finishReason: string | null, usage?: typeof FIXTURE_USAGE): string => {
    const payload: StreamChunkPayload = {
      id: 'chatcmpl-fixture',
      object: 'chat.completion.chunk',
      created: Date.now(),
      model,
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    };
    if (usage) payload.usage = usage;
    return `data: ${JSON.stringify(payload)}\n\n`;
  };
  if (!reply || 'text' in reply) {
    return chunk({ role: 'assistant', content: reply?.text ?? 'fixture answer' }, null) + chunk({}, 'stop', FIXTURE_USAGE);
  }
  const calls: StreamToolCall[] = reply.toolCalls.map((call, index) => ({
    index,
    id: `call_${index}`,
    type: 'function',
    function: { name: call.name, arguments: JSON.stringify(call.args) },
  }));
  return chunk({ role: 'assistant', tool_calls: calls }, null) + chunk({}, 'tool_calls', FIXTURE_USAGE);
}

export interface FixtureProvider {
  replies: Reply[];
  /** Replies for one model, used before the shared FIFO. Keyed by the request model id. */
  modelReplies: Map<string, Reply[]>;
  captured: CapturedRequest[];
  /** 保持响应不返回，让测试观察运行中的并发。 */
  hold: boolean;
  /** hold 生效的模型 id；为空时保持全部模型。 */
  holdModels?: Set<string> | undefined;
  /** 当前被保持的响应数。 */
  readonly waiting: number;
  /** 曾经同时保持的最大响应数。 */
  readonly maxWaiting: number;
  releaseNext: () => void;
  releaseModel: (model: string) => void;
  waitUntil: (predicate: () => boolean) => Promise<void>;
  resetMetrics: () => void;
  readonly port: number;
  start: () => Promise<void>;
  stop: () => Promise<void>;
}

export function createFixtureProvider(): FixtureProvider {
  const replies: Reply[] = [];
  const modelReplies = new Map<string, Reply[]>();
  const captured: CapturedRequest[] = [];
  const held: Array<{ model: string; write: () => void }> = [];
  const listeners: Array<() => void> = [];
  let maxWaiting = 0;
  const notify = () => {
    for (const listener of listeners.splice(0)) listener();
  };
  let server: http.Server | undefined;
  let port = 0;
  const api: FixtureProvider = {
    replies,
    modelReplies,
    captured,
    hold: false,
    holdModels: undefined,
    get waiting(): number {
      return held.length;
    },
    get maxWaiting(): number {
      return maxWaiting;
    },
    releaseNext: () => {
      held.shift()?.write();
      notify();
    },
    releaseModel: (model) => {
      const index = held.findIndex((entry) => entry.model === model);
      if (index < 0) return;
      const [entry] = held.splice(index, 1);
      entry?.write();
      notify();
    },
    waitUntil: (predicate) => new Promise<void>((resolve) => {
      const check = () => {
        if (predicate()) resolve();
        else listeners.push(check);
      };
      check();
    }),
    resetMetrics: () => {
      maxWaiting = 0;
    },
    get port(): number {
      return port;
    },
    start: async () => {
      const started = http.createServer((request, response) => {
        const chunks: Buffer[] = [];
        request.on('data', (value: Buffer) => chunks.push(value));
        request.on('end', () => {
          const parsed = requestSchema.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          if (!parsed.success) {
            response.writeHead(400, { 'content-type': 'application/json' });
            response.end(JSON.stringify({ error: { message: parsed.error.message, type: 'invalid_request_error' } }));
            return;
          }
          const body = parsed.data;
          captured.push({
            model: body.model,
            tools: body.tools.map((tool) => tool.function?.name ?? ''),
            system: body.messages.flatMap((message) => (message.role === 'system' ? textsOf(message.content) : [])).join('\n'),
            lastToolResults: textsOf(body.messages.at(-1)?.content),
            history: body.messages.flatMap((message) => textsOf(message.content)),
          });
          const reply = modelReplies.get(body.model)?.shift() ?? replies.shift();
          if (reply && 'error' in reply) {
            response.writeHead(reply.error.status, { 'content-type': 'application/json' });
            response.end(JSON.stringify({ error: { message: reply.error.message, type: 'invalid_request_error' } }));
            return;
          }
          if (reply && 'partialTextThenReset' in reply) {
            const payload = `data: ${JSON.stringify({
              id: 'chatcmpl-fixture',
              object: 'chat.completion.chunk',
              created: Date.now(),
              model: body.model,
              choices: [{ index: 0, delta: { role: 'assistant', content: reply.partialTextThenReset }, finish_reason: null }],
            })}\n\n`;
            response.writeHead(200, { 'content-type': 'text/event-stream' });
            response.write(payload, () => {
              response.socket?.destroy();
            });
            notify();
            return;
          }
          const payload = encodeReply(body.model, reply);
          const write = () => {
            response.writeHead(200, { 'content-type': 'text/event-stream' });
            response.write(payload);
            response.write('data: [DONE]\n\n');
            response.end();
          };
          const shouldHold = api.hold && (api.holdModels === undefined || api.holdModels.size === 0 || api.holdModels.has(body.model));
          if (!shouldHold) {
            write();
            notify();
            return;
          }
          held.push({ model: body.model, write });
          maxWaiting = Math.max(maxWaiting, held.length);
          notify();
        });
      });
      await new Promise<void>((resolve) => started.listen(0, '127.0.0.1', resolve));
      // SAFETY: listen(0) with a host address binds a TCP socket, so address() is an AddressInfo.
      port = (started.address() as AddressInfo).port;
      server = started;
    },
    stop: async () => {
      for (const entry of held.splice(0)) entry.write();
      notify();
      server?.closeAllConnections();
      await new Promise<void>((resolve) => server?.close(() => resolve()));
      server = undefined;
    },
  };
  return api;
}
