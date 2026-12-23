import { attachmentBasename } from "@/lib/attachmentIdentity"
import { decodeBase64Bytes } from "@/lib/base64"
import { piClient } from "@/lib/pi/client"
import type { AttachedFile } from "@/stores/types/sessionTypes"
import { useConfigStore } from "@/stores/useConfigStore"
import { useUIStore } from "@/stores/useUIStore"
import { findLocalFileLinks } from "@/components/chat/attachmentCitations"
import {
  getAttachmentInputModality,
  isPathNoteDataUrl,
  PATH_NOTE_MEDIA_TYPE,
  savedCopyNoteId,
  savedFileNoteText,
  withRestoredPathNoteMarker,
} from "./attachment-files"
import { promptFileInput } from "./session-prompt-parts"

export type FilePart = { mime: string; url: string; filename: string; referencePath?: string }

export class ImageSaveForTextModelError extends Error {
  readonly filenames: string[]
  readonly toastKey: "chat.chatInput.toast.imageCopySaveFailed" | "chat.chatInput.toast.textModelImageSaveFailed"

  constructor(filenames: string[], saveAll = false) {
    super(`Could not save ${filenames.join(", ")} for a model that cannot read these attachments`)
    this.name = "ImageSaveForTextModelError"
    this.filenames = filenames
    this.toastKey = saveAll ? "chat.chatInput.toast.imageCopySaveFailed" : "chat.chatInput.toast.textModelImageSaveFailed"
  }
}

export const modelCannotReadImages = (providerID: string | null | undefined, modelID: string | null | undefined): boolean => {
  if (!providerID || !modelID) return false
  const input = useConfigStore.getState().getModelMetadata(providerID, modelID)?.modalities?.input
  return Boolean(input && input.every((modality) => modality.toLowerCase() !== "image"))
}

const IMAGE_EXTENSION = /\.(png|jpe?g|gif|webp|bmp|avif|heic|heif|tiff?)$/i
const DELIVERABLE_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"])
const UNSUPPORTED_BINARY_EXTENSION = /\.(pdf|mp3|wav|m4a|ogg|flac|aac|opus|mp4|mov|webm|mkv|avi|bmp|avif|heic|heif|tiff?)$/i
const UNREADABLE_DETAIL = "The model cannot read this attachment directly. Open the file with your tools if you need it."
const SAVED_COPY_DETAIL = "The same file is attached to this message."

type Delivery = "file" | "path" | "file-and-path"
type SavedCopy = { path: string; text: string }

const isImageFile = (file: FilePart): boolean => (
  getAttachmentInputModality(file.mime) === "image" || (file.url.startsWith("file:") && IMAGE_EXTENSION.test(file.filename))
)

const normalizedMimeOf = (mime: string): string => mime.split(";", 1)[0]?.trim().toLowerCase() ?? ""

const deliveryOf = (file: FilePart, supported: Set<string> | null, saveAll = false): Delivery => {
  if (isPathNoteDataUrl(withRestoredPathNoteMarker(file.url))) return "file"
  const modality = getAttachmentInputModality(file.mime)
  if (modality === "pdf" || modality === "audio" || modality === "video") return "path"
  if (modality === "image") {
    if (supported !== null && !supported.has("image")) return "path"
    if (file.url.startsWith("data:") && !DELIVERABLE_IMAGE_MIMES.has(normalizedMimeOf(file.mime))) return "path"
    return saveAll && file.url.startsWith("data:") ? "file-and-path" : "file"
  }
  if (modality === "text") {
    if (file.url.startsWith("file:") && IMAGE_EXTENSION.test(file.filename) && supported !== null && !supported.has("image")) {
      return "path"
    }
    return saveAll && file.url.startsWith("data:") ? "file-and-path" : "file"
  }
  if (file.url.startsWith("data:") || (file.url.startsWith("file:") && UNSUPPORTED_BINARY_EXTENSION.test(file.filename))) {
    return "path"
  }
  return "file"
}

const decodeDataUrl = (url: string): Uint8Array | null => {
  const comma = url.indexOf(",")
  if (!url.startsWith("data:") || comma < 0) return null
  const payload = url.slice(comma + 1)
  try {
    if (!url.slice(0, comma).toLowerCase().endsWith(";base64")) return new TextEncoder().encode(decodeURIComponent(payload))
    return decodeBase64Bytes(payload)
  } catch {
    return null
  }
}

const fileUrlPath = (url: string): string | null => {
  if (!url.startsWith("file:")) return null
  try {
    const path = decodeURIComponent(new URL(url).pathname)
    return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path
  } catch {
    return null
  }
}

const noteDataUrl = (text: string): string => (
  `data:${PATH_NOTE_MEDIA_TYPE};base64,${btoa(Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join(""))}`
)

const savedPath = async (file: FilePart, directory: string | null | undefined): Promise<string | null> => {
  const onDisk = file.referencePath ?? fileUrlPath(file.url)
  if (onDisk) return onDisk
  const bytes = decodeDataUrl(file.url)
  if (!bytes) return null
  const [result] = await piClient.writeHostTempFiles(directory, [{ filename: attachmentBasename(file.filename), bytes }]).catch(() => [])
  return result && "path" in result ? result.path : null
}

export async function imagesAsPathNotes<T extends FilePart>(files: T[], directory: string | null | undefined): Promise<T[]> {
  const paths = await Promise.all(files.map((file) => (isImageFile(file) ? savedPath(file, directory) : Promise.resolve(undefined))))
  const failed = files.flatMap((file, index) => (paths[index] === null ? [file.filename] : []))
  if (failed.length > 0) throw new ImageSaveForTextModelError(failed)
  return files.map((file, index) => {
    const path = paths[index]
    if (!path) return file
    const filename = file.referencePath ? attachmentBasename(file.filename) : file.filename
    const text = savedFileNoteText(attachmentBasename(filename), path, UNREADABLE_DETAIL)
    return { ...file, filename, mime: "text/plain", url: noteDataUrl(text), referencePath: path }
  })
}

const partsForModel = async <T extends FilePart>(
  model: { providerID: string; modelID: string },
  files: T[],
  directory: string | null | undefined,
  linkedText?: string,
): Promise<Array<{ parts: T[]; copy?: SavedCopy; path?: string }>> => {
  const input = useConfigStore.getState().getModelMetadata(model.providerID, model.modelID)?.modalities?.input
  const supported = input ? new Set(input.map((modality) => modality.toLowerCase())) : null
  const saveAll = useUIStore.getState().attachmentSaveMode === "all"
  const noted = new Set([
    ...files
      .filter((file) => isPathNoteDataUrl(withRestoredPathNoteMarker(file.url)))
      .map((file) => attachmentBasename(file.filename)),
    ...findLocalFileLinks(linkedText ?? "").map((link) => attachmentBasename(link.name)),
  ])
  const deliveries = files.map((file) => {
    const delivery = deliveryOf(file, supported, saveAll)
    return delivery === "file-and-path" && noted.has(attachmentBasename(file.filename)) ? "file" : delivery
  })
  const paths = await Promise.all(files.map((file, index) => (
    deliveries[index] === "file" ? Promise.resolve(undefined) : savedPath(file, directory)
  )))
  const failed = files.flatMap((file, index) => (
    deliveries[index] !== "file" && paths[index] === null ? [attachmentBasename(file.filename)] : []
  ))
  if (failed.length > 0) {
    const allOptional = files.every((_file, index) => paths[index] !== null || deliveries[index] === "file-and-path")
    throw new ImageSaveForTextModelError(failed, allOptional)
  }
  return files.map((file, index) => {
    const path = paths[index]
    if (!path) return { parts: [file] }
    const name = attachmentBasename(file.filename)
    if (deliveries[index] === "path") {
      const filename = file.referencePath ? name : file.filename
      const text = savedFileNoteText(name, path, UNREADABLE_DETAIL)
      return {
        parts: [{ ...file, filename, mime: "text/plain", url: noteDataUrl(text), referencePath: path }],
        path,
      }
    }
    const copy = { path, text: savedFileNoteText(name, path, SAVED_COPY_DETAIL) }
    return {
      parts: [file, { ...file, mime: "text/plain", url: noteDataUrl(copy.text), referencePath: undefined }],
      copy,
    }
  })
}

export const filesForModel = async <T extends FilePart>(
  model: { providerID: string; modelID: string },
  files: T[],
  directory: string | null | undefined,
  linkedText?: string,
): Promise<T[]> => {
  const converted = await partsForModel(model, files, directory, linkedText)
  return converted.flatMap(({ parts }) => parts)
}

export async function attachedImagesAsPathNotes(files: AttachedFile[], directory: string | null | undefined): Promise<AttachedFile[]> {
  const parts = files.map(promptFileInput)
  const converted = await imagesAsPathNotes(parts, directory)
  return files.map((file, index) => {
    const part = converted[index]
    if (part === parts[index]) return file
    return {
      ...file, mimeType: part.mime, dataUrl: part.url, serverPath: part.referencePath ?? file.serverPath,
      file: new File([], file.filename, { type: part.mime }),
    }
  })
}

export async function attachedFilesForModel(
  model: { providerID: string; modelID: string },
  files: AttachedFile[],
  directory: string | null | undefined,
  linkedText?: string,
): Promise<AttachedFile[]> {
  const parts = files.map(promptFileInput)
  const converted = await partsForModel(model, parts, directory, linkedText)
  return files.flatMap((file, index): AttachedFile[] => {
    const { parts: [sent], copy, path } = converted[index]
    if (path !== undefined) {
      return [{
        ...file,
        mimeType: sent.mime,
        dataUrl: sent.url,
        agentPath: path,
        serverPath: path,
        file: new File([], file.filename, { type: sent.mime }),
      }]
    }
    if (!copy) return [file]
    const note = new File([copy.text], file.filename, { type: "text/plain" })
    return [file, {
      id: savedCopyNoteId(file.id),
      file: note,
      dataUrl: noteDataUrl(copy.text),
      mimeType: "text/plain",
      filename: file.filename,
      size: note.size,
      source: "local",
      agentPath: copy.path,
      serverPath: copy.path,
    }]
  })
}
