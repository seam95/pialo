import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"

import { PROTOCOL_VERSION, WS_METHODS, WS_MAX_FRAME_BYTES } from "@pialo/contracts"
import type { RelayTunnelWebSocket } from "@/lib/relay/tunnel-client"
import { switchRuntimeEndpoint } from "@/lib/runtime-switch"
let refreshAuthTokenImpl: (
  apiBaseUrl?: string | null,
  options?: { signal?: AbortSignal },
) => Promise<string | undefined> = async () => undefined

mock.module("@/lib/runtime-auth", () => ({
  refreshRuntimeUrlAuthToken: (apiBaseUrl?: string | null, options?: { signal?: AbortSignal }) =>
    refreshAuthTokenImpl(apiBaseUrl, options),
  refreshLocalRuntimeUrlAuthToken: async () => undefined,
  setRuntimeAuthEndpoint: () => undefined,
  getRuntimeBearerTokenSync: () => "",
  getRuntimeExtraHeadersSync: () => ({}),
  isRuntimeRelayPending: () => false,
  readInjectedRuntimeApiBaseUrl: () => "",
}))

const { PiWsClient, PiWsError } = await import("./ws-client")

const createSocket = () => {
  const socket = {
    readyState: 0,
    onopen: null as (() => void) | null,
    onmessage: null as ((event: { data: string }) => void) | null,
    onerror: null as (() => void) | null,
    onclose: null as (() => void) | null,
    sent: [] as string[],
    send(data: string | ArrayBuffer | ArrayBufferView) {
      if (typeof data === "string") socket.sent.push(data)
    },
    close() {
      socket.readyState = 3
      socket.onclose?.()
    },
  }
  return socket
}

const welcome = (hostInstanceId = "host-1") => ({
  channel: "server.welcome",
  data: {
    protocolVersion: PROTOCOL_VERSION,
    hostInstanceId,
    hostPlatform: "darwin" as const,
    appVersion: "test",
  },
})

const frames = (socket: ReturnType<typeof createSocket>) => socket.sent.map((raw) => JSON.parse(raw) as Record<string, unknown>)
// SAFETY: the fake socket exposes exactly the surface PiWsClient uses.
const asRelaySocket = (socket: ReturnType<typeof createSocket>) => socket as RelayTunnelWebSocket

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const open = async (client: InstanceType<typeof PiWsClient>, socket: ReturnType<typeof createSocket>, safeReplay = false) => {
  client.connect()
  for (let attempt = 0; attempt < 50 && socket.onopen === null; attempt += 1) await settle()
  socket.readyState = 1
  socket.onopen?.()
  const greeting = welcome()
  socket.onmessage?.({ data: JSON.stringify({ ...greeting, data: { ...greeting.data, ...(safeReplay && { safeReplay: true }) } }) })
}

beforeEach(() => {
  switchRuntimeEndpoint({ apiBaseUrl: "https://runtime.test", runtimeKey: "ws-test" })
})

afterEach(() => {
  refreshAuthTokenImpl = async () => undefined
  switchRuntimeEndpoint({ apiBaseUrl: "https://runtime.test", runtimeKey: "ws-test" })
})

describe("Pi WebSocket client", () => {
  test("answers a request only after the host sends a matching response", async () => {
    const socket = createSocket()
    const client = new PiWsClient({ clientKey: "test-client", webSocket: () => asRelaySocket(socket) })
    await open(client, socket)
    expect(client.getHostInstanceId()).toBe('host-1')

    const pending = client.request(WS_METHODS.modelList, {})
    const sent = frames(socket).find((frame) => frame.method === WS_METHODS.modelList)
    expect(sent).toBeDefined()
    socket.onmessage?.({ data: JSON.stringify({ id: sent?.id, ok: true, result: { models: [] } }) })

    expect(await pending).toEqual({ models: [] })
    expect(frames(socket).some((frame) => Array.isArray(frame.ack))).toBe(true)
  })

  test("rejects a server error with its error code", async () => {
    const socket = createSocket()
    const client = new PiWsClient({ clientKey: "test-client", webSocket: () => asRelaySocket(socket) })
    await open(client, socket)

    const pending = client.request(WS_METHODS.modelList, {})
    const sent = frames(socket).find((frame) => frame.method === WS_METHODS.modelList)
    socket.onmessage?.({
      data: JSON.stringify({ id: sent?.id, ok: false, error: "Unavailable", errorCode: "MODEL_UNAVAILABLE" }),
    })

    const error = await pending.catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(PiWsError)
    expect(error).toMatchObject({ code: "MODEL_UNAVAILABLE" })
  })

  test("queues a request until the welcome frame opens the session", async () => {
    const socket = createSocket()
    const client = new PiWsClient({ clientKey: "test-client", webSocket: () => asRelaySocket(socket) })
    client.connect()
    for (let attempt = 0; attempt < 50 && socket.onopen === null; attempt += 1) await settle()
    const pending = client.request(WS_METHODS.modelList, {})
    expect(frames(socket).some((frame) => frame.method === WS_METHODS.modelList)).toBe(false)

    socket.readyState = 1
    socket.onopen?.()
    socket.onmessage?.({ data: JSON.stringify(welcome()) })
    expect(frames(socket).some((frame) => frame.method === WS_METHODS.modelList)).toBe(true)

    const sent = frames(socket).find((frame) => frame.method === WS_METHODS.modelList)
    socket.onmessage?.({ data: JSON.stringify({ id: sent?.id, ok: true, result: { models: [] } }) })
    expect(await pending).toEqual({ models: [] })
  })

  test("rejects a frame above the transport budget without sending it", async () => {
    const socket = createSocket()
    const client = new PiWsClient({ clientKey: "test-client", webSocket: () => asRelaySocket(socket) })
    await open(client, socket)

    const error = await client.request(WS_METHODS.sessionPrompt, {
      sessionId: "s",
      text: "x".repeat(WS_MAX_FRAME_BYTES),
    }).catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(PiWsError)
    expect(error).toMatchObject({ code: "FRAME_TOO_LARGE" })
    expect(frames(socket).some((frame) => frame.method === WS_METHODS.sessionPrompt)).toBe(false)
  })

  test("surfaces a compatible welcome and a host change", async () => {
    const socket = createSocket()
    const welcomes: string[] = []
    const hosts: Array<string | null> = []
    const client = new PiWsClient({
      clientKey: "test-client",
      webSocket: () => asRelaySocket(socket),
      onWelcome: (value) => welcomes.push(value.hostInstanceId),
      onHostChanged: (_previous, next) => hosts.push(next),
    })
    await open(client, socket)
    expect(welcomes).toEqual(["host-1"])
    expect(hosts).toEqual([])

    socket.onmessage?.({ data: JSON.stringify(welcome("host-2")) })
    expect(hosts).toEqual(["host-2"])
    expect(client.getHostInstanceId()).toBe("host-2")
  })

  test("closing rejects pending and queued requests", async () => {
    const socket = createSocket()
    const client = new PiWsClient({ clientKey: "test-client", webSocket: () => asRelaySocket(socket) })
    client.connect()
    await settle()
    const pending = client.request(WS_METHODS.modelList, {})
    client.close()

    expect(await pending.catch((cause: unknown) => cause)).toMatchObject({ code: "DISCONNECTED" })
  })

  for (const safeReplay of [true, false]) {
    test(`reconnect recovers pending requests only with safeReplay=${safeReplay}`, async () => {
      const first = createSocket()
      const second = createSocket()
      const sockets = [first, second]
      const reconcile: string[] = []
      const client = new PiWsClient({
        webSocket: () => asRelaySocket(sockets.shift()!),
        onReconcile: (reason) => reconcile.push(reason),
      })
      try {
        await open(client, first, safeReplay)
        const pending = client.request(WS_METHODS.modelList, {}).catch((error: unknown) => error)
        const request = frames(first)[0]
        first.close()
        await open(client, second, safeReplay)
        if (safeReplay) {
          expect(frames(second)).toEqual([{ resume: [request.id] }, request])
          second.onmessage?.({ data: JSON.stringify({ id: request.id, ok: true, result: { models: [] } }) })
          expect(await pending).toEqual({ models: [] })
        } else {
          expect(frames(second)).toEqual([])
          expect(await pending).toMatchObject({ code: 'REQUEST_REPLAY_UNRETAINED' })
          expect(reconcile).toContain('REQUEST_REPLAY_UNRETAINED')
        }
      } finally {
        client.close()
      }
    })
  }

  test("forwards a session todos push to its subscribers", async () => {
    const socket = createSocket()
    const pushes: Array<{ channel: string; data: unknown }> = []
    const client = new PiWsClient({
      clientKey: "test-client",
      webSocket: () => asRelaySocket(socket),
      onPush: (push) => {
        pushes.push(push)
      },
    })
    try {
      await open(client, socket)
      socket.onmessage?.({
        data: JSON.stringify({
          channel: "session.todosChanged",
          data: {
            directory: "/repo",
            sessionId: "ses-1",
            revision: 1,
            todos: [{ content: "Ship it", status: "pending", activeForm: "Shipping it" }],
          },
        }),
      })
      expect(pushes.map((entry) => entry.channel)).toEqual(["server.welcome", "session.todosChanged"])
    } finally {
      client.close()
    }
  })

  test("forwards a visualization state push to its subscribers", async () => {
    const socket = createSocket()
    const pushes: Array<{ channel: string; data: unknown }> = []
    const client = new PiWsClient({
      clientKey: "test-client",
      webSocket: () => asRelaySocket(socket),
      onPush: (push) => {
        pushes.push(push)
      },
    })
    try {
      await open(client, socket)
      socket.onmessage?.({
        data: JSON.stringify({
          channel: "visualize.stateChanged",
          data: {
            sessionId: "ses-1",
            entryId: "entry-1",
            refIndex: 0,
            state: { modelContent: { filter: "errors" }, privateContent: null },
            revision: 3,
            updatedAt: 1000,
          },
        }),
      })
      expect(pushes.map((entry) => entry.channel)).toEqual(["server.welcome", "visualize.stateChanged"])
    } finally {
      client.close()
    }
  })

  test("drops a malformed visualization state push", async () => {
    const socket = createSocket()
    const pushes: Array<{ channel: string; data: unknown }> = []
    const client = new PiWsClient({
      clientKey: "test-client",
      webSocket: () => asRelaySocket(socket),
      onPush: (push) => {
        pushes.push(push)
      },
    })
    try {
      await open(client, socket)
      socket.onmessage?.({
        data: JSON.stringify({ channel: "visualize.stateChanged", data: { sessionId: "ses-1" } }),
      })
      expect(pushes.map((entry) => entry.channel)).toEqual(["server.welcome"])
    } finally {
      client.close()
    }
  })

  test("forwards validated host catalog and resource pushes", async () => {
    const socket = createSocket()
    const pushes: Array<{ channel: string; data: unknown }> = []
    const client = new PiWsClient({
      clientKey: "test-client",
      webSocket: () => asRelaySocket(socket),
      onPush: (push) => {
        pushes.push(push)
      },
    })
    try {
      await open(client, socket)
      socket.onmessage?.({
        data: JSON.stringify({
          channel: "mcp.status",
          data: {
            directory: "/repo",
            status: { directory: "/repo", servers: [], projectTrusted: true },
          },
        }),
      })
      socket.onmessage?.({
        data: JSON.stringify({
          channel: "session.resourcesChanged",
          data: {
            sessionId: "ses-1",
            resources: { sessionId: "ses-1", subagents: [], backgroundCommands: [] },
          },
        }),
      })
      socket.onmessage?.({
        data: JSON.stringify({
          channel: "mcp.status",
          data: { directory: "/repo", status: { invalid: true } },
        }),
      })
      socket.onmessage?.({
        data: JSON.stringify({ channel: "catalog.changed", data: { scope: "global", directory: null } }),
      })
      socket.onmessage?.({
        data: JSON.stringify({ channel: "catalog.changed", data: { scope: "global", directory: 7 } }),
      })
      expect(pushes.map((entry) => entry.channel)).toEqual([
        "server.welcome",
        "mcp.status",
        "session.resourcesChanged",
        "catalog.changed",
      ])
    } finally {
      client.close()
    }
  })

  test("aborts a stalled URL auth mint on reconnect and close without opening the stale socket", async () => {
    let calls = 0
    let firstAborted = false
    let thirdAborted = false
    let markFirstStarted!: () => void
    const firstStarted = new Promise<void>((resolve) => { markFirstStarted = resolve })
    let markThirdStarted!: () => void
    const thirdStarted = new Promise<void>((resolve) => { markThirdStarted = resolve })
    const sockets: Array<ReturnType<typeof createSocket>> = []

    refreshAuthTokenImpl = (_base, options) => {
      calls += 1
      if (calls === 1) {
        markFirstStarted()
        return new Promise<string | undefined>((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            firstAborted = true
            reject(new DOMException("Aborted", "AbortError"))
          }, { once: true })
        })
      }
      if (calls === 2) {
        return Promise.resolve("fresh-token")
      }
      markThirdStarted()
      return new Promise<string | undefined>((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => {
          thirdAborted = true
          reject(new DOMException("Aborted", "AbortError"))
        }, { once: true })
      })
    }

    const client = new PiWsClient({
      clientKey: "test-client",
      webSocket: () => {
        const next = createSocket()
        sockets.push(next)
        return asRelaySocket(next)
      },
    })
    try {
      client.connect()
      await firstStarted
      expect(sockets).toHaveLength(0)

      client.reconnect()
      for (let attempt = 0; attempt < 50 && sockets.length === 0; attempt += 1) await settle()
      expect(firstAborted).toBe(true)
      expect(calls).toBe(2)
      expect(sockets).toHaveLength(1)

      client.reconnect()
      await thirdStarted
      expect(calls).toBe(3)
      client.close()
      expect(thirdAborted).toBe(true)
      expect(sockets).toHaveLength(1)
    } finally {
      client.close()
    }
  })
})
