import type { WireImage, WireUserMessage } from "@pialo/contracts"
import type { FilePart, Part, TextPart, UserMessage } from "./model"
import { toServerFileUrl } from "@/lib/pathNormalization"
import { stripBtwInstructionText } from "@/lib/btwInstruction"
import { formatContextText, readContextPart } from "@/lib/messages/contextParts"
import { stripTrailingSkillMentionInstruction } from "@/lib/skillMentionInstruction"
import type { SyntheticContextInput } from "./client-types"
import type { ProjectedRecord } from "./projection"

export const wireImageUrl = (image: WireImage): string => "ref" in image ? image.ref : `data:${image.mimeType};base64,${image.data}`

const skillHeader = /^<skill name="([^"\s]+)" location="[^"\r\n]+">\nReferences are relative to [^\r\n]+\.\n\n/
const leadingSkillPrefix = /^(\/skill:[^\s]+)(?: ([\s\S]*))?$/

export const encodeTextDataUrl = (text: string): string => {
  const bytes = new TextEncoder().encode(text)
  const chunks: string[] = []
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)))
  }
  return `data:text/plain;base64,${btoa(chunks.join(""))}`
}

const findLastAttachmentHeader = (body: string, filename: string, endExclusive: number): number => {
  const marker = `File: ${filename}\n\n`
  let cursor = endExclusive - marker.length
  while (cursor >= 0) {
    const index = body.lastIndexOf(marker, cursor)
    if (index === -1) return -1
    if (index === 0 || body.slice(index - 2, index) === "\n\n") return index
    cursor = index - 1
  }
  return -1
}

const extractTextAttachments = (
  firstText: string,
  expandedArgs: string | undefined,
  names: readonly string[],
  displayText: string | undefined,
): Array<string | undefined> => {
  if (names.length === 0) return []
  let body = expandedArgs ?? firstText
  let tail = displayText
  if (displayText !== undefined) {
    const leadingDisplay = leadingSkillPrefix.exec(displayText)
    if (leadingDisplay) {
      tail = leadingDisplay[2]?.trim() ?? ""
      if (expandedArgs === undefined && body.startsWith(`${leadingDisplay[1]} `)) {
        body = body.slice(leadingDisplay[1].length + 1)
      }
    }
  }
  if (tail && tail.trim().length > 0) {
    const suffix = `\n\n${tail}`
    if (body.endsWith(suffix)) {
      body = body.slice(0, -suffix.length)
    } else if (body === tail) {
      return []
    }
  }
  body = stripTrailingSkillMentionInstruction(body)

  const contents = new Array<string | undefined>(names.length)
  let contentEnd = body.length
  for (let index = names.length - 1; index >= 0; index -= 1) {
    const filename = names[index]
    const headerStart = findLastAttachmentHeader(body, filename, contentEnd)
    if (headerStart === -1) continue
    const contentStart = headerStart + `File: ${filename}\n\n`.length
    if (contentEnd >= contentStart) {
      contents[index] = body.slice(contentStart, contentEnd)
    }
    contentEnd = Math.max(0, headerStart - 2)
  }
  return contents
}

function expandedSkillCommand(text: string): { name: string; args: string } | undefined {
  const header = skillHeader.exec(text)
  if (!header) return undefined
  let fence = ""
  const lines = text.slice(header[0].length).split("\n")
  for (const [index, line] of lines.entries()) {
    const marker = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line)
    if (marker) {
      if (!fence) fence = marker[1]
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = ""
    }
    if (!fence && line === "</skill>" && (index === lines.length - 1 || lines[index + 1] === "")) {
      return { name: header[1], args: lines.slice(index + 2).join("\n") }
    }
  }
  return undefined
}

export function promptContextParts(
  sessionID: string,
  messageID: string,
  context: readonly SyntheticContextInput[],
): TextPart[] {
  return context.flatMap((item, index) => {
    const payload = readContextPart(item)
    if (!payload) return []
    const text = payload.kind === "session" || payload.kind === "session-message" ? "" : item.text ?? formatContextText(payload)
    return [{ id: `${messageID}:context:${index}`, sessionID, messageID, type: "text", text, metadata: item.metadata }]
  })
}

export const userRecord = (
  message: WireUserMessage,
  sessionId: string,
  id: string,
  entryId?: string,
): ProjectedRecord => {
  const parts: Part[] = []
  const files: FilePart[] = []
  const display = message.inputDisplay
  if (typeof message.content === "string") {
    parts.push({ id: `${id}:text:0`, sessionID: sessionId, messageID: id, type: "text", text: stripBtwInstructionText(message.content) })
  } else {
    let textOrdinal = 0
    for (const [index, block] of message.content.entries()) {
      if (block.type === "text") {
        parts.push({
          id: `${id}:text:${textOrdinal}`,
          sessionID: sessionId,
          messageID: id,
          type: "text",
          text: stripBtwInstructionText(block.text),
        })
        textOrdinal += 1
        continue
      }
      const filename = display?.imageNames?.[files.length]
      const file: FilePart = {
        id: `${id}:file:${index}`,
        sessionID: sessionId,
        messageID: id,
        type: "file",
        mime: block.mimeType,
        url: wireImageUrl(block),
      }
      if (filename) file.filename = filename
      files.push(file)
    }
  }
  const firstText = parts[0]?.type === "text" ? parts[0].text : ""
  const expanded = expandedSkillCommand(firstText)
  const displayText = display?.text ?? (expanded ? [`/skill:${expanded.name}`, expanded.args].filter(Boolean).join(" ") : undefined)
  if (displayText !== undefined || display?.fileMentions?.length) {
    const part: TextPart = {
      id: `${id}:text:0`, sessionID: sessionId, messageID: id, type: "text", text: displayText ?? firstText,
    }
    if (display?.fileMentions?.length) part.fileMentions = display.fileMentions
    const replaceCount = display?.text !== undefined ? parts.length : parts[0] ? 1 : 0
    parts.splice(0, replaceCount, part)
  }
  if (display?.contextParts?.length) parts.unshift(...promptContextParts(sessionId, id, display.contextParts))
  parts.push(...files)
  const textAttachmentNames = display?.textAttachmentNames ?? []
  const textAttachmentContents = extractTextAttachments(firstText, expanded?.args, textAttachmentNames, display?.text)
  for (const [index, filename] of textAttachmentNames.entries()) {
    const content = textAttachmentContents[index]
    const path = display?.textAttachmentPaths?.[index]
    parts.push({
      id: `${id}:attachment:${index}`,
      sessionID: sessionId,
      messageID: id,
      type: "file",
      mime: "text/plain",
      url: path ? toServerFileUrl(path) : content !== undefined ? encodeTextDataUrl(content) : "",
      filename,
    })
  }
  const info: UserMessage = {
    id,
    sessionID: sessionId,
    role: "user",
    time: { created: message.timestamp },
  }
  if (expanded) info.skills = [{ id: expanded.name, name: expanded.name }]
  if (entryId !== undefined) info.entryID = entryId
  return { info, parts }
}
