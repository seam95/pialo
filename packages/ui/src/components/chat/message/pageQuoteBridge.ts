import type { ChatQuoteAnchor } from '@/lib/chatQuoteAnchor'

export interface PageQuoteMark {
  id: string
  anchor: ChatQuoteAnchor
  focused: boolean
  number?: number
  readOnly?: boolean
}

export interface PageMarkClickEvent {
  partId: string
  id: string
  rect: { top: number; left: number; width: number; height: number }
  frame: HTMLIFrameElement
  portal?: HTMLElement | null
}

export interface PageFrameHandle {
  partId: string
  reveal: (anchor: ChatQuoteAnchor) => void
  setMarks: (marks: readonly PageQuoteMark[]) => void
  clearSelection: () => void
}

const frames = new Map<string, PageFrameHandle>()
const markClickListeners = new Set<(event: PageMarkClickEvent) => void>()

export function onPageMarkClick(listener: (event: PageMarkClickEvent) => void): () => void {
  markClickListeners.add(listener)
  return () => { markClickListeners.delete(listener) }
}

export function notifyPageMarkClick(event: PageMarkClickEvent): void {
  for (const listener of markClickListeners) listener(event)
}

export function registerPageFrame(handle: PageFrameHandle): () => void {
  frames.set(handle.partId, handle)
  return () => {
    if (frames.get(handle.partId) === handle) frames.delete(handle.partId)
  }
}

export function revealPageAnchor(partId: string, anchor: ChatQuoteAnchor): boolean {
  const frame = frames.get(partId)
  if (!frame) return false
  frame.reveal(anchor)
  return true
}

export function setPageMarks(partId: string, marks: readonly PageQuoteMark[]): void {
  frames.get(partId)?.setMarks(marks)
}

export function clearOtherPageSelections(activePartId: string, keepActive: boolean): void {
  for (const [partId, frame] of frames) {
    if (partId !== activePartId) frame.clearSelection()
  }
  if (!keepActive) frames.get(activePartId)?.clearSelection()
}
