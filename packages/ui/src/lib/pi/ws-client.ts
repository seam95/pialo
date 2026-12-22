import type {
  ServerWelcome,
  WsMethodName,
  WsParams,
  WsPush,
  WsResult,
} from "@pialo/contracts"
import {
  PI_WS_ROUTE,
  PROTOCOL_VERSION,
  WS_MAX_FRAME_BYTES,
} from "@pialo/contracts"

import { getRuntimeUrlResolver } from "@/lib/runtime-url"
import { refreshRuntimeUrlAuthToken } from "@/lib/runtime-auth"
import type { RelayTunnelWebSocket } from "@/lib/relay/tunnel-client"
import { openRuntimeWebSocket } from "@/lib/relay/runtime-socket"
import { createPiBackoff, systemPiClock } from "@/lib/timing/pi-timers"
import {
  parseExtUiRequest,
  parseMethodResult,
  parseProviderLoginState,
  parseProviderStatusReport,
  parseServerFrame,
  parseSessionEvent,
  parseSessionStateRecord,
  parseSessionSummary,
  parseWelcome,
} from "./ws-schemas"

const MAX_PENDING_FRAMES = 64
const MAX_PENDING_BYTES = 16 * 1024 * 1024
const REQUEST_TIMEOUT_MS = 60_000
const CLIENT_KEY_PATTERN = /^[A-Za-z0-9._-]{1,128}$/

export type PiConnectionStatus = "idle" | "connecting" | "open" | "closed"

export class PiWsError extends Error {
  readonly code: string | undefined
  readonly method: WsMethodName

  constructor(method: WsMethodName, message: string, code?: string) {
    super(message)
    this.name = "PiWsError"
    this.method = method
    this.code = code
  }
}

export interface PiWsClientOptions {
  clientKey?: string
  onPush?: (push: WsPush) => void
  onWelcome?: (welcome: ServerWelcome, changed: boolean) => void
  onStatus?: (status: PiConnectionStatus) => void
  onHostChanged?: (previous: string | null, next: string) => void
  onReconcile?: (reason: string) => void
  webSocket?: (url: string) => RelayTunnelWebSocket
}

interface PendingRequest {
  id: string
  method: WsMethodName
  params: unknown
  bytes: number
  timer: unknown
  resolve: (value: unknown) => void
  reject: (error: PiWsError) => void
}

const encoder = new TextEncoder()

const frameBytes = (frame: string): number => encoder.encode(frame).byteLength

const createClientKey = (): string => {
  const cryptoApi = globalThis.crypto
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
    return `web-${cryptoApi.randomUUID()}`
  }
  return `web-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
}

export class PiWsClient {
  private readonly options: PiWsClientOptions
  private readonly clientKey: string
  private readonly backoff = createPiBackoff()
  private socket: RelayTunnelWebSocket | null = null
  private welcome: ServerWelcome | null = null
  private status: PiConnectionStatus = "idle"
  private closed = false
  private opening = false
  private openAttempt = 0
  private openAbort: AbortController | null = null
  private reconnectHandle: unknown = null
  private pending = new Map<string, PendingRequest>()
  private unsent: PendingRequest[] = []
  private pendingBytes = 0
  private generation = 0

  constructor(options: PiWsClientOptions = {}) {
    this.options = options
    const requested = options.clientKey ?? ""
    this.clientKey = CLIENT_KEY_PATTERN.test(requested) ? requested : createClientKey()
  }

  getClientKey(): string {
    return this.clientKey
  }

  getWelcome(): ServerWelcome | null {
    return this.status === "open" ? this.welcome : null
  }

  getHostInstanceId(): string | null {
    return this.welcome?.hostInstanceId ?? null
  }

  getGeneration(): number {
    return this.generation
  }

  getStatus(): PiConnectionStatus {
    return this.status
  }

  connect(): void {
    if (this.closed || this.socket || this.opening) return
    systemPiClock.clearTimeout(this.reconnectHandle)
    this.reconnectHandle = null
    const attempt = ++this.openAttempt
    this.opening = true
    void this.open(attempt)
      .catch(() => {
        if (this.openAttempt === attempt) this.disconnect("error")
      })
      .finally(() => {
        if (this.openAttempt === attempt) this.opening = false
      })
  }

  private abortOpen(): void {
    const controller = this.openAbort
    this.openAbort = null
    if (controller) controller.abort()
  }

  private async open(attempt: number): Promise<void> {
    if (this.closed || this.openAttempt !== attempt) return
    this.setStatus("connecting")
    const controller = new AbortController()
    this.openAbort = controller
    try {
      await refreshRuntimeUrlAuthToken(undefined, { signal: controller.signal })
    } catch {
      void 0
    } finally {
      if (this.openAbort === controller) this.openAbort = null
    }
    if (this.closed || controller.signal.aborted || this.openAttempt !== attempt) return
    const url = getRuntimeUrlResolver().websocket(PI_WS_ROUTE, {
      client: this.clientKey,
      protocol: String(PROTOCOL_VERSION),
    })
    const socket = this.options.webSocket
      ? this.options.webSocket(url)
      : openRuntimeWebSocket(url)
    this.socket = socket
    socket.onmessage = (event) => {
      if (this.socket !== socket) return
      const raw = typeof event.data === "string" ? event.data : ""
      if (!raw) return
      this.handleFrame(raw)
    }
    socket.onerror = () => {
      if (this.socket !== socket) return
      this.disconnect("error")
    }
    socket.onclose = () => {
      if (this.socket !== socket) return
      this.disconnect("closed")
    }
  }

  private setStatus(status: PiConnectionStatus): void {
    if (this.status === status) return
    this.status = status
    this.options.onStatus?.(status)
  }

  private handleFrame(raw: string): void {
    const frame = parseServerFrame(raw)
    if (!frame) return
    if (frame.kind === "response") {
      this.settleResponse(frame.response)
      return
    }
    const push = frame.push
    switch (push.channel) {
      case "server.welcome": {
        const welcome = parseWelcome(push.data)
        if (welcome) this.acceptWelcome(welcome)
        return
      }
      case "pi.event": {
        const event = parseSessionEvent(push.data)
        if (event) this.options.onPush?.(push)
        return
      }
      case "session.state": {
        if (parseSessionStateRecord(push.data)) this.options.onPush?.(push)
        return
      }
      case "session.created": {
        if (parseSessionSummary(push.data)) this.options.onPush?.(push)
        return
      }
      case "session.deleted":
      case "session.metadataChanged":
      case "session.lineageChanged": {
        this.options.onPush?.(push)
        return
      }
      case "provider.login": {
        if (parseProviderLoginState(push.data)) this.options.onPush?.(push)
        return
      }
      case "provider.changed": {
        if (parseProviderStatusReport(push.data)) this.options.onPush?.(push)
        return
      }
      case "pi.extensionUi": {
        if (parseExtUiRequest(push.data)) this.options.onPush?.(push)
        return
      }
      case "host.defaultsChanged":
      case "host.piSettingsChanged":
      case "mcp.status":
      case "catalog.changed":
      case "session.resourcesChanged":
      case "session.todosChanged":
      case "session.planChanged":
      case "visualize.stateChanged":
      case "session.waitsChanged":
      case "subsession.proposalsChanged":
      case "subsession.queuedNotesChanged": {
        this.options.onPush?.(push)
        return
      }
      default:
        return
    }
  }

  private acceptWelcome(welcome: ServerWelcome): void {
    const previous = this.welcome
    const changed = previous !== null && previous.hostInstanceId !== welcome.hostInstanceId
    const compatible = welcome.protocolVersion === PROTOCOL_VERSION
    this.welcome = welcome
    this.generation += 1
    if (changed || !compatible) {
      for (const request of this.pending.values()) {
        this.clearTimer(request)
        request.reject(
          new PiWsError(
            request.method,
            changed
              ? "The host changed while the request was pending."
              : "The host speaks an incompatible Pi protocol.",
            "HOST_CHANGED",
          ),
        )
      }
      this.pending.clear()
      this.pendingBytes = this.unsent.reduce((bytes, request) => bytes + request.bytes, 0)
      this.options.onHostChanged?.(previous?.hostInstanceId ?? null, welcome.hostInstanceId)
    } else if (previous !== null) {
      this.resumePending(welcome.safeReplay === true)
    }
    this.options.onWelcome?.(welcome, changed)
    if (!compatible) return
    this.setStatus("open")
    this.backoff.noteConnected()
    this.flushUnsent()
    this.options.onPush?.({ channel: "server.welcome", data: welcome })
  }

  private resumePending(safeReplay: boolean): void {
    const ids = [...this.pending.keys()]
    if (ids.length === 0) return
    if (!safeReplay) {
      for (const request of this.pending.values()) {
        this.clearTimer(request)
        request.reject(new PiWsError(request.method, "The previous request result could not be recovered.", "REQUEST_REPLAY_UNRETAINED"))
        this.pendingBytes -= request.bytes
      }
      this.pending.clear()
      this.options.onReconcile?.("REQUEST_REPLAY_UNRETAINED")
      return
    }
    if (!this.send({ resume: ids })) return
    for (const request of this.pending.values()) {
      this.send({
        id: request.id,
        method: request.method,
        params: request.params,
      })
    }
  }

  private settleResponse(response: { id: string; ok: boolean; result?: unknown; error?: string; errorCode?: string }): void {
    const request = this.pending.get(response.id)
    if (!request) return
    this.pending.delete(response.id)
    this.pendingBytes -= request.bytes
    this.clearTimer(request)
    this.send({ ack: [response.id] })
    if (!response.ok) {
      const error = new PiWsError(
        request.method,
        response.error ?? "The Pi host rejected the request.",
        response.errorCode,
      )
      if (response.errorCode === "REQUEST_REPLAY_UNRETAINED") {
        this.options.onReconcile?.("REQUEST_REPLAY_UNRETAINED")
      }
      request.reject(error)
      return
    }
    try {
      request.resolve(parseMethodResult(request.method, response.result))
    } catch (cause) {
      request.reject(
        new PiWsError(
          request.method,
          cause instanceof Error ? cause.message : "The Pi host returned an unexpected result.",
          "INVALID_RESULT",
        ),
      )
    }
  }

  private send(frame: unknown): boolean {
    if (!this.socket || this.socket.readyState !== 1) return false
    const raw = JSON.stringify(frame)
    if (frameBytes(raw) > WS_MAX_FRAME_BYTES) return false
    try {
      this.socket.send(raw)
      return true
    } catch {
      return false
    }
  }

  private flushUnsent(): void {
    if (!this.socket || this.socket.readyState !== 1) return
    while (this.unsent.length > 0) {
      const request = this.unsent[0]
      if (!this.send({ id: request.id, method: request.method, params: request.params })) break
      this.unsent.shift()
      this.pending.set(request.id, request)
    }
    if (this.unsent.length > 0) {
      this.options.onReconcile?.("SEND_FAILED")
    }
  }

  private clearTimer(request: PendingRequest): void {
    systemPiClock.clearTimeout(request.timer)
    request.timer = null
  }

  request<Method extends WsMethodName>(
    method: Method,
    params: WsParams<Method>,
    options?: { requiresOpen?: boolean },
  ): Promise<WsResult<Method>> {
    const id = createClientId()
    const raw = JSON.stringify({ id, method, params })
    const bytes = frameBytes(raw)
    if (bytes > WS_MAX_FRAME_BYTES) {
      return Promise.reject(new PiWsError(method, "The request is larger than one frame.", "FRAME_TOO_LARGE"))
    }
    if (this.closed) {
      return Promise.reject(new PiWsError(method, "The Pi connection is closed.", "DISCONNECTED"))
    }
    return new Promise<WsResult<Method>>((resolve, reject) => {
      const request: PendingRequest = {
        id,
        method,
        params,
        bytes,
        timer: null,
        resolve: (value) => resolve(value as WsResult<Method>),
        reject,
      }
      request.timer = systemPiClock.setTimeout(() => {
        this.pending.delete(id)
        this.pendingBytes -= bytes
        this.unsent = this.unsent.filter((candidate) => candidate.id !== id)
        reject(new PiWsError(method, "The Pi host did not answer in time.", "TIMEOUT"))
        this.options.onReconcile?.("TIMEOUT")
      }, REQUEST_TIMEOUT_MS)
      if (this.unsent.length + this.pending.size >= MAX_PENDING_FRAMES || this.pendingBytes + bytes > MAX_PENDING_BYTES) {
        this.clearTimer(request)
        reject(new PiWsError(method, "Too many requests are waiting for the host.", "QUEUE_OVERFLOW"))
        return
      }
      if (this.socket?.readyState === 1 && this.status === "open") {
        this.pending.set(id, request)
        this.pendingBytes += bytes
        if (!this.send({ id, method, params })) {
          this.pending.delete(id)
          this.unsent.push(request)
        }
        return
      }
      if (options?.requiresOpen === true) {
        this.clearTimer(request)
        reject(new PiWsError(method, "The Pi connection is not open.", "DISCONNECTED"))
        return
      }
      this.unsent.push(request)
      this.pendingBytes += bytes
      this.connect()
    })
  }

  private disconnect(reason: "error" | "closed"): void {
    this.closeSocket()
    this.setStatus(reason === "error" ? "connecting" : "closed")
    if (this.closed) return
    const delay = this.backoff.nextDelay()
    this.reconnectHandle = systemPiClock.setTimeout(() => {
      this.reconnectHandle = null
      this.connect()
    }, delay)
  }

  reconnect(): void {
    this.abortOpen()
    this.openAttempt += 1
    this.opening = false
    this.closeSocket()
    this.setStatus("connecting")
    this.connect()
  }

  close(): void {
    this.closed = true
    this.abortOpen()
    this.openAttempt += 1
    this.opening = false
    if (this.reconnectHandle !== null) {
      systemPiClock.clearTimeout(this.reconnectHandle)
      this.reconnectHandle = null
    }
    for (const request of [...this.pending.values(), ...this.unsent]) {
      this.clearTimer(request)
      request.reject(new PiWsError(request.method, "The Pi connection is closed.", "DISCONNECTED"))
    }
    this.pending.clear()
    this.unsent = []
    this.pendingBytes = 0
    this.closeSocket()
    this.setStatus("closed")
  }

  private closeSocket(): void {
    const socket = this.socket
    this.socket = null
    if (socket) {
      try {
        socket.close(1000, "client closed")
      } catch {
        void 0
      }
    }
  }
}

const createClientId = (): string => {
  const cryptoApi = globalThis.crypto
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID()
  return `req-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`
}
