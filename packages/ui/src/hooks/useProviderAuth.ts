import React from "react"

import type { ProviderLoginMethod, ProviderLoginPrompt, ProviderLoginState, ProviderStatus } from "@pialo/contracts"

import { piClient } from "@/lib/pi/client"
import * as hostApi from "@/lib/pi/host-api"

export interface ProviderAuthController {
  providers: ProviderStatus[]
  loading: boolean
  error: string | null
  login: ProviderLoginState | null
  refresh: () => Promise<void>
  start: (provider: string, method: ProviderLoginMethod) => Promise<ProviderLoginState | null>
  reply: (value: string) => Promise<void>
  cancel: () => Promise<void>
  logout: (provider: string) => Promise<void>
  dismiss: () => void
}

const MAX_IGNORED_LOGINS = 32

function rememberIgnoredLogin(ignored: Set<string>, loginId: string): void {
  if (!loginId) return
  ignored.add(loginId)
  if (ignored.size > MAX_IGNORED_LOGINS) {
    const oldest = ignored.values().next().value
    if (oldest !== undefined) ignored.delete(oldest)
  }
}

export function mergeProviderLoginPush(
  current: ProviderLoginState | null,
  incoming: ProviderLoginState,
  expectedProvider: string | null,
  ignoredLoginIds?: ReadonlySet<string>,
): ProviderLoginState | null {
  if (incoming.loginId.startsWith("mcplogin_")) return current
  if (ignoredLoginIds?.has(incoming.loginId)) return current
  if (current !== null && current.loginId === incoming.loginId) return incoming
  if (incoming.status !== "pending") return current
  if (expectedProvider !== null) {
    return incoming.provider === expectedProvider ? incoming : current
  }
  if (current === null || current.status !== "pending" || current.provider === incoming.provider) {
    return incoming
  }
  return current
}

export function reconcileStartedLogin(
  current: ProviderLoginState | null,
  started: ProviderLoginState,
): ProviderLoginState {
  if (current !== null && current.loginId === started.loginId) return current
  return started
}

export function clearRepliedPrompt(
  current: ProviderLoginState | null,
  loginId: string,
  repliedPrompt: ProviderLoginPrompt | undefined,
): ProviderLoginState | null {
  if (!current || current.loginId !== loginId) return current
  if (current.prompt !== repliedPrompt) return current
  return { ...current, prompt: undefined }
}

export function useProviderAuth(): ProviderAuthController {
  const [providers, setProviders] = React.useState<ProviderStatus[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [login, setLogin] = React.useState<ProviderLoginState | null>(null)
  const loginRef = React.useRef<ProviderLoginState | null>(null)
  const expectedProviderRef = React.useRef<string | null>(null)
  const ignoredLoginIdsRef = React.useRef<Set<string>>(new Set())
  const startSeqRef = React.useRef(0)

  const commitLogin = React.useCallback((updater: (current: ProviderLoginState | null) => ProviderLoginState | null) => {
    setLogin((current) => {
      const next = updater(current)
      loginRef.current = next
      return next
    })
  }, [])

  const refresh = React.useCallback(async () => {
    setLoading(true)
    try {
      setProviders(await hostApi.providerStatus(piClient))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void refresh()
    return piClient.subscribePushes((push) => {
      if (push.channel === "provider.changed") {
        const report = push.data as { providers: ProviderStatus[] }
        setProviders(report.providers)
        return
      }
      if (push.channel === "provider.login") {
        const state = push.data as ProviderLoginState
        commitLogin((current) =>
          mergeProviderLoginPush(current, state, expectedProviderRef.current, ignoredLoginIdsRef.current),
        )
      }
    })
  }, [commitLogin, refresh])

  const start = React.useCallback(async (provider: string, method: ProviderLoginMethod) => {
    setError(null)
    const seq = ++startSeqRef.current
    const previous = loginRef.current
    if (previous?.loginId) {
      rememberIgnoredLogin(ignoredLoginIdsRef.current, previous.loginId)
    }
    expectedProviderRef.current = provider
    commitLogin(() => null)
    if (previous && previous.status === "pending" && previous.provider !== provider) {
      void hostApi.providerLoginCancel(piClient, previous.loginId).catch(() => {})
    }
    try {
      const state = await hostApi.providerLoginStart(piClient, provider, method)
      if (seq !== startSeqRef.current) {
        if (state.loginId) rememberIgnoredLogin(ignoredLoginIdsRef.current, state.loginId)
        if (state.status === "pending" && state.loginId) {
          void hostApi.providerLoginCancel(piClient, state.loginId).catch(() => {})
        }
        return null
      }
      let nextState = state
      commitLogin((current) => {
        nextState = reconcileStartedLogin(current, state)
        return nextState
      })
      return nextState
    } catch (cause) {
      if (seq === startSeqRef.current) {
        expectedProviderRef.current = null
        setError(cause instanceof Error ? cause.message : String(cause))
      }
      return null
    }
  }, [commitLogin])

  const reply = React.useCallback(async (value: string) => {
    const active = loginRef.current
    if (!active) return
    const repliedPrompt = active.prompt
    try {
      await hostApi.providerLoginReply(piClient, active.loginId, value)
      commitLogin((current) => clearRepliedPrompt(current, active.loginId, repliedPrompt))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [commitLogin])

  const cancel = React.useCallback(async () => {
    const active = loginRef.current
    if (active?.loginId) {
      rememberIgnoredLogin(ignoredLoginIdsRef.current, active.loginId)
    }
    expectedProviderRef.current = null
    startSeqRef.current += 1
    commitLogin(() => null)
    if (!active) return
    try {
      await hostApi.providerLoginCancel(piClient, active.loginId)
    } catch {
      void 0
    }
  }, [commitLogin])

  const logout = React.useCallback(async (provider: string) => {
    try {
      await hostApi.providerLogout(piClient, provider)
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [refresh])

  const dismiss = React.useCallback(() => {
    const active = loginRef.current
    if (active?.loginId) {
      rememberIgnoredLogin(ignoredLoginIdsRef.current, active.loginId)
    }
    expectedProviderRef.current = null
    commitLogin(() => null)
  }, [commitLogin])

  return { providers, loading, error, login, refresh, start, reply, cancel, logout, dismiss }
}
