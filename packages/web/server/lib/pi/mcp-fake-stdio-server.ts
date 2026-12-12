import { isJsonRpcRequest, type JsonRpcId, type JsonRpcMessage, type JsonRpcRequest, type JsonRpcSuccessResponse, type McpTransport, type Tool } from '@earendil-works/pi-mcp';

import { isRecord, isString } from '../shared/object-guards.js';

export const ECHO_TOOL: Tool = { name: 'echo', inputSchema: { type: 'object', properties: { n: { type: 'number' } } } };
export const EXTRA_TOOL: Tool = { name: 'extra', inputSchema: { type: 'object' } };

export type McpScript = (message: JsonRpcMessage, server: FakeMcpServer) => void;
type ToolPage = { tools: Tool[]; nextCursor?: string };

export class FakeMcpServer implements McpTransport {
  readonly sent: JsonRpcMessage[] = [];
  stderr = '';
  closed = false;
  private readonly messageListeners = new Set<(message: JsonRpcMessage) => void>();
  private readonly errorListeners = new Set<(error: Error) => void>();
  private readonly closeListeners = new Set<() => void>();
  private closeEmitted = false;
  private readonly script: McpScript;

  constructor(script: McpScript) {
    this.script = script;
  }

  start = async (): Promise<void> => {};
  send = async (message: JsonRpcMessage): Promise<void> => {
    this.sent.push(message);
    this.script(message, this);
  };
  close = async (): Promise<void> => {
    this.closed = true;
    this.emitClose();
  };
  onMessage(listener: (message: JsonRpcMessage) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }
  onError(listener: (error: Error) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }
  onClose(listener: () => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }
  receive(message: JsonRpcMessage): void {
    for (const listener of this.messageListeners) listener(message);
  }
  emitClose(): void {
    if (this.closeEmitted) return;
    this.closeEmitted = true;
    for (const listener of this.closeListeners) listener();
  }
}

export const requestsOf = (server: FakeMcpServer, method: string): JsonRpcRequest[] => (
  server.sent.filter(isJsonRpcRequest).filter((message) => message.method === method)
);

export function reply(server: FakeMcpServer, id: JsonRpcId, result: JsonRpcSuccessResponse['result']): void {
  server.receive({ jsonrpc: '2.0', id, result });
}

export function errorReply(server: FakeMcpServer, id: JsonRpcId, code: number, message: string): void {
  server.receive({ jsonrpc: '2.0', id, error: { code, message } });
}

export const initializeResult = () => ({
  protocolVersion: '2025-11-25',
  capabilities: { tools: {} },
  serverInfo: { name: 'echo', version: '1.0.0' },
  instructions: 'Echoes its input.',
});

export function standardServerScript(options: { pages?: Tool[][]; hangInitialize?: boolean; slowCall?: boolean } = {}): McpScript {
  return (message, server) => {
    if (!isJsonRpcRequest(message)) return;
    if (message.method === 'initialize') {
      if (options.hangInitialize) return;
      reply(server, message.id, initializeResult());
      return;
    }
    if (message.method === 'tools/list') {
      const pages = options.pages ?? [[ECHO_TOOL]];
      const cursor = isRecord(message.params) && isString(message.params.cursor) ? Number(message.params.cursor) : 0;
      const page = pages[cursor];
      if (page === undefined) {
        errorReply(server, message.id, -32602, 'bad cursor');
        return;
      }
      const result: ToolPage = { tools: page };
      if (cursor + 1 < pages.length) result.nextCursor = String(cursor + 1);
      reply(server, message.id, result);
      return;
    }
    if (message.method === 'tools/call') {
      if (options.slowCall) return;
      const params = isRecord(message.params) ? message.params : {};
      const args = isRecord(params.arguments) ? params.arguments : {};
      reply(server, message.id, { content: [{ type: 'text', text: `n=${String(args.n)}` }], isError: false });
      return;
    }
    if (message.method === 'ping') reply(server, message.id, {});
  };
}

export function statelessServerScript(message: JsonRpcMessage, server: FakeMcpServer): void {
  if (!isJsonRpcRequest(message)) return;
  if (message.method === 'initialize') {
    errorReply(server, message.id, -32600, 'stateless only');
    return;
  }
  if (message.method === 'server/discover') {
    reply(server, message.id, {
      supportedVersions: ['2026-07-28'],
      capabilities: { tools: {} },
      serverInfo: { name: 'stateless', version: '0.0.1' },
    });
    return;
  }
  if (message.method === 'tools/list') reply(server, message.id, { tools: [ECHO_TOOL] });
}
