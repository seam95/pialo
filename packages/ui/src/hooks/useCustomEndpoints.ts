import React from "react"

import type {
  CustomEndpoint,
  CustomEndpointInput,
  CustomEndpointProbeResult,
} from "@pialo/contracts"

import { piClient } from "@/lib/pi/client"
import * as hostApi from "@/lib/pi/host-api"

export interface CustomEndpointsController {
  endpoints: CustomEndpoint[]
  loading: boolean
  probing: boolean
  error: string | null
  probe: CustomEndpointProbeResult | null
  refresh: () => Promise<void>
  save: (input: CustomEndpointInput) => Promise<CustomEndpoint | null>
  remove: (id: string) => Promise<void>
  clearError: () => void
  probeEndpoint: (input: {
    baseUrl: string
    api: CustomEndpoint["api"]
    apiKey?: string
    endpointId?: string
  }) => Promise<CustomEndpointProbeResult>
  clearProbe: () => void
}

export function useCustomEndpoints(): CustomEndpointsController {
  const [endpoints, setEndpoints] = React.useState<CustomEndpoint[]>([])
  const [loading, setLoading] = React.useState(true)
  const [probing, setProbing] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [probe, setProbe] = React.useState<CustomEndpointProbeResult | null>(null)

  const refresh = React.useCallback(async () => {
    setLoading(true)
    try {
      setEndpoints(await hostApi.listCustomEndpoints(piClient))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void refresh()
  }, [refresh])

  const save = React.useCallback(async (input: CustomEndpointInput) => {
    try {
      const endpoint = await hostApi.saveCustomEndpoint(piClient, input)
      setEndpoints((current) => {
        const next = current.filter((entry) => entry.id !== endpoint.id)
        return [...next, endpoint].sort((left, right) => left.name.localeCompare(right.name))
      })
      setError(null)
      return endpoint
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return null
    }
  }, [])

  const remove = React.useCallback(async (id: string) => {
    try {
      await hostApi.removeCustomEndpoint(piClient, id)
      setEndpoints((current) => current.filter((entry) => entry.id !== id))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [])

  const probeEndpoint = React.useCallback(async (input: {
    baseUrl: string
    api: CustomEndpoint["api"]
    apiKey?: string
    endpointId?: string
  }) => {
    setProbing(true)
    try {
      const result = await hostApi.probeCustomEndpoint(piClient, input)
      setProbe(result)
      return result
    } catch (cause) {
      const failed: CustomEndpointProbeResult = {
        ok: false,
        models: [],
        error: cause instanceof Error ? cause.message : String(cause),
      }
      setProbe(failed)
      return failed
    } finally {
      setProbing(false)
    }
  }, [])

  const clearProbe = React.useCallback(() => setProbe(null), [])
  const clearError = React.useCallback(() => setError(null), [])

  return {
    endpoints,
    loading,
    probing,
    error,
    probe,
    refresh,
    save,
    remove,
    clearError,
    probeEndpoint,
    clearProbe,
  }
}
