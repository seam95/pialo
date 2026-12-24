import type { ImageContent, PromptDisplay, PromptFileMention, WireJson, WireModel, WsParams } from "@pialo/contracts"
import { WS_METHODS } from "@pialo/contracts"

import { attachmentBasename } from "@/lib/attachmentIdentity"
import { decodeBase64Bytes } from "@/lib/base64"
import { readContextPart } from "@/lib/messages/contextParts"
import { runtimeFetch } from "@/lib/runtime-fetch"
import { isPathNoteDataUrl, savedFileNoteName, withRestoredPathNoteMarker } from "./path-note"
import type { SyntheticContextInput } from "./client-types"
import { assertPiImageBudget, PiImageBudgetError, preparePiImage } from "./image-attachment"
import type { ModelSelection } from "./model"
import type { PiWsClient } from "./ws-client"
import { thinkingLevel } from "./ws-schemas"

export type FileInputLite = {
  type: "file"
  mime: string
  filename?: string
  url: string
  file?: Blob
  referencePath?: string
  fileMentions?: readonly PromptFileMention[]
}

export type Metadata = Record<string, WireJson>

export type PiSendMessageParams = {
  runtimeKey?: string
  id: string
  model?: ModelSelection
  providerID: string
  text: string
  files?: FileInputLite[]
  context?: readonly SyntheticContextInput[]
  displayText?: string
  messageId?: string
  metadata?: Metadata
  delivery?: "steer" | "followUp" | "sendQueued"
  directory?: string | null
  skills?: { names: string[]; instructionFor: (names: string[]) => string | null }
  beforeSend?: () => void
  commitRevert?: () => Promise<void>
  expectedLeafId?: string | null
}

export type PiSendCommandParams = {
  runtimeKey?: string
  id: string
  command: string
  arguments?: string
  files?: FileInputLite[]
  context?: readonly SyntheticContextInput[]
  delivery?: "steer" | "sendQueued"
  directory?: string | null
  beforeSend?: () => void
  providerID?: string
  model?: ModelSelection
  commitRevert?: () => Promise<void>
  expectedLeafId?: string | null
}

const fileDataUrl = async (file: FileInputLite): Promise<string | null> => {
  if (file.url.startsWith("data:")) return file.url
  try {
    const response = await runtimeFetch(file.url)
    if (!response.ok) return null
    const blob = await response.blob()
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result ?? ""))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

const fileImage = async (file: FileInputLite): Promise<ImageContent | null> => {
  if (!file.mime.startsWith("image/")) return null
  if (file.file instanceof Blob) {
    try {
      const prepared = await preparePiImage(file.file)
      return { type: "image", mimeType: prepared.mimeType, data: prepared.data }
    } catch (error) {
      if (!(error instanceof PiImageBudgetError)) throw error
    }
  }
  const url = await fileDataUrl(file)
  if (!url) return null
  const comma = url.indexOf(",")
  if (comma < 0) return null
  return { type: "image", mimeType: file.mime, data: url.slice(comma + 1) }
}

const decodeTextAttachment = async (file: FileInputLite): Promise<string | null> => {
  if (file.file instanceof Blob && file.file.size > 0) return file.file.text()
  if (!file.url.startsWith("data:")) return null
  const url = await fileDataUrl(file)
  if (!url) return null
  const comma = url.indexOf(",")
  if (comma < 0) return null
  const metadata = url.slice(0, comma).toLowerCase()
  const payload = url.slice(comma + 1)
  if (!metadata.endsWith(";base64")) return decodeURIComponent(payload)
  try {
    return new TextDecoder().decode(decodeBase64Bytes(payload))
  } catch {
    return null
  }
}

const isTextAttachment = (file: FileInputLite): boolean => (
  file.mime.split(";", 1)[0]?.trim().toLowerCase() === "text/plain"
)

const fileText = async (file: FileInputLite): Promise<string | null> => (
  isTextAttachment(file) ? decodeTextAttachment(file) : null
)

const isPlaceholderTextAttachment = (file: FileInputLite): boolean => (
  isTextAttachment(file)
  && file.file instanceof Blob && file.file.size === 0
  && !file.url.startsWith("data:")
  && !(file.fileMentions?.length)
)

const leadingSkillCommand = (text: string): { command: string; name: string; rest: string } | null => {
  const match = /^(\/skill:[^\s]+)(?: ([\s\S]*))?$/.exec(text)
  if (!match) return null
  const command = match[1]
  return {
    command,
    name: command.slice("/skill:".length),
    rest: match[2]?.trim() ?? "",
  }
}

const assembleText = (
  params: PiSendMessageParams,
  context: readonly string[],
): string => {
  const skillInstruction = (names: readonly string[]): string | null => (
    names.length > 0 ? params.skills?.instructionFor([...names]) ?? null : null
  )
  const leading = leadingSkillCommand(params.text)
  if (!leading) {
    return [...context, skillInstruction(params.skills?.names ?? []) ?? "", params.text]
      .filter((part) => part.trim().length > 0)
      .join("\n\n")
  }

  const remainingNames = (params.skills?.names ?? []).filter((name) => name !== leading.name)
  const args = [
    ...context,
    skillInstruction(remainingNames) ?? "",
    leading.rest,
  ].filter((part) => part.trim().length > 0).join("\n\n")
  return args ? `${leading.command} ${args}` : leading.command
}

export async function applyPiModel(client: PiWsClient, sessionId: string, model: ModelSelection): Promise<WireModel> {
  const result = await client.request(WS_METHODS.sessionSetModel, {
    sessionId, provider: model.providerID, id: model.id,
  })
  const level = thinkingLevel.safeParse(model.variant)
  if (level.success) await client.request(WS_METHODS.sessionSetThinkingLevel, { sessionId, level: level.data })
  return result.model
}

export async function sendPiMessage(
  client: PiWsClient,
  generation: number,
  currentGeneration: () => number,
  params: PiSendMessageParams,
): Promise<string> {
  params.beforeSend?.()
  const files = params.files ?? []
  const carriedBasenames = new Set(
    files
      .filter((file) => !isPathNoteDataUrl(withRestoredPathNoteMarker(file.url)))
      .map((file) => attachmentBasename(file.filename ?? ""))
      .filter(Boolean),
  )
  const preparedImages = await Promise.all(files.map(async (file) => ({ image: await fileImage(file), name: file.filename ?? null })))
  const preparedTexts = await Promise.all(files.map(async (file) => {
    const content = await fileText(file)
    if (content === null) return null
    const basename = attachmentBasename(file.filename ?? "")
    const isCompanionCopy = isPathNoteDataUrl(withRestoredPathNoteMarker(file.url))
      && basename.length > 0
      && carriedBasenames.has(basename)
      && savedFileNoteName(content) === basename
    return {
      filename: file.filename ?? "attachment.txt",
      content,
      path: file.referencePath ?? null,
      isCompanionCopy,
    }
  }))
  const savedCopyNotes: string[] = []
  const textAttachments: Array<{ filename: string; content: string; path: string | null }> = []
  for (const attachment of preparedTexts) {
    if (!attachment) continue
    if (attachment.isCompanionCopy) {
      savedCopyNotes.push(attachment.content.trimEnd())
      continue
    }
    textAttachments.push({ filename: attachment.filename, content: attachment.content, path: attachment.path })
  }
  const images: ImageContent[] = []
  const imageNames: Array<string | null> = []
  for (const { image, name } of preparedImages) {
    if (!image) continue
    images.push(image)
    imageNames.push(name)
  }
  if (currentGeneration() !== generation) throw new Error("The runtime changed while preparing attachments.")
  const context = params.context ?? []
  const modelContext = context.flatMap((item) => {
    const text = item.modelText ?? item.text
    return text?.trim() ? [text] : []
  })
  const attachmentContext = textAttachments.map(({ filename, content }) => `File: ${filename}\n\n${content}`)
  const displayedAttachments = [
    ...textAttachments,
    ...files.filter(isPlaceholderTextAttachment).map((file) => ({ filename: file.filename ?? "attachment.txt", path: file.referencePath ?? null })),
  ]
  assertPiImageBudget(images)
  const text = assembleText(params, [...modelContext, ...savedCopyNotes, ...attachmentContext])
  const contextParts = context.flatMap((item) => {
    const payload = readContextPart(item)
    if (!item.metadata || !payload) return []
    if (payload.kind === "session" || payload.kind === "session-message") return [{ metadata: item.metadata }]
    return [{ text: item.text, metadata: item.metadata }]
  })
  const fileMentions = files.flatMap((file) => file.fileMentions ?? [])
  const inputDisplay: PromptDisplay = {}
  if (params.displayText !== undefined || contextParts.length || displayedAttachments.length || savedCopyNotes.length > 0
    || (modelContext.length && params.text.trim()) || leadingSkillCommand(params.text) || params.skills?.names.length) {
    inputDisplay.text = params.displayText ?? params.text
  }
  if (fileMentions.length) inputDisplay.fileMentions = fileMentions
  if (imageNames.some(Boolean)) inputDisplay.imageNames = imageNames
  if (displayedAttachments.length) inputDisplay.textAttachmentNames = displayedAttachments.map(({ filename }) => filename)
  if (displayedAttachments.some(({ path }) => path)) inputDisplay.textAttachmentPaths = displayedAttachments.map(({ path }) => path)
  if (contextParts.length) inputDisplay.contextParts = contextParts
  const prompt: WsParams<typeof WS_METHODS.sessionPrompt> = { sessionId: params.id, text }
  if (params.expectedLeafId !== undefined) prompt.expectedLeafId = params.expectedLeafId
  if (images.length) prompt.images = images
  if (Object.keys(inputDisplay).length) prompt.inputDisplay = inputDisplay
  if (params.model && params.model.providerID && params.model.id) {
    await applyPiModel(client, params.id, params.model)
  }
  if (params.delivery === "steer" || params.delivery === "sendQueued") {
    const result = await client.request(WS_METHODS.sessionSteer, params.delivery === "sendQueued" ? { ...prompt, submitted: true } : prompt)
    return result.disposition
  }
  if (params.delivery === "followUp") {
    await client.request(WS_METHODS.sessionFollowUp, prompt)
    return "followUp"
  }
  await client.request(WS_METHODS.sessionPrompt, prompt)
  return "prompt"
}

export async function sendPiCommand(
  client: PiWsClient,
  generation: number,
  currentGeneration: () => number,
  params: PiSendCommandParams,
): Promise<string> {
  const forwarded: PiSendMessageParams = {
    id: params.id,
    providerID: params.providerID ?? "",
    text: `/${params.command}${params.arguments ? ` ${params.arguments}` : ""}`,
  }
  if (params.model !== undefined) forwarded.model = params.model
  if (params.files !== undefined) forwarded.files = params.files
  if (params.context !== undefined) forwarded.context = params.context
  if (params.delivery !== undefined) forwarded.delivery = params.delivery
  if (params.directory !== undefined) forwarded.directory = params.directory
  if (params.beforeSend !== undefined) forwarded.beforeSend = params.beforeSend
  if (params.expectedLeafId !== undefined) forwarded.expectedLeafId = params.expectedLeafId
  return sendPiMessage(client, generation, currentGeneration, forwarded)
}
