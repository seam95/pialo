import type { VisualizationStateRecord, VisualizationWidgetStatePayload, WsPush } from '@pialo/contracts'
import { WS_CHANNELS, WS_METHODS } from '@pialo/contracts'

import type { PiWsClient } from './ws-client'

export interface VisualizationClientHost {
  connect: () => PiWsClient
  subscribePushes: (listener: (push: WsPush) => void) => () => void
}

export interface VisualizationStateWriteInput {
  sessionId: string
  entryId: string
  refIndex: number
  state: VisualizationWidgetStatePayload
}

export interface VisualizationClient {
  listVisualizationStates: (sessionId: string) => Promise<VisualizationStateRecord[]>
  setVisualizationState: (input: VisualizationStateWriteInput) => Promise<VisualizationStateRecord>
  subscribeVisualizeStateChanged: (listener: (record: VisualizationStateRecord) => void) => () => void
}

export function createVisualizationClient(host: VisualizationClientHost): VisualizationClient {
  return {
    listVisualizationStates: async (sessionId) => (
      await host.connect().request(WS_METHODS.visualizeListStates, { sessionId })
    ).states,
    setVisualizationState: async (input) => (
      await host.connect().request(WS_METHODS.visualizeSetState, input)
    ).state,
    subscribeVisualizeStateChanged: (listener) => host.subscribePushes((push) => {
      if (push.channel !== WS_CHANNELS.visualizeStateChanged) return
      // SAFETY: the WebSocket client validates every push against its channel schema before forwarding it.
      listener(push.data as VisualizationStateRecord)
    }),
  }
}
