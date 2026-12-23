export const PATH_NOTE_MEDIA_TYPE = "text/plain;x-pialo=path-note"

export const isPathNoteDataUrl = (url: string): boolean => url.startsWith(`data:${PATH_NOTE_MEDIA_TYPE};`)

const REFERENCE_NOTE_OPENING = "File on disk: "
const SAVED_NOTE_OPENING = "File saved on disk: "
const PLAIN_TEXT_BASE64 = "data:text/plain;base64,"

export const savedFileNoteText = (filename: string, path: string, detail: string): string => {
  const target = path.replace(/\\/g, "/")
  return `${SAVED_NOTE_OPENING}[${filename}](${/[\s()]/.test(target) ? `<${target}>` : target})\n${detail}\n`
}

const SAVED_COPY_ID_SUFFIX = "-saved-copy"

export const savedCopyNoteId = (attachmentId: string): string => `${attachmentId}${SAVED_COPY_ID_SUFFIX}`

export const isSavedCopyNoteAttachment = (file: { id: string }, files: ReadonlyArray<{ id: string }>): boolean => (
  file.id.endsWith(SAVED_COPY_ID_SUFFIX) && files.some((entry) => entry.id === file.id.slice(0, -SAVED_COPY_ID_SUFFIX.length))
)

export const countShownAttachments = (files: ReadonlyArray<{ id: string }>): number => {
  const ids = new Set(files.map((file) => file.id))
  return files.filter((file) => !(file.id.endsWith(SAVED_COPY_ID_SUFFIX) && ids.has(file.id.slice(0, -SAVED_COPY_ID_SUFFIX.length)))).length
}

export const savedFileNoteName = (text: string): string | null => {
  const opening = `${SAVED_NOTE_OPENING}[`
  if (!text.startsWith(opening)) return null
  const end = text.indexOf("](", opening.length)
  return end === -1 ? null : text.slice(opening.length, end)
}

export const withRestoredPathNoteMarker = (url: string): string => {
  if (!url.startsWith(PLAIN_TEXT_BASE64)) return url
  const payload = url.slice(PLAIN_TEXT_BASE64.length)
  let opening: string
  try {
    opening = atob(payload.slice(0, 28))
  } catch {
    return url
  }
  if (!opening.startsWith(REFERENCE_NOTE_OPENING) && !opening.startsWith(SAVED_NOTE_OPENING)) return url
  return `data:${PATH_NOTE_MEDIA_TYPE};base64,${payload}`
}
