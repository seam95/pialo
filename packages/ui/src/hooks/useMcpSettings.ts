import React from 'react'
import type {
  CatalogChangedPush,
  McpMutationResult,
  McpScope,
  McpScopeConfigResult,
  McpServerLogResult,
  McpStatusSnapshot,
  ProviderLoginState,
  WireJson,
} from '@pialo/contracts'

import { piClient } from '@/lib/pi/client'
import * as hostApi from '@/lib/pi/host-api'
import { captureRuntimeInstance, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch'
import { useSettingsDataCache } from '@/lib/settings/settingsDataCache'
import { useMcpSwitchModeStore } from '@/stores/useMcpSwitchModeStore'

export interface McpSettingsController {
  status: McpStatusSnapshot | null
  loading: boolean
  error: string | null
  login: ProviderLoginState | null
  refresh: () => Promise<void>
  setEnabled: (name: string, enabled: boolean) => Promise<void>
  revoke: (name: string) => Promise<void>
  signIn: (name: string) => Promise<void>
  signOut: (name: string) => Promise<void>
  reload: () => Promise<void>
  getConfig: (scope: McpScope) => Promise<McpScopeConfigResult>
  saveServer: (input: {
    scope: McpScope
    name: string
    config: WireJson
    expectedFingerprint?: string
    mode?: 'create' | 'update'
  }) => Promise<McpMutationResult>
  removeServer: (scope: McpScope, name: string, expectedFingerprint?: string) => Promise<McpMutationResult>
  readLog: (name: string) => Promise<McpServerLogResult>
  replyLogin: (value: string) => Promise<void>
  cancelLogin: () => Promise<void>
  dismissLogin: () => void
}

interface ListedMcpStatus {
  directory: string | null
  status: McpStatusSnapshot
}

interface DirectoryError {
  directory: string | null
  message: string
}

const errorMessage = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

export function useMcpSettings(directory: string | null): McpSettingsController {
  const cache = useSettingsDataCache()
  const cacheKey = `mcp:${directory ?? ''}`
  const [listed, setListed] = React.useState<ListedMcpStatus | null>(() => {
    const cached = cache?.get<McpStatusSnapshot>(cacheKey)
    return cached ? { directory, status: cached } : null
  })
  const [settled, setSettled] = React.useState<{ set: boolean; directory: string | null }>({
    set: false,
    directory,
  })
  const [loading, setLoading] = React.useState(false)
  const [errorState, setErrorState] = React.useState<DirectoryError | null>(null)
  const [login, setLogin] = React.useState<ProviderLoginState | null>(null)
  const requestSeq = React.useRef(0)

  const status = listed !== null && listed.directory === directory
    ? listed.status
    : (cache?.get<McpStatusSnapshot>(cacheKey) ?? null)
  const isSettled = settled.set && settled.directory === directory
  const effectiveLoading = loading || (status === null && !isSettled)
  const error = errorState !== null && errorState.directory === directory ? errorState.message : null

  const apply = React.useCallback((next: McpStatusSnapshot) => {
    cache?.set(cacheKey, next)
    setListed({ directory, status: next })
    setErrorState(null)
    setSettled({ set: true, directory })
  }, [cache, cacheKey, directory])

  const fetchStatus = React.useCallback(async (options?: { silent?: boolean }) => {
    const seq = ++requestSeq.current
    const isCurrent = captureRuntimeInstance()
    if (!options?.silent) setLoading(true)
    try {
      const next = await piClient.mcpStatus(directory)
      if (seq !== requestSeq.current || !isCurrent()) return
      apply(next)
    } catch (cause) {
      if (seq !== requestSeq.current || !isCurrent()) return
      setErrorState({ directory, message: errorMessage(cause) })
      setSettled({ set: true, directory })
    } finally {
      if (seq === requestSeq.current && isCurrent()) setLoading(false)
    }
  }, [apply, directory])

  const refresh = React.useCallback(() => fetchStatus(), [fetchStatus])

  const latestFetch = React.useRef(fetchStatus)
  React.useEffect(() => {
    latestFetch.current = fetchStatus
    const hasCached = cache?.get<McpStatusSnapshot>(cacheKey) !== undefined
    void fetchStatus({ silent: hasCached })
  }, [cache, cacheKey, fetchStatus])

  React.useEffect(() => subscribeRuntimeEndpointChanged(() => {
    requestSeq.current += 1
    setListed(null)
    setSettled({ set: false, directory: null })
    setErrorState(null)
    setLogin(null)
    setLoading(false)
    void latestFetch.current({ silent: false })
  }), [])

  React.useEffect(() => piClient.subscribePushes((push) => {
    if (push.channel === 'mcp.status') {
      // SAFETY: The host sends this shape on mcp.status; ws-schemas parses it before delivery.
      const payload = push.data as { directory: string | null; status: McpStatusSnapshot }
      if (payload.directory !== directory) return
      apply(payload.status)
      return
    }
    if (push.channel === 'catalog.changed') {
      // SAFETY: The host sends CatalogChangedPush on catalog.changed; ws-schemas parses it before delivery.
      const payload = push.data as CatalogChangedPush
      if (payload.scope === 'global' || (directory !== null && payload.directory === directory)) void refresh()
      return
    }
    if (push.channel === 'provider.login') {
      // SAFETY: The host sends a ProviderLoginState on provider.login.
      const state = push.data as ProviderLoginState
      if (!state.loginId?.startsWith('mcplogin_')) return
      setLogin(state)
      if (state.status === 'completed') void refresh()
    }
  }), [apply, directory, refresh])

  React.useEffect(() => piClient.subscribeStatus((state) => {
    if (state === 'open') void refresh()
  }), [refresh])

  const runStatusAction = React.useCallback(async (action: () => Promise<McpStatusSnapshot>) => {
    const seq = ++requestSeq.current
    const isCurrent = captureRuntimeInstance()
    try {
      const next = await action()
      if (seq !== requestSeq.current || !isCurrent()) return
      apply(next)
    } catch (cause) {
      if (seq !== requestSeq.current || !isCurrent()) return
      setErrorState({ directory, message: errorMessage(cause) })
    }
  }, [apply, directory])

  const setEnabled = React.useCallback(
    (name: string, enabled: boolean) => {
      const temporary = useMcpSwitchModeStore.getState().runtimeOnly ? true : undefined
      return runStatusAction(() => (
        piClient.mcpSetServerEnabled(directory, name, enabled, directory === null ? 'global' : 'project', temporary)
      ))
    },
    [directory, runStatusAction],
  )

  const revoke = React.useCallback(async (name: string) => {
    if (!directory) return
    await runStatusAction(() => piClient.mcpRevokeToolGrants(directory, name))
  }, [directory, runStatusAction])

  const signIn = React.useCallback(async (name: string) => {
    try {
      await piClient.mcpSignIn(directory, name)
      await refresh()
    } catch (cause) {
      setErrorState({ directory, message: errorMessage(cause) })
    } finally {
      setLogin(null)
    }
  }, [directory, refresh])

  const signOut = React.useCallback(async (name: string) => {
    try {
      await piClient.mcpSignOut(directory, name)
      await refresh()
    } catch (cause) {
      setErrorState({ directory, message: errorMessage(cause) })
    }
  }, [directory, refresh])

  const reload = React.useCallback(
    () => runStatusAction(() => piClient.mcpReload(directory)),
    [directory, runStatusAction],
  )

  const getConfig = React.useCallback(
    (scope: McpScope) => piClient.mcpGetConfig(scope, directory),
    [directory],
  )

  const saveServer = React.useCallback(async (input: {
    scope: McpScope
    name: string
    config: WireJson
    expectedFingerprint?: string
    mode?: 'create' | 'update'
  }) => {
    const seq = ++requestSeq.current
    const isCurrent = captureRuntimeInstance()
    const update = input.mode === 'update' || (input.mode === undefined && input.expectedFingerprint !== undefined)
    try {
      const result = update
        ? await piClient.mcpUpdateServer({ ...input, directory })
        : await piClient.mcpAddServer({ ...input, directory })
      if (seq === requestSeq.current && isCurrent()) apply(result.status)
      return result
    } catch (cause) {
      if (seq === requestSeq.current && isCurrent()) setErrorState({ directory, message: errorMessage(cause) })
      throw cause
    }
  }, [apply, directory])

  const removeServer = React.useCallback(async (scope: McpScope, name: string, expectedFingerprint?: string) => {
    const seq = ++requestSeq.current
    const isCurrent = captureRuntimeInstance()
    try {
      const result = await piClient.mcpRemoveServer({
        scope,
        directory,
        name,
        expectedFingerprint,
      })
      if (seq === requestSeq.current && isCurrent()) apply(result.status)
      return result
    } catch (cause) {
      if (seq === requestSeq.current && isCurrent()) setErrorState({ directory, message: errorMessage(cause) })
      throw cause
    }
  }, [apply, directory])

  const readLog = React.useCallback((name: string) => piClient.mcpGetServerLog(name), [])

  const replyLogin = React.useCallback(async (value: string) => {
    if (!login) return
    try {
      await hostApi.providerLoginReply(piClient, login.loginId, value)
      setLogin((current) => current ? { ...current, prompt: undefined } : current)
    } catch (cause) {
      setErrorState({ directory, message: errorMessage(cause) })
    }
  }, [directory, login])

  const cancelLogin = React.useCallback(async () => {
    if (!login) return
    try {
      await hostApi.providerLoginCancel(piClient, login.loginId)
    } catch (cause) {
      setErrorState({ directory, message: errorMessage(cause) })
    } finally {
      setLogin(null)
    }
  }, [directory, login])

  const dismissLogin = React.useCallback(() => setLogin(null), [])

  return {
    status,
    loading: effectiveLoading,
    error,
    login,
    refresh,
    setEnabled,
    revoke,
    signIn,
    signOut,
    reload,
    getConfig,
    saveServer,
    removeServer,
    readLog,
    replyLogin,
    cancelLogin,
    dismissLogin,
  }
}
