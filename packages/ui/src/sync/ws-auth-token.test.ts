import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { clearRuntimeAuthCredentialProvider, clearRuntimeUrlAuthToken } from "@/lib/runtime-auth"
import { acquireEventStreamWsAuthToken } from "./ws-auth-token"

const previousFetch = globalThis.fetch

const stubFetch = (
  impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
): typeof fetch => Object.assign(impl, { preconnect: async () => {} })

beforeEach(() => {
  clearRuntimeAuthCredentialProvider()
  clearRuntimeUrlAuthToken()
})

afterEach(() => {
  clearRuntimeAuthCredentialProvider()
  clearRuntimeUrlAuthToken()
  globalThis.fetch = previousFetch
})

describe("acquireEventStreamWsAuthToken", () => {
  test("wraps auth failures with status and WS_FALLBACK without mutating the shared error", async () => {
    const sharedFailure = Object.assign(new Error("mint rejected"), { status: 503 })
    globalThis.fetch = stubFetch(() => Promise.reject(sharedFailure))

    let fallbackTriggered = false
    const caught = await acquireEventStreamWsAuthToken({
      signal: new AbortController().signal,
      shouldFallbackToSse: () => true,
      onFallbackToSse: () => { fallbackTriggered = true },
      extractStatus: (error) => (error as Error & { status?: number }).status,
    }).then(() => null, (error) => error)

    expect(fallbackTriggered).toBe(true)
    expect(caught).toBeInstanceOf(Error)
    expect(caught).not.toBe(sharedFailure)
    expect(caught).toMatchObject({
      message: "mint rejected",
      status: 503,
      code: "WS_FALLBACK",
      reason: "ws_auth_token_unavailable",
      cause: sharedFailure,
    })
    expect("code" in sharedFailure).toBe(false)
    expect("reason" in sharedFailure).toBe(false)
  })

  test("cancels cleanly with AbortError without triggering SSE fallback", async () => {
    let fetchAborted = false
    let markStarted!: () => void
    const started = new Promise<void>((resolve) => { markStarted = resolve })
    globalThis.fetch = stubFetch((_input, init) => {
      markStarted()
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          fetchAborted = true
          reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError"))
        }, { once: true })
      })
    })

    const controller = new AbortController()
    let fallbackTriggered = false
    const pending = acquireEventStreamWsAuthToken({
      signal: controller.signal,
      shouldFallbackToSse: () => true,
      onFallbackToSse: () => { fallbackTriggered = true },
      extractStatus: () => undefined,
    }).then(() => null, (error) => error)

    await started
    controller.abort()
    const error = await pending

    expect(fetchAborted).toBe(true)
    expect(fallbackTriggered).toBe(false)
    expect(error).toBeInstanceOf(DOMException)
    expect((error as DOMException).name).toBe("AbortError")
  })
})
