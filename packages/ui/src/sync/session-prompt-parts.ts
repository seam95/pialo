import { toServerFileUrl } from "@/lib/pathNormalization"
import { attachmentBasename, attachmentReferencePath, attachmentWireName } from "@/lib/attachmentIdentity"
import type { FileInputLite } from "@/lib/pi/client-send"
import { partIds, type Part, type TextPart } from "@/lib/pi/model"
import type { AttachedFile } from "@/stores/types/sessionTypes"

export type PromptFileInput = FileInputLite & { filename: string }
export const promptFileInput = (file: AttachedFile): PromptFileInput => {
  const referencePath = attachmentReferencePath(file)
  const wireName = attachmentWireName(file)
  return {
    type: "file", mime: file.mimeType, url: file.dataUrl, fileMentions: file.fileMentions,
    filename: referencePath || attachmentBasename(wireName) !== file.filename ? file.filename : wireName,
    file: file.dataUrl ? undefined : file.file,
    referencePath: file.mimeType.startsWith("image/") ? file.agentPath : referencePath,
  }
}

export function optimisticPromptParts(sessionID: string, messageID: string, content: string, files?: readonly PromptFileInput[]): Part[] {
  const fileMentions = files?.flatMap((file) => file.fileMentions ?? [])
  const text: TextPart = { id: partIds.userText(messageID), sessionID, messageID, type: "text", text: content }
  if (fileMentions?.length) text.fileMentions = fileMentions
  const optimisticParts: Part[] = [text]
  if (files) {
    files.forEach((file, index) => {
      if (file.fileMentions?.length && file.url.startsWith("file:")) return
      optimisticParts.push({
        id: partIds.userFile(messageID, index),
        sessionID,
        messageID,
        type: "file",
        mime: file.mime,
        url: file.referencePath && file.mime === "text/plain" ? toServerFileUrl(file.referencePath) : file.url,
        filename: file.filename,
      })
    })
  }

  return optimisticParts
}
