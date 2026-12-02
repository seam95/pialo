import React from "react"

import type { ModelContextSettings, WireModel } from "@pialo/contracts"

import { piClient } from "@/lib/pi/client"
import * as hostApi from "@/lib/pi/host-api"

export interface PiModelsCatalog {
  models: WireModel[]
  context: ModelContextSettings | null
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  setContextWindow: (provider: string, id: string, value: number | null) => Promise<boolean>
}

export function usePiModelsCatalog(): PiModelsCatalog {
  const [models, setModels] = React.useState<WireModel[]>([])
  const [context, setContext] = React.useState<ModelContextSettings | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const refresh = React.useCallback(async () => {
    setLoading(true)
    try {
      const [nextModels, nextContext] = await Promise.all([
        hostApi.modelList(piClient),
        hostApi.modelContextSettings(piClient),
      ])
      setModels(nextModels)
      setContext(nextContext)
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
      if (push.channel === "provider.changed" || push.channel === "server.welcome") void refresh()
    })
  }, [refresh])

  const setContextWindow = React.useCallback(async (provider: string, id: string, value: number | null) => {
    try {
      setContext(await hostApi.setContextWindow(piClient, provider, id, value))
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return false
    }
  }, [])

  return { models, context, loading, error, refresh, setContextWindow }
}
