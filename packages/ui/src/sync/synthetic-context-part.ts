import type { ContextPartMetadata } from "@/lib/messages/contextParts"
import { ascendingId } from "@/lib/chat/ids"
import type { AttachedFile } from "@/stores/types/sessionTypes"

export type SyntheticContextPart = {
  id?: string
  text: string
  attachments?: AttachedFile[]
  synthetic?: boolean
  metadata?: ContextPartMetadata
}

export const withContextIds = (parts: readonly SyntheticContextPart[]): SyntheticContextPart[] =>
  parts.map((part) => (part.id ? part : { ...part, id: ascendingId("msg") }))
