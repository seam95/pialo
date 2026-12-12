import {
  McpConnectionClosedError,
  McpError,
  STATELESS_PROTOCOL_VERSION,
  StdioTransport,
  isJsonRpcRequest,
  isJsonRpcResponse,
  type Implementation,
  type InitializeParams,
  type InitializeResult,
  type JsonRpcId,
  type JsonRpcMessage,
  type JsonRpcNotification,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type JsonRpcSuccessResponse,
  type McpTransport,
  type McpTransportSendOptions,
  type ServerCapabilities,
  type Tool,
} from '@earendil-works/pi-mcp';

import { isNumber, isRecord, isString } from '../shared/object-guards.js';
import type { CachedMcpCatalogEntry, McpCatalogCache } from './mcp-catalog-cache.js';

export type LazyStdioLifecycleEvent =
  | { phase: 'sleeping'; tools: readonly string[] }
  | { phase: 'waking' }
  | { phase: 'awake'; tools: readonly string[] }
  | { phase: 'failed'; error: string }
  | { phase: 'closed' };

export type RealStdioTransport = StdioTransport | (McpTransport & { stderr?: string; pid?: number });

export interface LazyStdioTransportOptions {
  serverName: string;
  directory: string;
  configFingerprint: string;
  catalogKey: string;
  isLocalCommand: boolean;
  catalogCache: McpCatalogCache;
  createRealTransport: () => RealStdioTransport;
  idleTimeoutMs?: number;
  wakeTimeoutMs?: number;
  onLifecycle?: (event: LazyStdioLifecycleEvent) => void;
  redactError?: (text: string) => string;
}

type Phase = 'sleeping' | 'waking' | 'awake' | 'closed';
type Handshake = 'client' | 'lazy';
type ToolsPage = { tools: Tool[]; nextCursor?: string | null };
type CancelParams = { requestId: JsonRpcId; reason?: string };

type RealRequest =
  | { kind: 'client'; clientId: JsonRpcId; method: string; cursor: string | undefined; collects: boolean }
  | { kind: 'internal'; settle: (result: JsonRpcSuccessResponse['result']) => void; fail: (error: Error) => void };

const CAPABILITY_SECTIONS = ['experimental', 'logging', 'completions', 'prompts', 'resources', 'tools'] as const;
const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60_000;
const DEFAULT_WAKE_TIMEOUT_MS = 60_000;
const STDERR_TAIL_CHARS = 2_000;
const CONNECTION_CLOSED = { code: -32000, message: 'Connection closed' };

class WakeTimeoutError extends Error {}

const isJsonRpcId = (value: unknown): value is JsonRpcId => isString(value) || isNumber(value);

function isImplementation(value: unknown): value is Implementation {
  return isRecord(value) && isString(value.name) && isString(value.version);
}

function isServerCapabilities(value: unknown): value is ServerCapabilities {
  return isRecord(value) && CAPABILITY_SECTIONS.every((section) => value[section] === undefined || isRecord(value[section]));
}

function isTool(value: unknown): value is Tool {
  return isRecord(value) && isString(value.name) && isRecord(value.inputSchema);
}

function isInitializeResult(value: unknown): value is InitializeResult {
  return isRecord(value)
    && isString(value.protocolVersion)
    && isServerCapabilities(value.capabilities)
    && isImplementation(value.serverInfo)
    && (value.instructions === undefined || isString(value.instructions));
}

function isInitializeParams(value: unknown): value is InitializeParams {
  return isRecord(value)
    && isString(value.protocolVersion)
    && isRecord(value.capabilities)
    && isImplementation(value.clientInfo);
}

function isToolsPage(value: unknown): value is ToolsPage {
  return isRecord(value) && (value.tools === undefined || (Array.isArray(value.tools) && value.tools.every(isTool)))
    && (value.nextCursor === undefined || value.nextCursor === null || isString(value.nextCursor));
}

const toolsOf = (page: ToolsPage): Tool[] => page.tools ?? [];

const nextCursorOf = (page: ToolsPage): string | undefined => (page.nextCursor === undefined || page.nextCursor === null || page.nextCursor === '') ? undefined : page.nextCursor;

export class LazyStdioTransport extends StdioTransport {
  private readonly lazy: LazyStdioTransportOptions;
  private entry: CachedMcpCatalogEntry | null;
  private phase: Phase = 'sleeping';
  private handshake: Handshake = 'lazy';
  private opened = false;
  private real: RealStdioTransport | undefined;
  private realClosing: Promise<void> = Promise.resolve();
  private realDisposers: Array<() => void> = [];
  private waking: Promise<void> | undefined;
  private wakeTimer: ReturnType<typeof setTimeout> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly queued: Array<{ run: () => Promise<void>; signal: AbortSignal | undefined; resolve: () => void; reject: (error: Error) => void }> = [];
  private readonly realRequests = new Map<JsonRpcId, RealRequest>();
  private readonly clientToReal = new Map<JsonRpcId, JsonRpcId>();
  private readonly incoming = new Set<JsonRpcId>();
  private nextRealId = 1;
  private clientInFlight = 0;
  private serverInFlight = 0;
  private initializeParams: InitializeParams | undefined;
  private serverInfo: Implementation | undefined;
  private capabilities: ServerCapabilities | undefined;
  private instructions: string | undefined;
  private protocolVersion: string | undefined;
  private tools: Tool[] | undefined;
  private toolPages: Tool[] = [];
  private toolPageCursor: string | undefined;
  private awaitingToolPage = false;
  private lastStderr = '';
  private handshakeDone = false;
  private startupError: string | undefined;

  constructor(options: LazyStdioTransportOptions) {
    super({ command: 'pialo-lazy-stdio' });
    this.lazy = options;
    const stored = options.catalogCache.get(options.catalogKey, options.isLocalCommand ? 'local' : 'package');
    this.entry = stored !== null && stored.protocolVersion !== STATELESS_PROTOCOL_VERSION ? stored : null;
    if (this.entry) {
      this.protocolVersion = this.entry.protocolVersion;
      this.serverInfo = this.entry.serverInfo;
      this.capabilities = this.entry.capabilities;
      this.instructions = this.entry.instructions;
      this.tools = this.entry.tools;
    }
  }

  override get pid(): number | undefined {
    return this.real?.pid;
  }

  override get stderr(): string {
    return this.real?.stderr ?? this.lastStderr;
  }

  setProtocolVersion(version: string): void {
    this.protocolVersion = version;
  }

  override async start(): Promise<void> {
    if (this.opened) throw new Error('MCP stdio transport already started');
    this.opened = true;
    if (this.phase === 'closed') throw new McpConnectionClosedError();
    if (this.entry) {
      this.emitLifecycle({ phase: 'sleeping', tools: this.toolNames() });
      return;
    }
    await this.wake('client');
  }

  override async send(message: JsonRpcMessage, options?: McpTransportSendOptions): Promise<void> {
    if (this.phase === 'closed') throw new McpConnectionClosedError();
    if (isJsonRpcRequest(message)) return this.sendRequest(message, options?.signal);
    if (isJsonRpcResponse(message)) return this.sendResponse(message);
    return this.sendNotification(message);
  }

  override async close(): Promise<void> {
    if (this.phase === 'closed') return;
    if (this.phase === 'awake' && !this.handshakeDone && this.initializeParams) {
      this.emitLifecycle({ phase: 'failed', error: this.startupError ?? this.withStderr('the handshake never completed', this.stderr) });
    }
    this.phase = 'closed';
    this.clearTimers();
    this.failClientRequests();
    const closing = this.closeReal();
    this.rejectQueued(new McpConnectionClosedError());
    this.emitLifecycle({ phase: 'closed' });
    this.emitClose();
    await closing;
  }

  private isWaking(): boolean {
    return this.phase === 'waking';
  }

  private isClosed(): boolean {
    return this.phase === 'closed';
  }

  private emitLifecycle(event: LazyStdioLifecycleEvent): void {
    this.lazy.onLifecycle?.(event);
  }

  private toolNames(): readonly string[] {
    return (this.tools ?? []).map((tool) => tool.name);
  }

  private redact(text: string): string {
    return this.lazy.redactError ? this.lazy.redactError(text) : text;
  }

  private sameTools(left: readonly Tool[], right: readonly Tool[]): boolean {
    return left.length === right.length && left.every((tool, index) => JSON.stringify(tool) === JSON.stringify(right[index]));
  }

  private async sendRequest(request: JsonRpcRequest, signal: AbortSignal | undefined): Promise<void> {
    if (signal?.aborted) return;
    if (this.phase === 'sleeping' && this.entry) {
      const entry = this.entry;
      if (request.method === 'initialize') {
        if (isInitializeParams(request.params)) this.initializeParams = request.params;
        const result: InitializeResult = { protocolVersion: entry.protocolVersion, capabilities: entry.capabilities, serverInfo: entry.serverInfo };
        if (entry.instructions !== undefined) result.instructions = entry.instructions;
        this.emitMessage({ jsonrpc: '2.0', id: request.id, result });
        return;
      }
      if (request.method === 'ping') {
        this.emitMessage({ jsonrpc: '2.0', id: request.id, result: {} });
        return;
      }
      if (request.method === 'tools/list' && this.capabilities?.tools) {
        this.emitMessage({ jsonrpc: '2.0', id: request.id, result: { tools: entry.tools } });
        return;
      }
    }
    if (request.method === 'initialize' && isInitializeParams(request.params)) this.initializeParams = request.params;
    if (this.phase === 'awake') return this.dispatch(request);
    if (this.phase === 'sleeping') void this.wake('lazy').catch(() => undefined);
    return this.enqueue(() => this.dispatch(request), signal);
  }

  private enqueue(run: () => Promise<void>, signal: AbortSignal | undefined): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.queued.push({ run, signal, resolve, reject });
    });
  }

  private rejectQueued(error: Error): void {
    for (const item of this.queued.splice(0)) item.reject(error);
  }

  private async flush(): Promise<void> {
    for (const item of this.queued.splice(0)) {
      if (item.signal?.aborted) {
        item.resolve();
        continue;
      }
      try {
        await item.run();
        item.resolve();
      } catch (error) {
        item.reject(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  private async dispatch(request: JsonRpcRequest): Promise<void> {
    const real = this.real;
    if (!real) throw new McpConnectionClosedError();
    const realId = this.nextRealId++;
    const cursor = request.method === 'tools/list' && isRecord(request.params) && isString(request.params.cursor) ? request.params.cursor : undefined;
    const listsTools = (pending: RealRequest): boolean => pending.kind === 'client' && pending.method === 'tools/list';
    const collects = request.method === 'tools/list' && (cursor === undefined
      ? ![...this.realRequests.values()].some(listsTools)
      : this.awaitingToolPage && cursor === this.toolPageCursor);
    if (collects && cursor === undefined) this.resetToolPages();
    if (collects && cursor !== undefined) this.awaitingToolPage = false;
    this.clientToReal.set(request.id, realId);
    this.realRequests.set(realId, { kind: 'client', clientId: request.id, method: request.method, cursor, collects });
    this.clientInFlight += 1;
    this.cancelIdle();
    try {
      await real.send({ ...request, id: realId });
    } catch (error) {
      this.releaseReal(realId);
      throw error;
    }
  }

  private internalRequest<Value>(real: RealStdioTransport, method: string, params: InitializeParams | { cursor: string } | undefined, guard: (value: unknown) => value is Value): Promise<Value> {
    return new Promise<Value>((resolve, reject) => {
      const realId = this.nextRealId++;
      this.realRequests.set(realId, {
        kind: 'internal',
        settle: (result) => (guard(result) ? resolve(result) : reject(new Error(`Invalid MCP ${method} result`))),
        fail: reject,
      });
      const message: JsonRpcRequest = { jsonrpc: '2.0', id: realId, method };
      if (params !== undefined) message.params = params;
      real.send(message).catch((error: Error) => {
        this.realRequests.delete(realId);
        reject(error);
      });
    });
  }

  private async sendResponse(response: JsonRpcResponse): Promise<void> {
    if (!this.incoming.delete(response.id)) return;
    this.serverInFlight = Math.max(0, this.serverInFlight - 1);
    if (this.phase === 'awake' && this.real) await this.real.send(response);
    this.scheduleIdle();
  }

  private async sendNotification(notification: JsonRpcNotification): Promise<void> {
    if (notification.method === 'notifications/cancelled') {
      const requestId = isRecord(notification.params) ? notification.params.requestId : undefined;
      if (!isJsonRpcId(requestId)) return;
      const realId = this.clientToReal.get(requestId);
      if (realId === undefined || !this.real || this.phase !== 'awake') return;
      const reason = isRecord(notification.params) && isString(notification.params.reason) ? notification.params.reason : undefined;
      const params: CancelParams = { requestId: realId };
      if (reason !== undefined) params.reason = reason;
      try {
        await this.real.send({ jsonrpc: '2.0', method: notification.method, params });
      } finally {
        this.releaseReal(realId);
      }
      return;
    }
    if (notification.method === 'notifications/initialized' && this.handshake === 'lazy') return;
    if (this.phase === 'awake' && this.real) await this.real.send(notification);
  }

  private releaseReal(realId: JsonRpcId): void {
    const request = this.realRequests.get(realId);
    this.realRequests.delete(realId);
    if (request?.kind !== 'client') return;
    this.clientToReal.delete(request.clientId);
    this.clientInFlight = Math.max(0, this.clientInFlight - 1);
    this.scheduleIdle();
  }

  private failClientRequests(): void {
    for (const [realId, request] of this.realRequests) {
      if (request.kind !== 'client') continue;
      this.realRequests.delete(realId);
      this.clientToReal.delete(request.clientId);
      this.emitMessage({ jsonrpc: '2.0', id: request.clientId, error: CONNECTION_CLOSED });
    }
    this.clientInFlight = 0;
    this.serverInFlight = 0;
    this.incoming.clear();
  }

  private onRealMessage(message: JsonRpcMessage): void {
    if (isJsonRpcResponse(message)) {
      const request = this.realRequests.get(message.id);
      if (!request) return;
      this.releaseReal(message.id);
      if (request.kind === 'internal') {
        if ('error' in message) request.fail(new McpError(message.error.code, message.error.message, message.error.data));
        else request.settle(message.result);
        return;
      }
      if ('error' in message && request.kind === 'client' && request.method === 'initialize') {
        this.startupError = this.withStderr(message.error.message, this.real?.stderr);
      }
      if (!('error' in message) && request.kind === 'client') this.recordClientResult(request.method, request.cursor, request.collects, message);
      this.emitMessage({ ...message, id: request.clientId });
      return;
    }
    if (isJsonRpcRequest(message)) {
      if (this.phase !== 'awake') return;
      this.incoming.add(message.id);
      this.serverInFlight += 1;
      this.cancelIdle();
      this.emitMessage(message);
      return;
    }
    if (this.phase === 'awake') this.emitMessage(message);
  }

  private recordClientResult(method: string, cursor: string | undefined, collects: boolean, response: JsonRpcSuccessResponse): void {
    const { result } = response;
    if (method === 'initialize') {
      if (!isInitializeResult(result) || result.protocolVersion === STATELESS_PROTOCOL_VERSION) return;
      this.handshakeDone = true;
      this.startupError = undefined;
      this.recordInitialize(result);
      if (this.phase === 'awake') this.emitLifecycle({ phase: 'awake', tools: this.toolNames() });
      if (!this.capabilities?.tools) {
        this.tools = [];
        this.persist();
      }
      return;
    }
    if (method === 'server/discover' && isRecord(result) && Array.isArray(result.supportedVersions)) {
      this.handshakeDone = true;
      this.startupError = undefined;
      if (this.phase === 'awake') this.emitLifecycle({ phase: 'awake', tools: this.toolNames() });
    }
    if (method !== 'tools/list' || this.protocolVersion === undefined || !isToolsPage(result)) return;
    if (!collects) return;
    this.toolPages.push(...toolsOf(result));
    const nextCursor = nextCursorOf(result);
    if (nextCursor === undefined) {
      this.tools = this.toolPages;
      this.persist();
      this.resetToolPages();
      return;
    }
    this.toolPageCursor = nextCursor;
    this.awaitingToolPage = true;
  }

  private resetToolPages(): void {
    this.toolPages = [];
    this.toolPageCursor = undefined;
    this.awaitingToolPage = false;
  }

  private recordInitialize(result: InitializeResult): void {
    this.protocolVersion = result.protocolVersion;
    this.serverInfo = result.serverInfo;
    this.capabilities = result.capabilities;
    this.instructions = result.instructions;
  }

  private persist(): void {
    const { protocolVersion, serverInfo, capabilities, tools } = this;
    if (protocolVersion === undefined || protocolVersion === STATELESS_PROTOCOL_VERSION || !serverInfo || !capabilities || tools === undefined) return;
    const now = Date.now();
    const instructions = this.instructions?.trim() || undefined;
    const entry: CachedMcpCatalogEntry = {
      key: this.lazy.catalogKey,
      serverName: this.lazy.serverName,
      directory: this.lazy.directory,
      configFingerprint: this.lazy.configFingerprint,
      protocolVersion,
      serverInfo: { name: serverInfo.name, version: serverInfo.version },
      capabilities,
      tools,
      cachedAt: this.entry?.cachedAt ?? now,
      lastVerifiedAt: now,
      lastUsedAt: now,
    };
    if (instructions !== undefined) entry.instructions = instructions;
    this.entry = entry;
    this.lazy.catalogCache.set(entry);
  }

  private createReal(): RealStdioTransport {
    const real = this.lazy.createRealTransport();
    this.real = real;
    this.realDisposers = [
      real.onMessage((message) => this.onRealMessage(message)),
      real.onError((error) => this.emitError(error)),
      real.onClose(() => this.onRealClose(real)),
    ];
    return real;
  }

  private closeReal(): Promise<void> {
    this.cancelIdle();
    const real = this.real;
    this.real = undefined;
    if (real?.stderr) this.lastStderr = real.stderr;
    for (const dispose of this.realDisposers.splice(0)) dispose();
    this.clientToReal.clear();
    this.incoming.clear();
    this.clientInFlight = 0;
    this.serverInFlight = 0;
    for (const [realId, request] of this.realRequests) {
      this.realRequests.delete(realId);
      if (request.kind === 'internal') request.fail(new McpConnectionClosedError());
    }
    this.resetToolPages();
    if (!real) return this.realClosing;
    this.realClosing = real.close().catch(() => undefined);
    return this.realClosing;
  }

  private onRealClose(real: RealStdioTransport): void {
    if (this.real !== real) return;
    const text = this.withStderr('Connection closed', real.stderr);
    this.failClientRequests();
    void this.closeReal();
    this.rejectQueued(new McpConnectionClosedError());
    this.clearTimers();
    if (this.phase === 'closed' || this.phase === 'waking') return;
    this.emitLifecycle({ phase: 'failed', error: text });
    this.settleAfterFailure();
  }

  private withStderr(text: string, stderr: string | undefined): string {
    const tail = (stderr ?? '').trim().slice(-STDERR_TAIL_CHARS);
    return tail ? this.redact(`${text}\n${tail}`) : this.redact(text);
  }

  private dropCache(): void {
    if (!this.entry) return;
    this.lazy.catalogCache.delete(this.lazy.catalogKey);
    this.entry = null;
  }

  private settleAfterFailure(): void {
    this.phase = this.entry ? 'sleeping' : 'closed';
    this.emitLifecycle(this.phase === 'closed' ? { phase: 'closed' } : { phase: 'sleeping', tools: this.toolNames() });
    if (this.phase === 'closed') this.emitClose();
  }

  private async failWake(cause: unknown, neverStarted: boolean): Promise<void> {
    const text = cause instanceof WakeTimeoutError
      ? this.withStderr(cause.message, this.stderr)
      : this.withStderr(`MCP server "${this.lazy.serverName}" did not start: ${cause instanceof Error ? cause.message : String(cause)}`, this.stderr);
    if (this.handshake === 'lazy' && !neverStarted) this.dropCache();
    this.failClientRequests();
    await this.closeReal();
    this.rejectQueued(new Error(text));
    if (this.phase === 'closed') return;
    this.emitLifecycle({ phase: 'failed', error: text });
    this.settleAfterFailure();
  }

  private wake(handshake: Handshake): Promise<void> {
    if (this.waking) return this.waking;
    if (this.phase === 'closed') return Promise.reject(new McpConnectionClosedError());
    this.phase = 'waking';
    this.handshake = handshake;
    this.emitLifecycle({ phase: 'waking' });
    const run = (async () => {
      await this.realClosing;
      if (this.phase === 'closed') return;
      let real: RealStdioTransport | undefined;
      try {
        real = this.createReal();
        const started = real;
        await this.withinWake(async () => {
          await started.start();
          if (handshake === 'lazy' && !this.isClosed()) await this.lazyHandshake(started);
        });
      } catch (error) {
        await this.failWake(error, real === undefined);
        throw error;
      }
      if (!this.isWaking() || !real) return;
      this.phase = 'awake';
      this.emitLifecycle(this.handshakeDone ? { phase: 'awake', tools: this.toolNames() } : { phase: 'waking' });
      await this.flush();
      this.scheduleIdle();
    })();
    this.waking = run.finally(() => {
      this.waking = undefined;
    });
    return this.waking;
  }

  private async withinWake(task: () => Promise<void>): Promise<void> {
    const timeoutMs = this.lazy.wakeTimeoutMs ?? DEFAULT_WAKE_TIMEOUT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new WakeTimeoutError(`MCP server "${this.lazy.serverName}" did not start within ${timeoutMs}ms`)), timeoutMs);
      timer.unref?.();
    });
    this.wakeTimer = timer;
    const running = task();
    running.catch(() => undefined);
    try {
      await Promise.race([running, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
      this.wakeTimer = undefined;
    }
  }

  private async lazyHandshake(real: RealStdioTransport): Promise<void> {
    const params = this.initializeParams;
    if (!params) throw new Error('the client never sent initialize');
    const result = await this.internalRequest(real, 'initialize', params, isInitializeResult);
    if (result.protocolVersion === STATELESS_PROTOCOL_VERSION) throw new Error('the server now speaks the stateless protocol');
    this.handshakeDone = true;
    this.recordInitialize(result);
    await real.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    if (!this.capabilities?.tools) {
      this.tools = [];
      this.persist();
      return;
    }
    const previous = this.tools ?? [];
    const listed = await this.listRealTools(real);
    this.tools = listed;
    this.persist();
    if (!this.sameTools(listed, previous)) this.emitMessage({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
  }

  private async listRealTools(real: RealStdioTransport): Promise<Tool[]> {
    const tools: Tool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 1000; page++) {
      const result = await this.internalRequest(real, 'tools/list', cursor === undefined ? undefined : { cursor }, isToolsPage);
      tools.push(...toolsOf(result));
      const nextCursor = nextCursorOf(result);
      if (nextCursor === undefined) return tools;
      cursor = nextCursor;
    }
    throw new Error(`MCP server "${this.lazy.serverName}" exceeded 1000 tools/list pages`);
  }

  private canSleep(): boolean {
    return this.handshakeDone && this.protocolVersion !== STATELESS_PROTOCOL_VERSION;
  }

  private scheduleIdle(): void {
    if (this.phase !== 'awake' || !this.canSleep() || this.idleTimer || this.clientInFlight > 0 || this.serverInFlight > 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      void this.sleep();
    }, this.lazy.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS);
    this.idleTimer.unref?.();
  }

  private cancelIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
  }

  private clearTimers(): void {
    this.cancelIdle();
    if (this.wakeTimer) clearTimeout(this.wakeTimer);
    this.wakeTimer = undefined;
  }

  private async sleep(): Promise<void> {
    if (this.phase !== 'awake' || !this.canSleep() || this.clientInFlight > 0 || this.serverInFlight > 0) return;
    this.phase = 'sleeping';
    if (this.tools !== undefined) this.persist();
    this.emitLifecycle({ phase: 'sleeping', tools: this.toolNames() });
    await this.closeReal();
  }
}
