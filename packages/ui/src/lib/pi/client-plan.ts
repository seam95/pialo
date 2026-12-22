import type {
  PlanApproveResult,
  SessionPlanApproveParams,
  SessionPlanReviewParams,
  SessionPlanReviewStopParams,
  SessionPlanState,
  WsParams,
  WsPush,
} from '@pialo/contracts'
import { WS_CHANNELS, WS_METHODS } from '@pialo/contracts'

import type { PiWsClient } from './ws-client'

export interface PlanClientHost {
  connect: () => PiWsClient
  subscribePushes: (listener: (push: WsPush) => void) => () => void
}

export interface PlanClient {
  planGet: (input: WsParams<typeof WS_METHODS.sessionPlanGet>) => Promise<SessionPlanState>
  planSetMode: (input: WsParams<typeof WS_METHODS.sessionPlanSetMode>) => Promise<SessionPlanState>
  planReview: (input: SessionPlanReviewParams) => Promise<SessionPlanState>
  planReviewStop: (input: SessionPlanReviewStopParams) => Promise<SessionPlanState>
  planApprove: (input: SessionPlanApproveParams) => Promise<PlanApproveResult>
  subscribePlanChanged: (listener: (state: SessionPlanState) => void) => () => void
}

export function createPlanClient(host: PlanClientHost): PlanClient {
  return {
    planGet: (input) => host.connect().request(WS_METHODS.sessionPlanGet, input),
    planSetMode: (input) => host.connect().request(WS_METHODS.sessionPlanSetMode, input),
    planReview: (input) => host.connect().request(WS_METHODS.sessionPlanReview, input),
    planReviewStop: (input) => host.connect().request(WS_METHODS.sessionPlanReviewStop, input),
    planApprove: (input) => host.connect().request(WS_METHODS.sessionPlanApprove, input),
    subscribePlanChanged: (listener) => host.subscribePushes((push) => {
      if (push.channel !== WS_CHANNELS.sessionPlanChanged) return
      // SAFETY: the WebSocket client validates every push against its channel schema before forwarding it.
      listener(push.data as SessionPlanState)
    }),
  }
}
