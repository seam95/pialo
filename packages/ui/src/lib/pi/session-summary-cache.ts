import type { SessionEventPayload, SessionLineageChangedPush, SessionStateRecord, SessionSummary, WireJson, WsPush } from "@pialo/contracts"

import type { Session } from "./model"
import { projectSessionSummary } from "./projection"

const withAcknowledgedReceipt = (cached: SessionSummary | undefined, incoming: SessionSummary): SessionSummary => {
  const acknowledged = cached?.state
  if (!acknowledged?.completion || acknowledged.completionUnread) return incoming
  if (incoming.state?.completion?.completionId !== acknowledged.completion.completionId || !incoming.state.completionUnread) {
    return incoming
  }
  return { ...incoming, state: acknowledged }
}

export class SessionSummaryCache {
  private readonly sessions = new Map<string, Session>()
  private readonly summaries = new Map<string, SessionSummary>()

  remember(summary: SessionSummary): void {
    const previous = this.summaries.get(summary.sessionId)
    let next = withAcknowledgedReceipt(previous, summary)
    if (summary.metadataUnavailable && previous?.metadata !== undefined) next = { ...next, metadata: previous.metadata }
    this.summaries.set(summary.sessionId, next)
    this.sessions.set(summary.sessionId, projectSessionSummary(next))
  }

  projected(sessionId: string): Session | undefined {
    return this.sessions.get(sessionId)
  }

  directoryOf(sessionId: string): string | undefined {
    return this.sessions.get(sessionId)?.directory
  }

  remove(sessionId: string): void {
    this.sessions.delete(sessionId)
    this.summaries.delete(sessionId)
  }

  patchMetadata(sessionId: string, metadata: Record<string, WireJson>): void {
    const current = this.summaries.get(sessionId)
    if (!current) return
    this.remember({ ...current, metadata, metadataUnavailable: false })
  }

  clear(): void {
    this.sessions.clear()
    this.summaries.clear()
  }

  ingest(push: WsPush): void {
    if (push.channel === "session.created") {
      this.remember(push.data as SessionSummary)
      return
    }
    if (push.channel === "session.metadataChanged") {
      // SAFETY: the WebSocket boundary validates this channel's payload.
      const data = push.data as { sessionId: string; metadata: Record<string, WireJson> }
      this.patchMetadata(data.sessionId, data.metadata)
      return
    }
    if (push.channel === "session.directoryChanged") {
      // SAFETY: the WebSocket boundary validates this channel's payload.
      const data = push.data as { sessionId: string; from: string; to: string }
      const existing = this.summaries.get(data.sessionId)
      if (existing) this.remember({ ...existing, directory: data.to })
      return
    }
    if (push.channel === "session.deleted") {
      this.remove((push.data as { sessionId: string }).sessionId)
      return
    }
    if (push.channel === "session.lineageChanged") {
      // SAFETY: the WebSocket boundary validates this channel's payload.
      const data = push.data as SessionLineageChangedPush
      const existing = this.summaries.get(data.sessionId)
      if (!existing) return
      if (data.lineage === null) {
        const { lineage: _removed, ...rest } = existing
        this.remember(rest)
      } else {
        this.remember({ ...existing, lineage: data.lineage })
      }
      return
    }
    if (push.channel === "session.state") {
      // SAFETY: the gateway validates a session.state push against sessionStateRecordSchema before it forwards the frame.
      const record = push.data as SessionStateRecord
      const existing = this.summaries.get(record.sessionId)
      if (existing) this.remember({ ...existing, state: record.state })
      return
    }
    if (push.channel === "pi.event") {
      const { sessionId, event } = push.data as SessionEventPayload
      const existing = this.summaries.get(sessionId)
      if (!existing) return
      if (event.type === "session_info_changed") {
        this.remember({ ...existing, title: event.name ?? "Untitled" })
      } else if (event.type === "session_model_changed") {
        this.remember({ ...existing, model: event.model, thinkingLevel: event.thinkingLevel })
      }
    }
  }
}
