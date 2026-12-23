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

const errorMessage = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

export function useMcpSettings(directory: string | null): McpSettingsController {
  const [status, setStatus] = React.useState<McpStatusSnapshot | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [login, setLogin] = React.useState<ProviderLoginState | null>(null)
  const requestSeq = React.useRef(0)

  const apply = React.useCallback((next: McpStatusSnapshot) => {
    setStatus(next)
    setError(null)
  }, [])

  const refresh = React.useCallback(async () => {
    const seq = ++requestSeq.current
    setLoading(true)
    try {
      const next = await piClient.mcpStatus(directory)
      if (seq !== requestSeq.current) return
      apply(next)
    } catch (cause) {
      if (seq !== requestSeq.current) return
      setError(errorMessage(cause))
    } finally {
      if (seq === requestSeq.current) setLoading(false)
    }
  }, [apply, directory])

  React.useEffect(() => {
    void refresh()
  }, [refresh])

  React.useEffect(() => {
    setStatus(null)
    setError(null)
  }, [directory])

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
    try {
      const next = await action()
      if (seq !== requestSeq.current) return
      apply(next)
    } catch (cause) {
      if (seq !== requestSeq.current) return
      setError(errorMessage(cause))
    }
  }, [apply])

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
      setError(errorMessage(cause))
    } finally {
      setLogin(null)
    }
  }, [directory, refresh])

  const signOut = React.useCallback(async (name: string) => {
    try {
      await piClient.mcpSignOut(directory, name)
      await refresh()
    } catch (cause) {
      setError(errorMessage(cause))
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
    const update = input.mode === 'update' || (input.mode === undefined && input.expectedFingerprint !== undefined)
    try {
      const result = update
        ? await piClient.mcpUpdateServer({ ...input, directory })
        : await piClient.mcpAddServer({ ...input, directory })
      if (seq === requestSeq.current) apply(result.status)
      return result
    } catch (cause) {
      if (seq === requestSeq.current) setError(errorMessage(cause))
      throw cause
    }
  }, [apply, directory])

  const removeServer = React.useCallback(async (scope: McpScope, name: string, expectedFingerprint?: string) => {
    const seq = ++requestSeq.current
    try {
      const result = await piClient.mcpRemoveServer({
        scope,
        directory,
        name,
        expectedFingerprint,
      })
      if (seq === requestSeq.current) apply(result.status)
      return result
    } catch (cause) {
      if (seq === requestSeq.current) setError(errorMessage(cause))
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
      setError(errorMessage(cause))
    }
  }, [login])

  const cancelLogin = React.useCallback(async () => {
    if (!login) return
    try {
      await hostApi.providerLoginCancel(piClient, login.loginId)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setLogin(null)
    }
  }, [login])

  const dismissLogin = React.useCallback(() => setLogin(null), [])

  return {
    status,
    loading,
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
