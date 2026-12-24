
import { create } from "zustand"
import type { AttachedFile } from "@/stores/types/sessionTypes"
import type { SyntheticContextPart } from "./synthetic-context-part"
import type { InlineCommentDraftTarget } from "@/stores/useInlineCommentDraftStore"
import { HeicConversionError, PATH_NOTE_MEDIA_TYPE, prepareAttachmentFiles } from "./attachment-files"
import { getChatDraftIdentityKey, subscribeChatDraftDeletion, type ChatDraftIdentity } from "@/lib/chatDraftPersistence"
import { pathForDroppedFile } from "@/lib/desktop"
import { attachmentBasename, attachmentReferencePath } from "@/lib/attachmentIdentity"
import { encodeTextDataUrl } from "@/lib/pi/user-projection"
import { formatFileSize } from "@/lib/fileSize"
import { formatMessage, useI18nStore } from "@/lib/i18n/store"
import { piClient } from "@/lib/pi/client"

export const MAX_INLINE_ATTACHMENT_BYTES = 10 * 1024 * 1024
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
const MAX_ATTACHMENT_PREPARATION_ATTEMPTS = 3
const INTAKE_REDACTED_FILENAME = /\.(har|ipynb)$/i
let attachmentReadGeneration = 0

const attachedFilesFor = (state: InputState, target?: ChatDraftIdentity | null): AttachedFile[] => {
  if (!target) return state.attachedFiles
  const key = getChatDraftIdentityKey(target)
  return key === state.attachmentDraftKey ? state.attachedFiles : state.attachmentDrafts.get(key) ?? []
}

export const hasAttachedFilesFor = (state: InputState, target: ChatDraftIdentity | null): boolean =>
  attachedFilesFor(state, target).length > 0

const appendAttachedFiles = (state: InputState, files: AttachedFile[], target?: ChatDraftIdentity | null): Partial<InputState> => {
  const appended = [...attachedFilesFor(state, target), ...files]
  if (!target) return { attachedFiles: appended }
  const key = getChatDraftIdentityKey(target)
  if (key === state.attachmentDraftKey) return { attachedFiles: appended }
  const drafts = new Map(state.attachmentDrafts)
  drafts.set(key, appended)
  return { attachmentDrafts: drafts }
}

const hasGeneratedFilenameCollision = (filenames: string[], attachedFiles: AttachedFile[]): boolean => {
  if (filenames.length === 0) return false
  const attachedFilenames = new Set(attachedFiles.map((attachment) => attachment.filename.toLowerCase()))
  return filenames.some((filename) => attachedFilenames.has(filename.toLowerCase()))
}

const readFileAsDataUrl = (file: File, mime: string): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => {
    const value = typeof reader.result === "string" ? reader.result : ""
    const commaIndex = value.indexOf(",")
    resolve(commaIndex === -1 ? value : `data:${mime};base64,${value.slice(commaIndex + 1)}`)
  }
  reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"))
  reader.onabort = () => reject(new Error("File read aborted"))
  reader.readAsDataURL(file)
})

const localReferencePath = (file: File): string | null => INTAKE_REDACTED_FILENAME.test(file.name) ? null : pathForDroppedFile(file)

export const prepareLocalAttachments = async (
  file: File,
  reservedFilenames: Iterable<string> = [],
  referencePath = localReferencePath(file),
): Promise<AttachedFile[] | undefined> => {
  const preparedOrPending = prepareAttachmentFiles(file, reservedFilenames)
  const preparedFiles = preparedOrPending instanceof Promise ? await preparedOrPending : preparedOrPending
  if (!preparedFiles || preparedFiles.length === 0) return

  const firstMime = preparedFiles[0].mimeType
  if (referencePath && (firstMime === "application/pdf" || firstMime.startsWith("audio/") || firstMime.startsWith("video/"))) {
    return [await prepareFileReference(file, referencePath)]
  }

  const sourceDocumentId = preparedFiles.length > 1
    ? `${Date.now()}-${Math.random().toString(36).slice(2)}`
    : undefined
  const attachedFiles: AttachedFile[] = []
  for (const prepared of preparedFiles) {
    const dataUrl = await readFileAsDataUrl(prepared.file, prepared.mimeType)
    if (!dataUrl) return
    const attached: AttachedFile = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      file: prepared.file,
      dataUrl,
      mimeType: prepared.mimeType,
      filename: prepared.file.name,
      size: prepared.file.size,
      source: "local",
      sourceDocumentId,
    }
    if (referencePath && attachedFiles.length === 0) {
      attached.agentPath = referencePath
      attached.filename = file.name
    }
    attachedFiles.push(attached)
  }
  return attachedFiles
}

const fileReferenceNote = (path: string, size?: number): string => {
  const detail = size === undefined ? "" : ` (${formatFileSize(size)})`
  return `File on disk: ${path}${detail}. Its content is not in this message. Read what you need from it with your tools.\n`
}

const prepareFileReference = async (file: File, path: string): Promise<AttachedFile> => {
  const note = new File([fileReferenceNote(path, file.size)], file.name, { type: "text/plain" })
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    file: note,
    dataUrl: await readFileAsDataUrl(note, PATH_NOTE_MEDIA_TYPE),
    mimeType: "text/plain",
    filename: file.name,
    size: file.size,
    source: "local",
    agentPath: path,
    serverPath: path,
  }
}

const saveWhereHostRuns = async (file: File, directory: string | undefined): Promise<string | null> => {
  try {
    const [result] = await piClient.writeHostTempFiles(directory, [
      { filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()) },
    ])
    if (result && "path" in result) return result.path
    if (result) console.warn("[chat] Saving an attachment failed", result.error.name)
  } catch (error) {
    console.warn("[chat] Saving an attachment failed", error instanceof Error ? error.name : "unknown")
  }
  return null
}

const getDataUrlByteSize = (url: string): number => {
  if (!url.startsWith("data:")) return 0
  const commaIndex = url.indexOf(",")
  if (commaIndex < 0) return 0
  const metadata = url.slice(0, commaIndex).toLowerCase()
  const payload = url.slice(commaIndex + 1)
  if (!metadata.endsWith(";base64")) return 0
  let padding = 0
  if (payload.endsWith("==")) {
    padding = 2
  } else if (payload.endsWith("=")) {
    padding = 1
  }
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding)
}

export type { SyntheticContextPart }

type PendingBtwComposerRequest = {
  parentSessionId: string
  text: string

  autoSubmit?: boolean
  replaceExisting?: boolean
}

export type ComposerAddress = {
  inline: InlineCommentDraftTarget | null
  attachments: ChatDraftIdentity | null
}

export type PendingInputMode = "replace" | "append" | "append-inline" | "slash-command"

type RestoredAttachment = { url: string; mimeType: string; filename: string; draftAttachmentId?: string }

export type InputState = {
  pendingComposerRestore: {
    target: ChatDraftIdentity
    text: string
    files: Array<RestoredAttachment>
  } | null
  consumePendingComposerRestore: (target: ChatDraftIdentity | null) => InputState["pendingComposerRestore"]
  pendingInputText: string | null
  pendingInputMode: PendingInputMode
  pendingInputTarget: string | null
  pendingSessionRestores: Map<string, string>
  setPendingSessionRestore: (sessionId: string, text: string | null) => void
  consumePendingSessionRestore: (sessionId: string) => string | null
  pendingSyntheticParts: SyntheticContextPart[] | null
  pinnedSyntheticParts: Map<string, SyntheticContextPart[]>
  pendingDraftSubmit: { draftId: number; text: string } | null
  pendingBtwComposerRequest: PendingBtwComposerRequest | null
  attachedFiles: AttachedFile[]
  attachmentDraftKey: string | null
  attachmentDrafts: Map<string, AttachedFile[]>
  composerAddress: ComposerAddress | null
  setComposerAddress: (address: ComposerAddress | null) => void
  selectAttachmentDraft: (target: ChatDraftIdentity | null) => void
  restoreAttachedFiles: (files: AttachedFile[], target: ChatDraftIdentity | null) => void
  moveAttachedFiles: (from: ChatDraftIdentity | null, to: ChatDraftIdentity | null) => void

  setPendingInputText: (text: string | null, mode?: PendingInputMode, target?: string | null) => void
  consumePendingInputText: (target?: string | null) => { text: string; mode: PendingInputMode } | null
  requestDraftSubmit: (draftId: number, text: string) => void
  consumePendingDraftSubmit: (draftId: number | null) => string | null
  requestBtwComposer: (request: PendingBtwComposerRequest) => void
  consumePendingBtwComposerRequest: (parentSessionId: string | null) => PendingBtwComposerRequest | null
  setPendingSyntheticParts: (parts: SyntheticContextPart[] | null, target?: string | null) => void
  consumePendingSyntheticParts: (target?: string | null, only?: readonly SyntheticContextPart[]) => SyntheticContextPart[] | null
  getPendingSyntheticParts: (target?: string | null) => SyntheticContextPart[] | null
  addAttachedFile: (file: File, target?: ChatDraftIdentity | null, onAttached?: (files: readonly AttachedFile[]) => void, originalFile?: File, signal?: AbortSignal) => Promise<boolean>
  removeAttachedFile: (id: string) => void
  getAttachedFiles: (target?: ChatDraftIdentity | null) => AttachedFile[]
  setAttachedFiles: (files: AttachedFile[], target?: ChatDraftIdentity | null) => void
  clearAttachedFiles: (target?: ChatDraftIdentity | null) => void
  addRestoredAttachment: (file: RestoredAttachment, target?: ChatDraftIdentity | null) => void
}

export const useInputStore = create<InputState>()((set, get) => ({
  pendingComposerRestore: null,
  consumePendingComposerRestore: (target) => {
    const pending = get().pendingComposerRestore
    if (!pending || !target || getChatDraftIdentityKey(pending.target) !== getChatDraftIdentityKey(target)) return null
    set({ pendingComposerRestore: null })
    return pending
  },
  pendingInputText: null,
  pendingInputMode: "replace",
  pendingInputTarget: null,
  pendingSessionRestores: new Map(),
  setPendingSessionRestore: (sessionId, text) => {
    const restores = new Map(get().pendingSessionRestores)
    if (text === null) restores.delete(sessionId)
    else restores.set(sessionId, text)
    set({ pendingSessionRestores: restores })
  },
  consumePendingSessionRestore: (sessionId) => {
    const text = get().pendingSessionRestores.get(sessionId) ?? null
    if (text !== null) get().setPendingSessionRestore(sessionId, null)
    return text
  },
  pendingSyntheticParts: null,
  pinnedSyntheticParts: new Map(),
  pendingDraftSubmit: null,
  pendingBtwComposerRequest: null,
  attachedFiles: [],
  attachmentDraftKey: null,
  attachmentDrafts: new Map(),
  composerAddress: null,
  setComposerAddress: (address) => {
    const current = get().composerAddress
    if (current === address) return
    if (current && address && current.inline === address.inline && current.attachments === address.attachments) return
    set({ composerAddress: address })
  },
  selectAttachmentDraft: (target) => {
    const key = target ? getChatDraftIdentityKey(target) : null
    const state = get()
    if (key === state.attachmentDraftKey) return
    const drafts = new Map(state.attachmentDrafts)
    if (state.attachmentDraftKey) {
      if (state.attachedFiles.length) drafts.set(state.attachmentDraftKey, state.attachedFiles)
      else drafts.delete(state.attachmentDraftKey)
    }
    const files = key ? (drafts.get(key) ?? (state.attachmentDraftKey === null ? state.attachedFiles : [])) : []
    if (key) drafts.delete(key)
    attachmentReadGeneration += 1
    set({ attachmentDraftKey: key, attachmentDrafts: drafts, attachedFiles: files })
  },
  restoreAttachedFiles: (files, target) => {
    const state = get()
    const key = target ? getChatDraftIdentityKey(target) : null
    const existing = key === state.attachmentDraftKey ? state.attachedFiles : (key && state.attachmentDrafts.get(key)) || []
    const present = new Set(existing.map((file) => file.id))
    const missing = files.filter((file) => !present.has(file.id)).map((file) => {
      const path = attachmentReferencePath(file)
      return path && !file.dataUrl ? { ...file, dataUrl: encodeTextDataUrl(fileReferenceNote(path)) } : file
    })
    if (missing.length) state.setAttachedFiles([...existing, ...missing], target)
  },
  moveAttachedFiles: (from, to) => {
    if (!from || !to) return
    const state = get()
    const fromKey = getChatDraftIdentityKey(from)
    if (fromKey === getChatDraftIdentityKey(to)) return
    const files = fromKey === state.attachmentDraftKey ? state.attachedFiles : state.attachmentDrafts.get(fromKey) ?? []
    if (!files.length) return
    state.restoreAttachedFiles(files, to)
    get().clearAttachedFiles(from)
  },

  setPendingInputText: (text, mode = "replace", target = null) =>
    set({ pendingInputText: text, pendingInputMode: mode, pendingInputTarget: text === null ? null : target }),

  consumePendingInputText: (target = null) => {
    const { pendingInputText, pendingInputMode, pendingInputTarget } = get()
    if (pendingInputText === null || pendingInputTarget !== target) return null
    set({ pendingInputText: null, pendingInputMode: "replace", pendingInputTarget: null })
    return { text: pendingInputText, mode: pendingInputMode }
  },

  requestDraftSubmit: (draftId, text) => set({ pendingDraftSubmit: { draftId, text } }),

  consumePendingDraftSubmit: (draftId) => {
    const { pendingDraftSubmit } = get()
    if (pendingDraftSubmit === null) return null
    set({ pendingDraftSubmit: null })
    return pendingDraftSubmit.draftId === draftId ? pendingDraftSubmit.text : null
  },

  requestBtwComposer: (request) => set({ pendingBtwComposerRequest: request }),

  consumePendingBtwComposerRequest: (parentSessionId) => {
    const request = get().pendingBtwComposerRequest
    if (!request || request.parentSessionId !== parentSessionId) return null
    set({ pendingBtwComposerRequest: null })
    return request
  },

  setPendingSyntheticParts: (parts, target = null) => {
    if (target === null) {
      set({ pendingSyntheticParts: parts })
      return
    }
    const pinned = new Map(get().pinnedSyntheticParts)
    if (parts?.length) pinned.set(target, parts)
    else pinned.delete(target)
    set({ pinnedSyntheticParts: pinned })
  },

  consumePendingSyntheticParts: (target = null, only) => {
    const parts = get().getPendingSyntheticParts(target)
    const left = only ? parts?.filter((part) => !only.includes(part)) ?? [] : []
    if (parts !== null) get().setPendingSyntheticParts(left.length > 0 ? left : null, target)
    return only ? parts?.filter((part) => only.includes(part)) ?? null : parts
  },

  getPendingSyntheticParts: (target = null) => (
    target === null ? get().pendingSyntheticParts : get().pinnedSyntheticParts.get(target) ?? null
  ),

  addAttachedFile: async (file, target, onAttached, originalFile = file, signal) => {
    const generation = attachmentReadGeneration
    const isStale = () => signal?.aborted === true || generation !== attachmentReadGeneration
    const referencePath = localReferencePath(originalFile)
    const attachReference = async (path: string): Promise<boolean> => {
      const reference = await prepareFileReference(file, path)
      if (isStale()) return false
      set((state) => appendAttachedFiles(state, [reference], target))
      onAttached?.([reference])
      return true
    }

    if (file.size > MAX_INLINE_ATTACHMENT_BYTES) {
      if (referencePath) return attachReference(referencePath)
      const limit = file.size > MAX_ATTACHMENT_BYTES
        ? { key: 'chat.fileAttachment.toast.overSendLimit', bytes: MAX_ATTACHMENT_BYTES } as const
        : { key: 'chat.fileAttachment.toast.tooLarge', bytes: MAX_INLINE_ATTACHMENT_BYTES } as const
      throw new Error(formatMessage(useI18nStore.getState().dictionary, limit.key, {
        name: file.name,
        size: formatFileSize(limit.bytes),
      }))
    }

    for (let attempt = 0; attempt < MAX_ATTACHMENT_PREPARATION_ATTEMPTS; attempt += 1) {
      if (isStale()) return false
      const reservedFilenames = attachedFilesFor(get(), target).map((attachment) => attachment.filename)
      let attachedFiles: AttachedFile[] | undefined
      try {
        attachedFiles = await prepareLocalAttachments(file, reservedFilenames, referencePath)
      } catch (error) {
        if (!(error instanceof HeicConversionError) || isStale()) return false
        const path = referencePath ?? await saveWhereHostRuns(file, target?.directory)
        if (isStale()) return false
        if (path) return attachReference(path)
        throw new Error(formatMessage(useI18nStore.getState().dictionary, 'chat.fileAttachment.toast.heicConversionFailed', {
          name: file.name,
        }))
      }
      if (isStale()) return false
      if (!attachedFiles) return referencePath ? attachReference(referencePath) : false

      const generatedFilenames = attachedFiles.slice(1).map((attachment) => attachment.filename)
      if (hasGeneratedFilenameCollision(generatedFilenames, attachedFilesFor(get(), target))) continue

      set((state) => appendAttachedFiles(state, attachedFiles, target))
      onAttached?.(attachedFiles)
      return true
    }
    return false
  },

  removeAttachedFile: (id) =>
    set((s) => {
      const target = s.attachedFiles.find((f) => f.id === id)
      if (target?.sourceDocumentId) {
        return { attachedFiles: s.attachedFiles.filter((f) => f.sourceDocumentId !== target.sourceDocumentId) }
      }
      return { attachedFiles: s.attachedFiles.filter((f) => f.id !== id) }
    }),

  getAttachedFiles: (target) => attachedFilesFor(get(), target),
  setAttachedFiles: (files, target) => {
    const state = get()
    const key = target === undefined ? state.attachmentDraftKey : target ? getChatDraftIdentityKey(target) : null
    if (key !== state.attachmentDraftKey) {
      if (!key) return
      const drafts = new Map(state.attachmentDrafts)
      if (files.length) drafts.set(key, files)
      else drafts.delete(key)
      set({ attachmentDrafts: drafts })
      return
    }
    attachmentReadGeneration += 1
    set({ attachedFiles: files })
  },

  clearAttachedFiles: (target) => get().setAttachedFiles([], target),

  addRestoredAttachment: ({ url, mimeType, filename, draftAttachmentId }, target) => {
    const id = `restored-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const basename = attachmentBasename(filename)
    const attached: AttachedFile = {
      id,
      file: new File([], basename, { type: mimeType }),
      dataUrl: url,
      mimeType,
      filename: basename,
      agentPath: basename !== filename ? filename : undefined,
      size: getDataUrlByteSize(url),
      source: "local",
      serverPath: url,
      draftAttachmentId,
    }
    set((state) => appendAttachedFiles(state, [attached], target))
  },
}))

const NO_ATTACHMENTS: AttachedFile[] = []

export const useDraftAttachedFiles = (target: ChatDraftIdentity | null | undefined): AttachedFile[] => {
  const key = target === undefined ? undefined : target ? getChatDraftIdentityKey(target) : null
  return useInputStore((state) => {
    if (key === undefined || key === state.attachmentDraftKey) return state.attachedFiles
    return key ? state.attachmentDrafts.get(key) ?? NO_ATTACHMENTS : NO_ATTACHMENTS
  })
}

subscribeChatDraftDeletion((identity) => {
  useInputStore.getState().setAttachedFiles([], identity)
})
